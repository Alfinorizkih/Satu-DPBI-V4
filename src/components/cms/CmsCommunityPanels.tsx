import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Archive,
  Award,
  Bold,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  Handshake,
  Heading2,
  Heading3,
  HelpCircle,
  History,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  Monitor,
  Newspaper,
  Plus,
  QrCode,
  Quote,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, apiPostFormData, apiUrl } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { INDONESIA_PROVINCES } from '../../lib/provinces';
import { formatTanggalIndonesia } from '../../lib/rbac';
import { Badge, ConfirmDialog, EmptyState, GlassCard, LoadingSkeleton, Modal, Tabs } from '../ui/Primitives';
import { SafeMarkdownView } from './MarkdownRenderer';
import { EditorialStudioPanel } from './StudioV49Pages';
import { PublicationPromoHubPanel } from './PublicationPromoHubPanel';

// ==================== SHARED TYPES ====================
export interface DynamicFormField {
  key: string;
  label: string;
  type:
    | 'text'
    | 'textarea'
    | 'email'
    | 'number'
    | 'date'
    | 'select'
    | 'radio'
    | 'checkbox'
    | 'checkbox_group'
    | 'file'
    | 'section';
  required: boolean;
  placeholder?: string;
  helpText?: string;
  options?: string[];
}

const FORM_FIELD_TYPE_LABELS: Record<DynamicFormField['type'], string> = {
  text: 'Teks Singkat',
  textarea: 'Paragraf / Esai',
  email: 'Alamat Email',
  number: 'Angka',
  date: 'Tanggal',
  select: 'Pilihan Dropdown',
  radio: 'Pilihan Tunggal (Radio)',
  checkbox: 'Centang Persetujuan',
  checkbox_group: 'Pilihan Ganda (Checkbox Group)',
  file: 'Unggah Berkas (PDF/DOCX/Foto)',
  section: 'Pembatas / Judul Seksi',
};

const NATIONAL_EDIT_ROLES = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'];

// ==================== 1. BERITA & ARTIKEL PANEL ====================
export function BeritaPanel({
  posts: externalPosts,
  onReload,
}: {
  posts?: any[];
  onReload?: () => void;
}) {
  const { user, notify } = useAuth();
  const isNational = NATIONAL_EDIT_ROLES.includes(user?.role || '');
  const draftStorageKey = `satu_dpbi_blog_draft_${user?.id || 'anon'}`;

  const [posts, setPosts] = useState<any[]>(externalPosts || []);
  const [loading, setLoading] = useState(!externalPosts);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [savedDraftBanner, setSavedDraftBanner] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('semua');
  const [seoDrawerOpen, setSeoDrawerOpen] = useState(true);
  const [gscOpen, setGscOpen] = useState(false);

  const [previewPost, setPreviewPost] = useState<any | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{ title: string; history: any[]; approvalHistory: any[] } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);

  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const emptyForm = () => ({
    title: '',
    slug: '',
    category: 'Berita Organisasi',
    excerpt: '',
    bodyMarkdown: '',
    coverImageUrl: '',
    photoCaption: '',
    photoSource: '',
    eventLocation: '',
    eventDate: '',
    sourceReferences: '',
    seoTitle: '',
    seoDescription: '',
    focusKeyword: '',
    ogImageUrl: '',
    tags: '',
    supportingGallery: [] as { url: string; caption?: string }[],
    status: (isNational ? 'diterbitkan' : 'ditinjau') as 'draft' | 'ditinjau' | 'terjadwal' | 'diterbitkan' | 'arsip',
    scheduledPublishAt: '',
    provinceCode: user?.provinceCode || '',
  });

  const [form, setForm] = useState(emptyForm);

  useEffect(() => {
    if (externalPosts) {
      setPosts(externalPosts);
      setLoading(false);
    }
  }, [externalPosts]);

  const fetchPosts = async () => {
    setLoading(true);
    try {
      const res = await apiGet<{ posts: any[] }>('/api/v47/blog');
      setPosts(res.posts || []);
      onReload?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat daftar berita.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!externalPosts) {
      fetchPosts();
    }
    try {
      const raw = window.localStorage.getItem(draftStorageKey);
      if (raw && !editingId) {
        const parsed = JSON.parse(raw);
        if (parsed?.title || parsed?.bodyMarkdown) {
          setSavedDraftBanner(true);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Auto-save new article drafts locally
  useEffect(() => {
    if (editingId) return;
    if (!form.title && !form.bodyMarkdown) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(draftStorageKey, JSON.stringify(form));
      } catch {
        // ignore quota
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [form, editingId, draftStorageKey]);

  const restoreLocalDraft = () => {
    try {
      const raw = window.localStorage.getItem(draftStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        setForm((prev) => ({ ...prev, ...parsed }));
        setSavedDraftBanner(false);
        notify('Draf otomatis terakhir berhasil dipulihkan.', 'info');
      }
    } catch {
      setSavedDraftBanner(false);
    }
  };

  const discardLocalDraft = () => {
    try {
      window.localStorage.removeItem(draftStorageKey);
    } catch {
      // ignore
    }
    setSavedDraftBanner(false);
  };

  const insertMarkdownAtCursor = (prefix: string, suffix = '', placeholder = '') => {
    const el = bodyTextareaRef.current;
    if (!el) {
      setForm((prev) => ({ ...prev, bodyMarkdown: `${prev.bodyMarkdown}${prefix}${placeholder}${suffix}` }));
      return;
    }
    const start = el.selectionStart ?? form.bodyMarkdown.length;
    const end = el.selectionEnd ?? form.bodyMarkdown.length;
    const selected = form.bodyMarkdown.slice(start, end) || placeholder;
    const next = `${form.bodyMarkdown.slice(0, start)}${prefix}${selected}${suffix}${form.bodyMarkdown.slice(end)}`;
    setForm((prev) => ({ ...prev, bodyMarkdown: next }));
    window.setTimeout(() => {
      el.focus();
      const cursorPos = start + prefix.length + selected.length + suffix.length;
      el.setSelectionRange(cursorPos, cursorPos);
    }, 20);
  };

  const handleUploadBlogImage = async (file: File, target: 'cover' | 'inline' | 'gallery' | 'og') => {
    setUploadingMedia(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiPostFormData<{ url: string; originalName: string }>('/api/v47/media/upload', fd);
      if (target === 'cover') {
        setForm((prev) => ({ ...prev, coverImageUrl: res.url, ogImageUrl: prev.ogImageUrl || res.url }));
      } else if (target === 'og') {
        setForm((prev) => ({ ...prev, ogImageUrl: res.url }));
      } else if (target === 'gallery') {
        setForm((prev) => ({
          ...prev,
          supportingGallery: [...prev.supportingGallery, { url: res.url, caption: file.name.replace(/\.[^.]+$/, '') }],
        }));
      } else {
        insertMarkdownAtCursor(`\n![${file.name.replace(/\.[^.]+$/, '')}](${res.url})\n`, '', '');
      }
      notify('Foto berhasil diunggah ke media berita.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah gambar.', 'error');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || form.bodyMarkdown.trim().length < 20) {
      notify('Judul artikel dan isi konten minimal 20 karakter wajib diisi.', 'warning');
      return;
    }
    if (form.status === 'terjadwal' && !form.scheduledPublishAt) {
      notify('Tanggal & waktu tayang wajib diisi untuk status Terjadwal.', 'warning');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        provinceCode: form.provinceCode || null,
        scheduledPublishAt: form.status === 'terjadwal' && form.scheduledPublishAt ? new Date(form.scheduledPublishAt).toISOString() : null,
      };
      if (editingId) {
        await apiPatch(`/api/v47/blog/${editingId}`, payload);
        notify('Artikel berita berhasil diperbarui.', 'success');
        setEditingId(null);
      } else {
        const res = await apiPost<{ status: string; approvalStage: string }>('/api/v47/blog', payload);
        notify(
          res.status === 'ditinjau'
            ? 'Artikel berhasil dikirim ke alur tinjauan berjenjang!'
            : 'Artikel berita berhasil disimpan!',
          'success'
        );
        discardLocalDraft();
      }
      setForm(emptyForm());
      await fetchPosts();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan artikel.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEditPost = (p: any) => {
    setEditingId(p.id);
    const schedLocal = p.scheduled_publish_at
      ? (() => {
          const d = new Date(p.scheduled_publish_at);
          if (Number.isNaN(d.getTime())) return '';
          const pad = (n: number) => String(n).padStart(2, '0');
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        })()
      : '';
    setForm({
      title: String(p.title || ''),
      slug: String(p.slug || ''),
      category: String(p.category || 'Berita Organisasi'),
      excerpt: String(p.excerpt || ''),
      bodyMarkdown: String(p.body_markdown || ''),
      coverImageUrl: String(p.thumbnail_url || ''),
      photoCaption: String(p.photo_caption || ''),
      photoSource: String(p.photo_source || ''),
      eventLocation: String(p.event_location || ''),
      eventDate: String(p.event_date || ''),
      sourceReferences: String(p.source_references || ''),
      seoTitle: String(p.seo_title || ''),
      seoDescription: String(p.seo_description || ''),
      focusKeyword: String(p.focus_keyword || ''),
      ogImageUrl: String(p.og_image_url || ''),
      tags: Array.isArray(p.tags) ? p.tags.join(', ') : '',
      supportingGallery: Array.isArray(p.supportingGallery) ? p.supportingGallery : [],
      status: isNational ? (p.status || 'diterbitkan') : p.status === 'draft' ? 'draft' : 'ditinjau',
      scheduledPublishAt: schedLocal,
      provinceCode: String(p.province_code || ''),
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openHistory = async (p: any) => {
    try {
      const res = await apiGet<{ history: any[]; approvalHistory: any[] }>(`/api/v47/blog/${p.id}/history`);
      setHistoryTarget({ title: p.title, history: res.history || [], approvalHistory: res.approvalHistory || [] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat riwayat artikel.', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiDelete(`/api/v47/blog/${deleteTarget.id}`);
      notify('Artikel berita berhasil dihapus.', 'success');
      setDeleteTarget(null);
      if (editingId === deleteTarget.id) {
        setEditingId(null);
        setForm(emptyForm());
      }
      await fetchPosts();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus artikel.', 'error');
    }
  };

  const filteredPosts = posts.filter((p) => {
    const matchStatus = statusFilter === 'semua' || p.status === statusFilter;
    const q = searchQ.trim().toLowerCase();
    const matchQ =
      !q ||
      String(p.title || '').toLowerCase().includes(q) ||
      String(p.author_name || '').toLowerCase().includes(q) ||
      String(p.category || '').toLowerCase().includes(q);
    return matchStatus && matchQ;
  });

  const copyFeedUrl = (feedPath: string) => {
    const full = `${window.location.origin}${feedPath}`;
    navigator.clipboard?.writeText(full);
    notify(`Tautan ${feedPath} disalin ke papan klip.`, 'success');
  };

  return (
    <div className="space-y-5 text-xs">
      {!isNational && (
        <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 p-3.5 text-slate-700 dark:text-slate-200 flex items-start gap-2.5">
          <Sparkles className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Alur Tinjauan Berjenjang Berita Organisasi</p>
            <p className="text-slate-600 dark:text-slate-300 mt-0.5">
              {user?.role === 'duta'
                ? 'Artikel yang Anda ajukan diverifikasi oleh Koordinator Wilayah provinsi Anda terlebih dahulu, lalu disahkan bersama oleh Super Admin & Sekretariat Nasional sebelum tayang ke portal publik.'
                : 'Artikel Koordinator Wilayah diajukan langsung ke tahap persetujuan bersama Super Admin & Sekretariat Nasional.'}
            </p>
          </div>
        </div>
      )}

      {savedDraftBanner && !editingId && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-amber-900 dark:text-amber-200">
            Ditemukan draf tulisan artikel yang tersimpan otomatis di peramban Anda.
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={restoreLocalDraft} className="px-3 py-1 rounded-lg bg-amber-600 text-white font-semibold">
              Pulihkan Draf
            </button>
            <button type="button" onClick={discardLocalDraft} className="px-3 py-1 rounded-lg border border-amber-300 font-semibold">
              Buang
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* EDITOR FORM */}
        <GlassCard className="xl:col-span-7 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Newspaper className="w-4 h-4 text-[#0284C7]" />
              {editingId ? 'Ubah Artikel & Berita Organisasi' : 'Tulis Kabar & Artikel Baru (/berita)'}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setForm(emptyForm());
                }}
                className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
              >
                Batal Ubah
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Judul Berita / Artikel *</label>
                <input
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Contoh: Peluncuran Gerakan Literasi Budaya Pelajar di Lampung"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Kategori</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="Berita Organisasi">Berita Organisasi</option>
                  <option value="Opini & Esai Budaya">Opini &amp; Esai Budaya</option>
                  <option value="Liputan Kegiatan Wilayah">Liputan Kegiatan Wilayah</option>
                  <option value="Siaran Pers Resmi">Siaran Pers Resmi</option>
                  <option value="Prestasi Duta">Prestasi Duta</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Status Publikasi</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as any })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  {isNational ? (
                    <>
                      <option value="diterbitkan">Terbitkan Langsung</option>
                      <option value="terjadwal">Jadwalkan Tayang</option>
                      <option value="ditinjau">Antrean Tinjauan</option>
                      <option value="draft">Simpan Draft</option>
                      <option value="arsip">Arsipkan</option>
                    </>
                  ) : (
                    <>
                      <option value="ditinjau">
                        {user?.role === 'duta' ? 'Ajukan ke Korwil Provinsi' : 'Ajukan ke Persetujuan Nasional'}
                      </option>
                      <option value="draft">Simpan sebagai Draft</option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Wilayah Provinsi</label>
                <select
                  value={form.provinceCode}
                  disabled={user?.role === 'duta' || user?.role === 'koordinator_wilayah'}
                  onChange={(e) => setForm({ ...form, provinceCode: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-70"
                >
                  <option value="">Nasional / Lintas Wilayah</option>
                  {INDONESIA_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Tanggal Kegiatan (Opsional)</label>
                <input
                  type="date"
                  value={form.eventDate}
                  onChange={(e) => setForm({ ...form, eventDate: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>

            {form.status === 'terjadwal' && isNational && (
              <div>
                <label className="block font-semibold mb-1">Jadwal Tayang Otomatis (WIB) *</label>
                <input
                  type="datetime-local"
                  required
                  value={form.scheduledPublishAt}
                  onChange={(e) => setForm({ ...form, scheduledPublishAt: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            )}

            <div>
              <label className="block font-semibold mb-1">Ringkasan Singkat (Lead / Excerpt)</label>
              <input
                value={form.excerpt}
                onChange={(e) => setForm({ ...form, excerpt: e.target.value })}
                placeholder="Ringkasan 1-2 kalimat untuk kartu berita dan pratinjau."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>

            {/* Cover Image + Caption + Source */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2.5 bg-slate-50/60 dark:bg-slate-900/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-bold text-slate-800 dark:text-slate-100">Foto Utama &amp; Atribusi</label>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold cursor-pointer hover:bg-[#0369A1]">
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingMedia ? 'Mengunggah...' : 'Unggah Foto Utama'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={uploadingMedia}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadBlogImage(f, 'cover');
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  value={form.coverImageUrl}
                  onChange={(e) => setForm({ ...form, coverImageUrl: e.target.value })}
                  placeholder="URL /api/public/files/... atau /assets/..."
                  className="sm:col-span-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                />
                <input
                  value={form.photoCaption}
                  onChange={(e) => setForm({ ...form, photoCaption: e.target.value })}
                  placeholder="Keterangan foto utama"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  value={form.photoSource}
                  onChange={(e) => setForm({ ...form, photoSource: e.target.value })}
                  placeholder="Sumber / Fotografer (cth: Tim Media DPBI Lampung)"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                />
              </div>
              {form.coverImageUrl && (
                <img src={form.coverImageUrl} alt="Pratinjau foto utama" className="h-28 w-auto rounded-lg object-cover border border-slate-200 dark:border-slate-700" />
              )}
            </div>

            {/* Markdown Toolbar + Body */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-semibold">Isi Artikel (Markdown Lengkap · min. 20 karakter) *</label>
                <span className="text-[11px] text-slate-400">{form.bodyMarkdown.length} karakter</span>
              </div>
              <div className="flex flex-wrap items-center gap-1 p-1.5 rounded-t-xl border border-b-0 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                <button type="button" title="Subjudul H2" onClick={() => insertMarkdownAtCursor('\n## ', '\n', 'Subjudul Bagian')} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"><Heading2 className="w-3.5 h-3.5" /></button>
                <button type="button" title="Subjudul H3" onClick={() => insertMarkdownAtCursor('\n### ', '\n', 'Poin Pembahasan')} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"><Heading3 className="w-3.5 h-3.5" /></button>
                <button type="button" title="Tebal" onClick={() => insertMarkdownAtCursor('**', '**', 'teks tebal')} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"><Bold className="w-3.5 h-3.5" /></button>
                <button type="button" title="Miring" onClick={() => insertMarkdownAtCursor('*', '*', 'teks miring')} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"><Italic className="w-3.5 h-3.5" /></button>
                <button type="button" title="Daftar Poin" onClick={() => insertMarkdownAtCursor('\n- ', '\n', 'Butir kegiatan')} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"><List className="w-3.5 h-3.5" /></button>
                <button type="button" title="Daftar Bernomor" onClick={() => insertMarkdownAtCursor('\n1. ', '\n', 'Langkah pertama')} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"><ListOrdered className="w-3.5 h-3.5" /></button>
                <button type="button" title="Kutipan" onClick={() => insertMarkdownAtCursor('\n> ', '\n', 'Kutipan narasumber')} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"><Quote className="w-3.5 h-3.5" /></button>
                <button type="button" title="Tautan" onClick={() => insertMarkdownAtCursor('[', '](https://satu.dutapelajarberbudaya.web.id)', 'teks tautan')} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"><Link2 className="w-3.5 h-3.5" /></button>
                <button type="button" title="Tabel" onClick={() => insertMarkdownAtCursor('\n| Kolom 1 | Kolom 2 |\n| --- | --- |\n| Data 1 | Data 2 |\n', '', '')} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"><Table2 className="w-3.5 h-3.5" /></button>
                <label className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer hover:border-[#0284C7]">
                  <ImageIcon className="w-3.5 h-3.5 text-[#0284C7]" /> Sisipkan Foto
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadBlogImage(f, 'inline');
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              <textarea
                ref={bodyTextareaRef}
                rows={8}
                required
                minLength={20}
                value={form.bodyMarkdown}
                onChange={(e) => setForm({ ...form, bodyMarkdown: e.target.value })}
                placeholder="Tulis laporan liputan, opini budaya, atau pengumuman program lengkap..."
                className="w-full rounded-b-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 leading-relaxed"
              />
            </div>

            {/* Additional location & supporting gallery */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Lokasi Kegiatan</label>
                <input
                  value={form.eventLocation}
                  onChange={(e) => setForm({ ...form, eventLocation: e.target.value })}
                  placeholder="Contoh: Bandar Lampung / Daring Nasional"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Sumber / Referensi Berita</label>
                <input
                  value={form.sourceReferences}
                  onChange={(e) => setForm({ ...form, sourceReferences: e.target.value })}
                  placeholder="Narasumber atau rujukan laporan LKL"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>

            {/* Supporting Photo Gallery */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-800 dark:text-slate-100">Galeri Foto Pendukung ({form.supportingGallery.length})</span>
                <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer hover:border-[#0284C7]">
                  <Plus className="w-3.5 h-3.5" /> Tambah Foto Pendukung
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    className="hidden"
                    onChange={async (e) => {
                      const files = Array.from(e.target.files || []);
                      for (const f of files.slice(0, 6)) {
                        await handleUploadBlogImage(f, 'gallery');
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              {form.supportingGallery.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {form.supportingGallery.map((g, idx) => (
                    <div key={`${g.url}-${idx}`} className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-1.5">
                      <img src={g.url} alt="" className="w-12 h-12 rounded object-cover shrink-0" />
                      <input
                        value={g.caption || ''}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            supportingGallery: prev.supportingGallery.map((item, i) => (i === idx ? { ...item, caption: e.target.value } : item)),
                          }))
                        }
                        placeholder="Keterangan foto"
                        className="flex-1 min-w-0 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            supportingGallery: prev.supportingGallery.filter((_, i) => i !== idx),
                          }))
                        }
                        className="p-1 text-rose-500 hover:bg-rose-50 rounded"
                        aria-label="Hapus foto pendukung"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* SEO & OpenGraph Section */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <button
                type="button"
                onClick={() => setSeoDrawerOpen((v) => !v)}
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/70 flex items-center justify-between font-bold text-slate-800 dark:text-slate-100"
              >
                <span className="flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 text-[#0284C7]" /> Pengaturan SEO, OpenGraph &amp; Pratinjau Google SERP
                </span>
                {seoDrawerOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {seoDrawerOpen && (
                <div className="p-3.5 space-y-3 bg-white/60 dark:bg-slate-950/30">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">Slug URL (otomatis jika kosong)</label>
                      <input
                        value={form.slug}
                        onChange={(e) => setForm({ ...form, slug: e.target.value })}
                        placeholder="contoh-slug-berita"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Focus Keyword (Kata Kunci Utama)</label>
                      <input
                        value={form.focusKeyword}
                        onChange={(e) => setForm({ ...form, focusKeyword: e.target.value })}
                        placeholder="duta pelajar berbudaya lampung"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">
                        Meta Title ({(form.seoTitle || form.title).length}/65)
                      </label>
                      <input
                        value={form.seoTitle}
                        onChange={(e) => setForm({ ...form, seoTitle: e.target.value })}
                        placeholder="Judul SEO di hasil pencarian Google"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Tag Topik (pisahkan koma)</label>
                      <input
                        value={form.tags}
                        onChange={(e) => setForm({ ...form, tags: e.target.value })}
                        placeholder="budaya, pelajar, literasi"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">
                      Meta Description ({(form.seoDescription || form.excerpt).length}/160)
                    </label>
                    <textarea
                      rows={2}
                      value={form.seoDescription}
                      onChange={(e) => setForm({ ...form, seoDescription: e.target.value })}
                      placeholder="Deskripsi singkat maksimal 160 karakter untuk cuplikan Google & OpenGraph."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    />
                  </div>
                  {/* Live SERP preview */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Pratinjau Google Search</p>
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-mono truncate">
                      https://satu.dutapelajarberbudaya.web.id/berita/{form.slug || 'pratinjau-artikel'}
                    </p>
                    <p className="text-sm font-semibold text-blue-700 dark:text-sky-400 line-clamp-1">
                      {form.seoTitle || form.title || 'Judul Artikel Berita DPBI'}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                      {form.seoDescription || form.excerpt || form.bodyMarkdown.slice(0, 155) || 'Deskripsi cuplikan artikel di mesin pencari Google.'}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  setPreviewPost({
                    title: form.title || 'Pratinjau Artikel',
                    category: form.category,
                    body_markdown: form.bodyMarkdown,
                    thumbnail_url: form.coverImageUrl,
                    photo_caption: form.photoCaption,
                    photo_source: form.photoSource,
                    author_name: user?.fullName,
                    supportingGallery: form.supportingGallery,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
              >
                <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> Pratinjau Tampilan
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {saving
                  ? 'Menyimpan...'
                  : editingId
                  ? 'Simpan Perubahan'
                  : form.status === 'ditinjau'
                  ? 'Ajukan untuk Persetujuan'
                  : 'Simpan Artikel Berita'}
              </button>
            </div>
          </form>
        </GlassCard>

        {/* LIST + SEARCH CONSOLE PANEL */}
        <div className="xl:col-span-5 space-y-4">
          <GlassCard className="p-4 space-y-3">
            <button
              type="button"
              onClick={() => setGscOpen((v) => !v)}
              className="w-full flex items-center justify-between font-bold text-slate-900 dark:text-white"
            >
              <span className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-emerald-600" /> Peta Situs &amp; Panduan Google Search Console
              </span>
              {gscOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {gscOpen && (
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
                <p>
                  Setiap artikel berstatus <strong>Diterbitkan</strong> otomatis masuk ke Sitemap XML, Google News Sitemap, RSS Feed, dan dirender dengan tag SEO SSR + JSON-LD <code className="font-mono">NewsArticle</code>.
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {['/sitemap.xml', '/sitemap-news.xml', '/rss.xml', '/robots.txt'].map((pathUrl) => (
                    <button
                      key={pathUrl}
                      type="button"
                      onClick={() => copyFeedUrl(pathUrl)}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono hover:border-[#0284C7]"
                    >
                      <span>{pathUrl}</span>
                      <Copy className="w-3 h-3 text-[#0284C7]" />
                    </button>
                  ))}
                </div>
                <ol className="list-decimal pl-4 space-y-1 text-slate-500">
                  <li>Buka Google Search Console untuk properti domain utama DPBI.</li>
                  <li>Masuk ke menu <strong>Sitemaps</strong> dan kirimkan <code className="font-mono">sitemap.xml</code> serta <code className="font-mono">sitemap-news.xml</code>.</li>
                  <li>Gunakan <em>URL Inspection</em> pada tautan <code className="font-mono">/berita/slug-artikel</code> untuk mempercepat pengindeksan.</li>
                </ol>
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Daftar Artikel ({filteredPosts.length})
              </h3>
              <a href="/berita" className="text-[#0284C7] font-semibold hover:underline inline-flex items-center gap-1">
                Portal /berita <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Cari judul / penulis..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
              >
                <option value="semua">Semua Status</option>
                <option value="diterbitkan">Diterbitkan</option>
                <option value="ditinjau">Dalam Tinjauan</option>
                <option value="revisi">Perlu Revisi</option>
                <option value="terjadwal">Terjadwal</option>
                <option value="draft">Draft</option>
                <option value="arsip">Arsip</option>
              </select>
            </div>

            {loading ? (
              <LoadingSkeleton rows={4} />
            ) : filteredPosts.length === 0 ? (
              <EmptyState title="Belum ada artikel" description="Tulis artikel pertama melalui editor di samping." />
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-[600px] overflow-y-auto pr-1">
                {filteredPosts.map((p) => (
                  <div key={p.id} className="py-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white leading-snug">{p.title}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {p.category} · {p.author_name} ({p.provinceName || 'Nasional'})
                        </p>
                      </div>
                      <Badge
                        tone={
                          p.status === 'diterbitkan'
                            ? 'emerald'
                            : p.status === 'revisi'
                            ? 'rose'
                            : p.status === 'ditinjau' || p.status === 'terjadwal'
                            ? 'amber'
                            : 'neutral'
                        }
                      >
                        {p.status}
                      </Badge>
                    </div>

                    {p.status === 'ditinjau' && (
                      <div className="flex flex-wrap gap-1 text-[10px]">
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                          Tahap: <strong>{p.approvalStage === 'menunggu_korwil' ? 'Menunggu Korwil' : 'Menunggu Super Admin & Seknas'}</strong>
                        </span>
                        {p.korwilApproved && <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">Korwil ✓</span>}
                        {p.superAdminApproved && <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">Super Admin ✓</span>}
                        {p.sekretariatApproved && <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">Seknas ✓</span>}
                      </div>
                    )}

                    {p.status === 'revisi' && p.revision_note && (
                      <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 rounded-lg px-2.5 py-1.5">
                        Catatan Revisi: {p.revision_note}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {(isNational || (p.author_id === user?.id && ['draft', 'revisi', 'ditinjau'].includes(p.status))) && (
                        <button
                          type="button"
                          onClick={() => handleEditPost(p)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                        >
                          <Edit3 className="w-3 h-3" /> Ubah
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPreviewPost(p)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                      >
                        <Eye className="w-3 h-3" /> Pratinjau
                      </button>
                      <button
                        type="button"
                        onClick={() => openHistory(p)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                      >
                        <History className="w-3 h-3" /> Riwayat
                      </button>
                      {p.status === 'diterbitkan' && (
                        <a
                          href={`/berita/${p.slug}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-emerald-200 text-emerald-700 dark:text-emerald-300 font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" /> Publik
                        </a>
                      )}
                      {(isNational || (p.author_id === user?.id && ['draft', 'revisi'].includes(p.status))) && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ id: p.id, title: p.title })}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold ml-auto"
                        >
                          <Trash2 className="w-3 h-3" /> Hapus
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      </div>

      {/* Preview Modal */}
      <Modal open={Boolean(previewPost)} onClose={() => setPreviewPost(null)} title={previewPost?.title || 'Pratinjau Artikel'} maxWidth="max-w-3xl">
        {previewPost && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <Badge tone="sky">{previewPost.category}</Badge>
              <span>Penulis: {previewPost.author_name}</span>
            </div>
            {previewPost.thumbnail_url && (
              <figure className="space-y-1">
                <img src={previewPost.thumbnail_url} alt={previewPost.photo_caption || previewPost.title} className="w-full max-h-80 object-cover rounded-xl" />
                {(previewPost.photo_caption || previewPost.photo_source) && (
                  <figcaption className="text-xs text-slate-500 italic">
                    {previewPost.photo_caption} {previewPost.photo_source ? `(Sumber: ${previewPost.photo_source})` : ''}
                  </figcaption>
                )}
              </figure>
            )}
            <SafeMarkdownView content={previewPost.body_markdown || ''} />
            {Array.isArray(previewPost.supportingGallery) && previewPost.supportingGallery.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                {previewPost.supportingGallery.map((g: any, i: number) => (
                  <figure key={i} className="space-y-1">
                    <img src={g.url} alt={g.caption || ''} className="w-full h-28 object-cover rounded-lg" />
                    {g.caption && <figcaption className="text-[11px] text-slate-500">{g.caption}</figcaption>}
                  </figure>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* History Modal */}
      <Modal open={Boolean(historyTarget)} onClose={() => setHistoryTarget(null)} title={`Riwayat Artikel: ${historyTarget?.title || ''}`} maxWidth="max-w-2xl">
        {historyTarget && (
          <div className="space-y-4 text-xs">
            <div>
              <h4 className="font-bold text-slate-900 dark:text-white mb-2">Jejak Persetujuan Berjenjang</h4>
              {historyTarget.approvalHistory.length === 0 ? (
                <p className="text-slate-500">Belum ada catatan persetujuan.</p>
              ) : (
                <div className="space-y-2">
                  {historyTarget.approvalHistory.map((h: any) => (
                    <div key={h.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold">{h.actor_name} ({h.actor_role})</span>
                        <Badge tone={h.decision === 'approve' ? 'emerald' : h.decision === 'revisi' ? 'amber' : 'sky'}>
                          {h.decision} · {h.stage}
                        </Badge>
                      </div>
                      {h.note && <p className="text-slate-600 dark:text-slate-300 mt-1">{h.note}</p>}
                      <p className="text-[10px] text-slate-400 mt-1">{formatTanggalIndonesia(h.created_at, true)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h4 className="font-bold text-slate-900 dark:text-white mb-2">Log Suntingan</h4>
              <div className="space-y-1.5">
                {historyTarget.history.map((h: any) => (
                  <div key={h.id} className="flex items-center justify-between text-[11px] py-1 border-b border-slate-100 dark:border-slate-800">
                    <span><strong>{h.action}</strong> oleh {h.actor_name}</span>
                    <span className="text-slate-400">{formatTanggalIndonesia(h.created_at, true)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Artikel Berita?"
        message={deleteTarget ? `Artikel "${deleteTarget.title}" akan dihapus permanen beserta riwayat persetujuannya.` : ''}
        danger
        confirmLabel="Ya, Hapus Permanen"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

// ==================== 2. GALERI NUSANTARA PANEL ====================
export function GaleriPanel({
  items: externalItems,
  onReload,
}: {
  items?: any[];
  onReload?: () => void;
}) {
  const { user, notify } = useAuth();
  const isNational = NATIONAL_EDIT_ROLES.includes(user?.role || '');

  const [items, setItems] = useState<any[]>(externalItems || []);
  const [loading, setLoading] = useState(!externalItems);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [mediaType, setMediaType] = useState<'image' | 'video'>('image');
  const [queuedUploads, setQueuedUploads] = useState<{ title: string; imageUrl: string; mediaType: 'image' | 'video' }[]>([]);
  const [form, setForm] = useState({
    title: '',
    imageUrl: '',
    caption: '',
    albumName: 'Galeri Nusantara',
    altText: '',
    location: '',
    activityDate: '',
    photoCredit: user?.fullName || '',
    usageRights: 'Hak Publikasi Internal & Publik DPBI',
    programSlug: '',
    provinceCode: user?.provinceCode || '',
    piiScreened: true,
  });

  const [albumFilter, setAlbumFilter] = useState('semua');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkConfirmDelete, setBulkConfirmDelete] = useState(false);
  const [editingItem, setEditingItem] = useState<any | null>(null);
  const [historyModal, setHistoryModal] = useState<{ title: string; items: any[] } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    if (externalItems) {
      setItems(externalItems);
      setLoading(false);
    }
  }, [externalItems]);

  const fetchItems = async () => {
    setLoading(true);
    try {
      const res = await apiGet<{ items: any[] }>('/api/v47/gallery');
      setItems(res.items || []);
      onReload?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat daftar galeri.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!externalItems) fetchItems();
  }, []);

  const handleMultiFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    const added: { title: string; imageUrl: string; mediaType: 'image' | 'video' }[] = [];
    try {
      for (const file of Array.from(files).slice(0, 10)) {
        const fd = new FormData();
        fd.append('file', file);
        if (mediaType === 'video') fd.append('allowVideo', 'true');
        const res = await apiPostFormData<{ url: string; mediaType: 'image' | 'video' }>('/api/v47/media/upload', fd);
        const cleanTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        added.push({ title: cleanTitle, imageUrl: res.url, mediaType: res.mediaType || mediaType });
      }
      if (added.length === 1 && queuedUploads.length === 0) {
        setForm((prev) => ({
          ...prev,
          title: prev.title || added[0].title,
          imageUrl: added[0].imageUrl,
          altText: prev.altText || added[0].title,
        }));
      } else {
        setQueuedUploads((prev) => [...prev, ...added]);
      }
      notify(`${added.length} berkas berhasil diunggah dan siap disimpan ke Galeri.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah media.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateGallery = async (e: React.FormEvent) => {
    e.preventDefault();
    const payloadItems =
      queuedUploads.length > 0
        ? queuedUploads.map((q) => ({
            ...form,
            title: form.title ? `${form.title} — ${q.title}` : q.title,
            altText: form.altText || q.title,
            imageUrl: q.imageUrl,
            mediaType: q.mediaType,
          }))
        : [{ ...form, mediaType }];

    if (payloadItems.some((it) => !it.title.trim() || !it.imageUrl.trim())) {
      notify('Judul dan berkas/URL media wajib dilengkapi.', 'warning');
      return;
    }

    setSaving(true);
    try {
      await apiPost('/api/v47/gallery', payloadItems.length > 1 ? { items: payloadItems } : payloadItems[0]);
      notify(`${payloadItems.length} item galeri berhasil ditambahkan.`, 'success');
      setQueuedUploads([]);
      setForm({
        title: '',
        imageUrl: '',
        caption: '',
        albumName: 'Galeri Nusantara',
        altText: '',
        location: '',
        activityDate: '',
        photoCredit: user?.fullName || '',
        usageRights: 'Hak Publikasi Internal & Publik DPBI',
        programSlug: '',
        provinceCode: user?.provinceCode || '',
        piiScreened: true,
      });
      await fetchItems();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan galeri.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkAction = async (action: 'approve' | 'reject' | 'archive' | 'delete') => {
    if (selectedIds.length === 0) return;
    setBulkLoading(true);
    try {
      const res = await apiPost<{ affected: number }>('/api/v47/gallery/bulk', { ids: selectedIds, action });
      notify(`Aksi massal selesai diterapkan ke ${res.affected} item galeri.`, 'success');
      setSelectedIds([]);
      setBulkConfirmDelete(false);
      await fetchItems();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses aksi massal.', 'error');
    } finally {
      setBulkLoading(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    try {
      await apiPatch(`/api/v47/gallery/${editingItem.id}`, {
        title: editingItem.title,
        caption: editingItem.caption,
        albumName: editingItem.album_name,
        altText: editingItem.alt_text,
        location: editingItem.location,
        activityDate: editingItem.activity_date,
        photoCredit: editingItem.photo_credit,
        usageRights: editingItem.usage_rights,
        piiScreened: Boolean(editingItem.pii_screened),
        moderationStatus: editingItem.moderation_status,
        isPublic: editingItem.moderation_status === 'disetujui' && Boolean(editingItem.pii_screened),
      });
      notify('Pembaruan item galeri tersimpan.', 'success');
      setEditingItem(null);
      await fetchItems();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan pembaruan galeri.', 'error');
    }
  };

  const openHistory = async (g: any) => {
    try {
      const res = await apiGet<{ history: any[] }>(`/api/v47/gallery/${g.id}/history`);
      setHistoryModal({ title: g.title, items: res.history || [] });
    } catch {
      notify('Gagal memuat riwayat galeri.', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiDelete(`/api/v47/gallery/${deleteTarget.id}`);
      notify('Item galeri dihapus.', 'success');
      setDeleteTarget(null);
      await fetchItems();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus item galeri.', 'error');
    }
  };

  const albums = Array.from(new Set(items.map((i) => String(i.album_name || 'Galeri Nusantara'))));
  const filtered = items.filter((g) => albumFilter === 'semua' || (g.album_name || 'Galeri Nusantara') === albumFilter);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 text-xs items-start">
      <GlassCard className="xl:col-span-5 p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <ImageIcon className="w-4 h-4 text-[#0284C7]" /> Unggah &amp; Kurasi Galeri Nusantara (/galeri)
        </h2>

        <form onSubmit={handleCreateGallery} className="space-y-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMediaType('image')}
              className={`flex-1 py-2 rounded-xl border font-semibold inline-flex items-center justify-center gap-1.5 ${
                mediaType === 'image' ? 'bg-[#0284C7] text-white border-[#0284C7]' : 'border-slate-300 dark:border-slate-700'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" /> Foto (PNG/JPG/WebP)
            </button>
            <button
              type="button"
              onClick={() => setMediaType('video')}
              className={`flex-1 py-2 rounded-xl border font-semibold inline-flex items-center justify-center gap-1.5 ${
                mediaType === 'video' ? 'bg-[#0284C7] text-white border-[#0284C7]' : 'border-slate-300 dark:border-slate-700'
              }`}
            >
              <Video className="w-3.5 h-3.5" /> Video (MP4/WebM · 20MB)
            </button>
          </div>

          <label className="block rounded-xl border-2 border-dashed border-sky-300 dark:border-sky-800 bg-sky-50/40 dark:bg-sky-950/20 p-4 text-center cursor-pointer hover:border-[#0284C7]">
            <Upload className="w-5 h-5 mx-auto text-[#0284C7] mb-1" />
            <p className="font-semibold text-slate-800 dark:text-slate-100">
              {uploading ? 'Mengunggah berkas...' : `Klik untuk memilih ${mediaType === 'video' ? 'Video MP4/WebM' : '1 atau beberapa Foto sekaligus'}`}
            </p>
            <p className="text-[11px] text-slate-500">Validasi magic bytes otomatis · Maks. {mediaType === 'video' ? '20 MB' : '5 MB per foto'}</p>
            <input
              type="file"
              multiple={mediaType === 'image'}
              accept={mediaType === 'video' ? 'video/mp4,video/webm' : 'image/png,image/jpeg,image/webp'}
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                handleMultiFileUpload(e.target.files);
                e.target.value = '';
              }}
            />
          </label>

          {queuedUploads.length > 0 && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 dark:bg-emerald-950/20 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between font-bold text-emerald-800 dark:text-emerald-200">
                <span>Antrean Multi-Unggahan ({queuedUploads.length} berkas)</span>
                <button type="button" onClick={() => setQueuedUploads([])} className="text-rose-600 underline">Kosongkan</button>
              </div>
              {queuedUploads.map((q, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate">{q.title}</span>
                  <button
                    type="button"
                    onClick={() => setQueuedUploads((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-rose-600"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {queuedUploads.length === 0 && (
            <>
              <div>
                <label className="block font-semibold mb-1">Judul Dokumentasi *</label>
                <input
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">URL / Path Media *</label>
                <input
                  required
                  value={form.imageUrl}
                  onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
                  placeholder="/api/public/files/... atau /assets/..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                />
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-semibold mb-1">Album</label>
              <input
                value={form.albumName}
                onChange={(e) => setForm({ ...form, albumName: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Wilayah Provinsi</label>
              <select
                value={form.provinceCode}
                onChange={(e) => setForm({ ...form, provinceCode: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="">Nasional</option>
                {INDONESIA_PROVINCES.map((p) => (
                  <option key={p.code} value={p.code}>{p.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-semibold mb-1">Lokasi Kegiatan</label>
              <input
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                placeholder="Kota / Sekolah"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Tanggal Kegiatan</label>
              <input
                type="date"
                value={form.activityDate}
                onChange={(e) => setForm({ ...form, activityDate: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-semibold mb-1">Kredit Fotografer / Perekam</label>
              <input
                value={form.photoCredit}
                onChange={(e) => setForm({ ...form, photoCredit: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Teks Alternatif (Aksesibilitas)</label>
              <input
                value={form.altText}
                onChange={(e) => setForm({ ...form, altText: e.target.value })}
                placeholder="Deskripsi singkat gambar"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold mb-1">Keterangan / Narasi</label>
            <textarea
              rows={2}
              value={form.caption}
              onChange={(e) => setForm({ ...form, caption: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.piiScreened}
              onChange={(e) => setForm({ ...form, piiScreened: e.target.checked })}
            />
            <span>Lolos penyaringan privasi &amp; izin publikasi (bebas data pribadi sensitif pelajar).</span>
          </label>

          <div className="flex justify-end">
            <button type="submit" disabled={saving || uploading} className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50">
              {saving ? 'Menyimpan...' : queuedUploads.length > 1 ? `Simpan ${queuedUploads.length} Item Galeri` : 'Tambahkan ke Galeri'}
            </button>
          </div>
        </form>
      </GlassCard>

      <GlassCard className="xl:col-span-7 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Koleksi Galeri Terkurasi ({filtered.length})</h3>
          <div className="flex items-center gap-2">
            <select
              value={albumFilter}
              onChange={(e) => setAlbumFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
            >
              <option value="semua">Semua Album</option>
              {albums.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
            <a href="/galeri" className="text-[#0284C7] font-semibold hover:underline inline-flex items-center gap-1">
              Portal /galeri <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        {isNational && selectedIds.length > 0 && (
          <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 p-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-sky-900 dark:text-sky-200">{selectedIds.length} item dipilih</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" disabled={bulkLoading} onClick={() => handleBulkAction('approve')} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold">Setujui Masal</button>
              <button type="button" disabled={bulkLoading} onClick={() => handleBulkAction('reject')} className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold">Tolak</button>
              <button type="button" disabled={bulkLoading} onClick={() => handleBulkAction('archive')} className="px-2.5 py-1 rounded-lg bg-slate-600 text-white font-semibold">Arsipkan</button>
              <button type="button" disabled={bulkLoading} onClick={() => setBulkConfirmDelete(true)} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold">Hapus</button>
            </div>
          </div>
        )}

        {loading ? (
          <LoadingSkeleton rows={4} />
        ) : filtered.length === 0 ? (
          <EmptyState title="Galeri belum terisi" description="Unggah foto atau video kegiatan melalui panel di samping." />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[620px] overflow-y-auto pr-1">
            {filtered.map((g) => {
              const checked = selectedIds.includes(g.id);
              return (
                <div key={g.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2 bg-white/60 dark:bg-slate-900/50">
                  <div className="relative rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 h-32">
                    {g.media_type === 'video' ? (
                      <video src={g.image_url} className="w-full h-full object-cover" controls />
                    ) : (
                      <img src={g.image_url} alt={g.alt_text || g.title} className="w-full h-full object-cover" />
                    )}
                    {isNational && (
                      <input
                        type="checkbox"
                        checked={checked}
                        aria-label={`Pilih ${g.title}`}
                        onChange={(e) =>
                          setSelectedIds((prev) => (e.target.checked ? [...prev, g.id] : prev.filter((x) => x !== g.id)))
                        }
                        className="absolute top-2 left-2 w-4 h-4 accent-[#0284C7]"
                      />
                    )}
                    <span className="absolute top-2 right-2">
                      <Badge tone={g.moderation_status === 'disetujui' ? 'emerald' : g.moderation_status === 'ditolak' ? 'rose' : 'amber'}>
                        {g.moderation_status}
                      </Badge>
                    </span>
                  </div>
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white line-clamp-1">{g.title}</p>
                    <p className="text-[11px] text-slate-500">
                      {g.album_name || 'Galeri Nusantara'} · {g.provinceName || 'Nasional'} {g.media_type === 'video' ? '· Video' : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingItem({ ...g })}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                    >
                      <Edit3 className="w-3 h-3" /> Kelola
                    </button>
                    <button
                      type="button"
                      onClick={() => openHistory(g)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                    >
                      <History className="w-3 h-3" /> Riwayat
                    </button>
                    {isNational && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ id: g.id, title: g.title })}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold ml-auto"
                      >
                        <Trash2 className="w-3 h-3" /> Hapus
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* Edit & Moderation Modal */}
      <Modal open={Boolean(editingItem)} onClose={() => setEditingItem(null)} title="Kelola Item Galeri" maxWidth="max-w-lg">
        {editingItem && (
          <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">Judul</label>
              <input
                required
                value={editingItem.title || ''}
                onChange={(e) => setEditingItem({ ...editingItem, title: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold mb-1">Album</label>
                <input
                  value={editingItem.album_name || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, album_name: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Lokasi</label>
                <input
                  value={editingItem.location || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, location: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Keterangan</label>
              <textarea
                rows={2}
                value={editingItem.caption || ''}
                onChange={(e) => setEditingItem({ ...editingItem, caption: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            {isNational && (
              <div>
                <label className="block font-semibold mb-1">Status Moderasi Publik</label>
                <select
                  value={editingItem.moderation_status || 'menunggu'}
                  onChange={(e) => setEditingItem({ ...editingItem, moderation_status: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  <option value="disetujui">Disetujui &amp; Tayang di /galeri</option>
                  <option value="menunggu">Menunggu Moderasi</option>
                  <option value="ditolak">Ditolak</option>
                  <option value="diarsipkan">Diarsipkan</option>
                </select>
              </div>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(editingItem.pii_screened)}
                onChange={(e) => setEditingItem({ ...editingItem, pii_screened: e.target.checked ? 1 : 0 })}
              />
              <span>Lolos penyaringan privasi &amp; bebas PII sensitif</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingItem(null)} className="px-3 py-2 rounded-xl border border-slate-300 font-semibold">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Simpan</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(historyModal)} onClose={() => setHistoryModal(null)} title={`Riwayat Galeri: ${historyModal?.title || ''}`} maxWidth="max-w-lg">
        {historyModal && (
          <div className="space-y-2 text-xs">
            {historyModal.items.length === 0 ? (
              <p className="text-slate-500">Belum ada riwayat moderasi.</p>
            ) : (
              historyModal.items.map((h: any) => (
                <div key={h.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 flex justify-between gap-2">
                  <div>
                    <p className="font-bold">{h.action} → {h.status_after}</p>
                    <p className="text-slate-500">{h.actor_name} · {h.note}</p>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0">{formatTanggalIndonesia(h.created_at, true)}</span>
                </div>
              ))
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Item Galeri?"
        message={deleteTarget ? `Item "${deleteTarget.title}" akan dihapus permanen.` : ''}
        danger
        confirmLabel="Ya, Hapus"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
      <ConfirmDialog
        open={bulkConfirmDelete}
        title="Hapus Item Galeri Terpilih?"
        message={`Sebanyak ${selectedIds.length} item galeri terpilih akan dihapus permanen.`}
        danger
        confirmLabel="Ya, Hapus Semua"
        loading={bulkLoading}
        onConfirm={() => handleBulkAction('delete')}
        onCancel={() => setBulkConfirmDelete(false)}
      />
    </div>
  );
}

// ==================== 3. FORMULIR DINAMIS PANEL ====================
const FORM_TEMPLATES: {
  id: string;
  label: string;
  title: string;
  category: string;
  description: string;
  fields: DynamicFormField[];
}[] = [
  {
    id: 'tpl-duta',
    label: 'Pendaftaran Duta Pelajar Wilayah',
    title: 'Rekrutmen Duta Pelajar Berbudaya Wilayah',
    category: 'rekruitmen',
    description: 'Formulir seleksi calon Duta Pelajar Berbudaya Indonesia tingkat provinsi.',
    fields: [
      { key: 'sec_identitas', label: 'Data Akademik & Sekolah', type: 'section', required: false },
      { key: 'instansi', label: 'Nama Sekolah / Madrasah', type: 'text', required: true },
      { key: 'nisn', label: 'NISN / Nomor Induk Pelajar', type: 'number', required: true },
      { key: 'minat_bidang', label: 'Minat Bidang Kontribusi', type: 'select', required: true, options: ['Kebudayaan & Seni', 'Literasi Digital', 'Sosial Masyarakat', 'Komunikasi Publik'] },
      { key: 'motivasi', label: 'Motivasi & Rencana Aksi Budaya', type: 'textarea', required: true },
      { key: 'berkas_cv', label: 'Unggah CV / Portofolio (PDF)', type: 'file', required: false },
    ],
  },
  {
    id: 'tpl-lokakarya',
    label: 'Pendaftaran Seminar / Lokakarya',
    title: 'Pendaftaran Lokakarya Literasi Budaya Nusantara',
    category: 'lokakarya',
    description: 'Registrasi peserta seminar daring/luring beserta e-sertifikat kehadiran.',
    fields: [
      { key: 'instansi', label: 'Asal Sekolah / Instansi', type: 'text', required: true },
      { key: 'kehadiran', label: 'Mode Kehadiran', type: 'radio', required: true, options: ['Hadir Luring (Lokasi)', 'Hadir Daring (Video Konferensi)'] },
      { key: 'sesi_pilihan', label: 'Topik Sesi yang Diminati', type: 'checkbox_group', required: true, options: ['Pelestarian Bahasa Daerah', 'Jurnalistik Pelajar', 'Digitalisasi Arsip Budaya'] },
      { key: 'persetujuan_tata_tertib', label: 'Saya bersedia mengikuti kegiatan hingga selesai', type: 'checkbox', required: true },
    ],
  },
  {
    id: 'tpl-delegasi',
    label: 'Pengajuan Delegasi Program Budaya',
    title: 'Pengajuan Delegasi Festival Budaya Nasional',
    category: 'kegiatan',
    description: 'Pendataan utusan provinsi dan kebutuhan logistik delegasi budaya.',
    fields: [
      { key: 'tanggal_keberangkatan', label: 'Rencana Tanggal Kedatangan', type: 'date', required: true },
      { key: 'kategori_karya', label: 'Kategori Karya yang Ditampilkan', type: 'select', required: true, options: ['Tari Tradisional', 'Musik Daerah', 'Pameran Kriya & Wastra', 'Orasi Budaya'] },
      { key: 'surat_tugas', label: 'Unggah Surat Rekomendasi / Tugas (PDF)', type: 'file', required: true },
    ],
  },
  {
    id: 'tpl-evaluasi',
    label: 'Survei Evaluasi Pasca-Kegiatan',
    title: 'Kuesioner Evaluasi Dampak Kegiatan DPBI',
    category: 'kegiatan',
    description: 'Penilaian kepuasan peserta dan masukan perbaikan program wilayah.',
    fields: [
      { key: 'skor_kepuasan', label: 'Skor Kepuasan Keseluruhan (1-5)', type: 'number', required: true },
      { key: 'aspek_terbaik', label: 'Aspek Paling Bermanfaat', type: 'checkbox_group', required: false, options: ['Materi Narasumber', 'Pendampingan Panitia', 'Jejaring Lintas Daerah'] },
      { key: 'saran', label: 'Masukan & Rekomendasi Perbaikan', type: 'textarea', required: true },
    ],
  },
  {
    id: 'tpl-relawan',
    label: 'Pendataan Relawan & Panitia Daerah',
    title: 'Pendaftaran Panitia Pelaksana Kegiatan Daerah',
    category: 'rekruitmen',
    description: 'Rekrutmen tim teknis, media dokumentasi, dan narahubung kegiatan daerah.',
    fields: [
      { key: 'divisi', label: 'Pilihan Divisi Kepanitiaan', type: 'radio', required: true, options: ['Acara & Protokoler', 'Media & Dokumentasi', 'Humas & Kemitraan', 'Logistik'] },
      { key: 'pengalaman', label: 'Ringkasan Pengalaman Organisasi', type: 'textarea', required: true },
    ],
  },
];

export function FormulirPanel({
  forms: externalForms,
  onReload,
}: {
  forms?: any[];
  onReload?: () => void;
}) {
  const { user, notify } = useAuth();
  const isNational = NATIONAL_EDIT_ROLES.includes(user?.role || '');
  const isKorwil = user?.role === 'koordinator_wilayah';

  const [forms, setForms] = useState<any[]>(externalForms || []);
  const [loading, setLoading] = useState(!externalForms);
  const [editingFormId, setEditingFormId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [category, setCategory] = useState('kegiatan');
  const [description, setDescription] = useState('');
  const [quota, setQuota] = useState('');
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [status, setStatus] = useState<'aktif' | 'draft' | 'ditutup'>(isKorwil ? 'draft' : 'aktif');
  const [provinceScope, setProvinceScope] = useState(isKorwil ? user?.provinceCode || '' : '');
  const [confirmationMessage, setConfirmationMessage] = useState(
    'Pendaftaran atau kiriman formulir Anda telah diterima dan tercatat resmi.'
  );
  const [notifyEmails, setNotifyEmails] = useState('');
  const [fields, setFields] = useState<DynamicFormField[]>([
    { key: 'instansi', label: 'Asal Sekolah / Instansi', type: 'text', required: true },
    { key: 'motivasi', label: 'Motivasi Mengikuti Kegiatan', type: 'textarea', required: true },
  ]);

  const [qrModal, setQrModal] = useState<{ title: string; url: string; dataUrl: string } | null>(null);
  const [previewModal, setPreviewModal] = useState<{ title: string; description: string; fields: DynamicFormField[]; mode: 'desktop' | 'mobile' } | null>(null);
  const [submissionsModal, setSubmissionsModal] = useState<{ formId: string; title: string; items: any[] } | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string; submissionCount?: number; softDeleteNote?: string } | null>(null);

  useEffect(() => {
    if (externalForms) {
      setForms(externalForms);
      setLoading(false);
    }
  }, [externalForms]);

  const fetchForms = async () => {
    setLoading(true);
    try {
      const res = await apiGet<{ forms: any[] }>('/api/v47/forms');
      setForms(res.forms || []);
      onReload?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat daftar formulir.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!externalForms) fetchForms();
  }, []);

  const resetBuilder = () => {
    setEditingFormId(null);
    setTitle('');
    setSlug('');
    setCategory('kegiatan');
    setDescription('');
    setQuota('');
    setOpensAt('');
    setClosesAt('');
    setStatus(isKorwil ? 'draft' : 'aktif');
    setProvinceScope(isKorwil ? user?.provinceCode || '' : '');
    setConfirmationMessage('Pendaftaran atau kiriman formulir Anda telah diterima dan tercatat resmi.');
    setNotifyEmails('');
    setFields([
      { key: 'instansi', label: 'Asal Sekolah / Instansi', type: 'text', required: true },
      { key: 'motivasi', label: 'Motivasi Mengikuti Kegiatan', type: 'textarea', required: true },
    ]);
  };

  const applyTemplate = (tplId: string) => {
    const tpl = FORM_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    setTitle(tpl.title);
    setCategory(tpl.category);
    setDescription(tpl.description);
    setFields(tpl.fields.map((f) => ({ ...f, options: f.options ? [...f.options] : undefined })));
    notify(`Template "${tpl.label}" diterapkan. Silakan sesuaikan kolom & slug.`, 'info');
  };

  const addField = (type: DynamicFormField['type'] = 'text') => {
    const idx = fields.length + 1;
    setFields((prev) => [
      ...prev,
      {
        key: `kolom_${idx}`,
        label: type === 'section' ? `Bagian ${idx}` : `Pertanyaan ${idx}`,
        type,
        required: type !== 'section',
        options: ['select', 'radio', 'checkbox_group'].includes(type) ? ['Pilihan 1', 'Pilihan 2'] : undefined,
      },
    ]);
  };

  const moveField = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= fields.length) return;
    setFields((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      notify('Judul formulir wajib diisi.', 'warning');
      return;
    }
    if (fields.length === 0) {
      notify('Tambahkan minimal 1 kolom pertanyaan.', 'warning');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        slug: slug.trim() || undefined,
        category,
        description,
        quota: quota ? Number(quota) : null,
        opensAt: opensAt ? new Date(opensAt).toISOString() : null,
        closesAt: closesAt ? new Date(closesAt).toISOString() : null,
        status,
        provinceScope: provinceScope || null,
        confirmationMessage,
        notifyEmails,
        fields: fields.map((f, i) => ({
          ...f,
          key: (f.key || `kolom_${i + 1}`).replace(/[^a-zA-Z0-9_]/g, '_'),
        })),
      };
      if (editingFormId) {
        await apiPatch(`/api/v47/forms/${editingFormId}`, payload);
        notify('Formulir dinamis berhasil diperbarui.', 'success');
      } else {
        const res = await apiPost<{ approvalStatus: string }>('/api/v47/forms', payload);
        notify(
          res.approvalStatus === 'menunggu_nasional'
            ? 'Formulir wilayah berhasil diajukan dan menunggu persetujuan Nasional!'
            : 'Formulir dinamis berhasil diterbitkan!',
          'success'
        );
      }
      resetBuilder();
      await fetchForms();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan formulir dinamis.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const loadFormIntoEditor = (df: any) => {
    setEditingFormId(df.id);
    setTitle(df.title || '');
    setSlug(df.slug || '');
    setCategory(df.category || 'kegiatan');
    setDescription(df.description || '');
    setQuota(df.quota ? String(df.quota) : '');
    setStatus(df.status || 'aktif');
    setProvinceScope(df.provinceScope || '');
    setConfirmationMessage(df.confirmationMessage || '');
    setNotifyEmails(Array.isArray(df.notifyEmails) ? df.notifyEmails.join(', ') : '');
    setFields(Array.isArray(df.fields) ? df.fields : []);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openQrCode = async (df: any) => {
    const publicUrl = `${window.location.origin}/formulir/${df.slug}`;
    try {
      const dataUrl = await QRCode.toDataURL(publicUrl, { width: 320, margin: 2 });
      setQrModal({ title: df.title, url: publicUrl, dataUrl });
    } catch {
      notify('Gagal membuat QR Code formulir.', 'error');
    }
  };

  const copyLink = (formSlug: string) => {
    const full = `${window.location.origin}/formulir/${formSlug}`;
    navigator.clipboard?.writeText(full);
    notify(`Tautan /formulir/${formSlug} disalin ke papan klip.`, 'success');
  };

  const handleDuplicate = async (df: any) => {
    try {
      await apiPost(`/api/v47/forms/${df.id}/duplicate`, {});
      notify(`Formulir "${df.title}" berhasil diduplikasi.`, 'success');
      await fetchForms();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menduplikasi formulir.', 'error');
    }
  };

  const openSubmissions = async (df: any) => {
    try {
      const res = await apiGet<{ submissions: any[] }>(`/api/v47/forms/${df.id}/submissions`);
      setSubmissionsModal({ formId: df.id, title: df.title, items: res.submissions || [] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat daftar pendaftar.', 'error');
    }
  };

  const handleReviewSubmission = async (formId: string, subId: string, nextStatus: 'disetujui' | 'ditolak' | 'ditinjau') => {
    try {
      await apiPatch(`/api/v47/forms/${formId}/submissions/${subId}`, {
        status: nextStatus,
        reviewerNote: reviewNotes[subId] || '',
      });
      notify(`Status pendaftar diperbarui menjadi ${nextStatus}.`, 'success');
      const res = await apiGet<{ submissions: any[] }>(`/api/v47/forms/${formId}/submissions`);
      setSubmissionsModal((prev) => (prev ? { ...prev, items: res.submissions || [] } : null));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui status pendaftar.', 'error');
    }
  };

  const requestDeleteForm = async (df: { id: string; title: string }) => {
    try {
      const impact = await apiGet<{ submissionCount: number; softDeleteNote: string }>(
        `/api/v49/forms/${encodeURIComponent(df.id)}/delete-impact`
      );
      setDeleteTarget({ id: df.id, title: df.title, submissionCount: impact.submissionCount, softDeleteNote: impact.softDeleteNote });
    } catch {
      setDeleteTarget({ id: df.id, title: df.title });
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiDelete(`/api/v49/forms/${deleteTarget.id}`);
      notify('Formulir dipindahkan ke Pusat Sampah (riwayat kiriman tetap terlindungi).', 'success');
      setDeleteTarget(null);
      await fetchForms();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus formulir.', 'error');
    }
  };

  return (
    <div className="space-y-5 text-xs">
      {isKorwil && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-amber-900 dark:text-amber-200">
          <strong>Catatan Formulir Regional (Korwil):</strong> Formulir yang dibuat oleh Koordinator Wilayah akan masuk antrean <strong>Persetujuan Nasional</strong> terlebih dahulu sebelum link publiknya dapat diakses peserta.
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <GlassCard className="xl:col-span-7 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#0284C7]" />
              {editingFormId ? 'Ubah Formulir Dinamis' : 'Pembuat Formulir Pendaftaran Dinamis (/formulir)'}
            </h2>
            <div className="flex items-center gap-2">
              {!editingFormId && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) applyTemplate(e.target.value);
                    e.target.value = '';
                  }}
                  className="rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/30 px-2.5 py-1.5 font-semibold text-[#0284C7]"
                >
                  <option value="">Terapkan Template Siap Pakai...</option>
                  {FORM_TEMPLATES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>{tpl.label}</option>
                  ))}
                </select>
              )}
              {editingFormId && (
                <button type="button" onClick={resetBuilder} className="px-2.5 py-1 rounded-lg border border-slate-300 font-semibold">
                  Batal Ubah
                </button>
              )}
            </div>
          </div>

          <form onSubmit={handleSaveForm} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Judul Formulir / Open Recruitment *</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Custom URL Slug (maks 3 segmen, cth: lampung/pendataan)</label>
                <div className="flex items-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 overflow-hidden">
                  <span className="px-2.5 py-2 bg-slate-100 dark:bg-slate-900 text-slate-500 font-mono text-[11px] border-r border-slate-200 dark:border-slate-800">
                    /formulir/
                  </span>
                  <input
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder="otomatis-dari-judul"
                    className="flex-1 min-w-0 px-2.5 py-2 bg-transparent font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block font-semibold mb-1">Kategori</label>
                <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                  <option value="kegiatan">Pendaftaran Kegiatan</option>
                  <option value="rekruitmen">Open Recruitment</option>
                  <option value="lokakarya">Lokakarya &amp; Webinar</option>
                  <option value="survei">Survei &amp; Evaluasi</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Kuota</label>
                <input type="number" min={1} value={quota} onChange={(e) => setQuota(e.target.value)} placeholder="Tanpa batas" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Status Formulir</label>
                <select value={status} onChange={(e) => setStatus(e.target.value as any)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                  {isNational && <option value="aktif">Aktif / Terbuka</option>}
                  <option value="draft">{isKorwil ? 'Ajukan ke Nasional' : 'Draft'}</option>
                  <option value="ditutup">Ditutup</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Lingkup Provinsi</label>
                <select
                  value={provinceScope}
                  disabled={isKorwil}
                  onChange={(e) => setProvinceScope(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-70"
                >
                  <option value="">Nasional</option>
                  {INDONESIA_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>{p.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Deskripsi &amp; Ketentuan Pendaftaran</label>
              <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
            </div>

            {/* Visual Field Builder (All 11 types) */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3 bg-slate-50/50 dark:bg-slate-900/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-white">Daftar Pertanyaan ({fields.length} komponen)</span>
                <button
                  type="button"
                  onClick={() => addField('text')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" /> Tambah Pertanyaan
                </button>
              </div>

              <div className="space-y-2.5">
                {fields.map((f, idx) => (
                  <div key={`${f.key}-${idx}`} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <div className="sm:col-span-5">
                        <input
                          value={f.label}
                          onChange={(e) =>
                            setFields((prev) => prev.map((it, i) => (i === idx ? { ...it, label: e.target.value } : it)))
                          }
                          placeholder="Label pertanyaan / judul seksi"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-semibold"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <select
                          value={f.type}
                          onChange={(e) => {
                            const nextType = e.target.value as DynamicFormField['type'];
                            setFields((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? {
                                      ...it,
                                      type: nextType,
                                      required: nextType === 'section' ? false : it.required,
                                      options: ['select', 'radio', 'checkbox_group'].includes(nextType)
                                        ? it.options?.length
                                          ? it.options
                                          : ['Opsi A', 'Opsi B']
                                        : it.options,
                                    }
                                  : it
                              )
                            );
                          }}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                        >
                          {(Object.keys(FORM_FIELD_TYPE_LABELS) as DynamicFormField['type'][]).map((t) => (
                            <option key={t} value={t}>{FORM_FIELD_TYPE_LABELS[t]}</option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-3 flex items-center justify-end gap-1">
                        {f.type !== 'section' && (
                          <label className="inline-flex items-center gap-1 mr-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={f.required}
                              onChange={(e) =>
                                setFields((prev) => prev.map((it, i) => (i === idx ? { ...it, required: e.target.checked } : it)))
                              }
                            />
                            <span className="text-[11px]">Wajib</span>
                          </label>
                        )}
                        <button type="button" onClick={() => moveField(idx, -1)} disabled={idx === 0} className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-30" title="Naik"><ChevronUp className="w-3.5 h-3.5" /></button>
                        <button type="button" onClick={() => moveField(idx, 1)} disabled={idx === fields.length - 1} className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-30" title="Turun"><ChevronDown className="w-3.5 h-3.5" /></button>
                        <button
                          type="button"
                          onClick={() => setFields((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 rounded border border-rose-200 text-rose-600"
                          title="Hapus kolom"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {['select', 'radio', 'checkbox_group'].includes(f.type) && (
                      <div>
                        <input
                          value={(f.options || []).join(', ')}
                          onChange={(e) =>
                            setFields((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? { ...it, options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) }
                                  : it
                              )
                            )
                          }
                          placeholder="Daftar pilihan dipisahkan koma (cth: Luring, Daring)"
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2.5 py-1 text-[11px]"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Pesan Konfirmasi Setelah Kirim</label>
                <input
                  value={confirmationMessage}
                  onChange={(e) => setConfirmationMessage(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Email Notifikasi Panitia (opsional, pisahkan koma)</label>
                <input
                  value={notifyEmails}
                  onChange={(e) => setNotifyEmails(e.target.value)}
                  placeholder="panitia@dpbi.or.id"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  setPreviewModal({
                    title: title || 'Pratinjau Formulir DPBI',
                    description,
                    fields,
                    mode: 'desktop',
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
              >
                <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> Pratinjau Desktop / Mobile
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50">
                {saving ? 'Menyimpan...' : editingFormId ? 'Simpan Pembaruan Formulir' : isKorwil ? 'Ajukan Formulir Wilayah' : 'Terbitkan Formulir'}
              </button>
            </div>
          </form>
        </GlassCard>

        {/* FORM LIST */}
        <GlassCard className="xl:col-span-5 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Daftar Formulir ({forms.length})</h3>
            <a href="/formulir" className="text-[#0284C7] font-semibold hover:underline inline-flex items-center gap-1">
              Kanal /formulir <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          {loading ? (
            <LoadingSkeleton rows={4} />
          ) : forms.length === 0 ? (
            <EmptyState title="Belum ada formulir" description="Buat formulir baru atau pilih dari 5 template siap pakai." />
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-[650px] overflow-y-auto pr-1">
              {forms.map((df) => (
                <div key={df.id} className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 dark:text-white leading-snug">{df.title}</p>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">/formulir/{df.slug}</p>
                      <p className="text-[11px] text-slate-500">
                        {df.provinceName || 'Nasional'} · {df.submissionCount || 0} pendaftar
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <Badge tone={df.status === 'aktif' ? 'emerald' : df.status === 'draft' ? 'amber' : 'neutral'}>{df.status}</Badge>
                      {df.approvalStatus && df.approvalStatus !== 'disetujui' && (
                        <Badge tone={df.approvalStatus === 'ditolak' ? 'rose' : 'amber'}>{df.approvalStatus}</Badge>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" onClick={() => copyLink(df.slug)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold">
                      <Copy className="w-3 h-3" /> Salin Link
                    </button>
                    <button type="button" onClick={() => openQrCode(df)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold">
                      <QrCode className="w-3 h-3 text-[#0284C7]" /> QR
                    </button>
                    <button type="button" onClick={() => loadFormIntoEditor(df)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold">
                      <Edit3 className="w-3 h-3" /> Ubah
                    </button>
                    <button type="button" onClick={() => handleDuplicate(df)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold">
                      <Plus className="w-3 h-3" /> Duplikat
                    </button>
                    <button type="button" onClick={() => openSubmissions(df)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-sky-200 text-[#0284C7] font-semibold">
                      Pendaftar ({df.submissionCount || 0})
                    </button>
                    {isNational && (
                      <button type="button" onClick={() => requestDeleteForm({ id: df.id, title: df.title })} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold ml-auto">
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* QR Code Modal */}
      <Modal open={Boolean(qrModal)} onClose={() => setQrModal(null)} title={`QR Code: ${qrModal?.title || ''}`} maxWidth="max-w-sm">
        {qrModal && (
          <div className="space-y-3 text-center text-xs">
            <img src={qrModal.dataUrl} alt="QR Formulir" className="w-56 h-56 mx-auto rounded-xl border border-slate-200 p-2 bg-white" />
            <p className="font-mono text-[11px] break-all text-slate-600 dark:text-slate-300">{qrModal.url}</p>
            <div className="flex justify-center gap-2">
              <a href={qrModal.dataUrl} download="qr-formulir-dpbi.png" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                <Download className="w-3.5 h-3.5" /> Unduh PNG QR
              </a>
            </div>
          </div>
        )}
      </Modal>

      {/* Interactive Desktop/Mobile Live Preview Modal */}
      <Modal open={Boolean(previewModal)} onClose={() => setPreviewModal(null)} title="Pratinjau Interaktif Formulir" maxWidth="max-w-3xl">
        {previewModal && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewModal({ ...previewModal, mode: 'desktop' })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold border ${
                  previewModal.mode === 'desktop' ? 'bg-[#0284C7] text-white border-[#0284C7]' : 'border-slate-300'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" /> Desktop
              </button>
              <button
                type="button"
                onClick={() => setPreviewModal({ ...previewModal, mode: 'mobile' })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold border ${
                  previewModal.mode === 'mobile' ? 'bg-[#0284C7] text-white border-[#0284C7]' : 'border-slate-300'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" /> Mobile (375px)
              </button>
            </div>
            <div className={`mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 p-5 space-y-3 transition-all ${previewModal.mode === 'mobile' ? 'max-w-[375px]' : 'w-full'}`}>
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">{previewModal.title}</h3>
              {previewModal.description && <p className="text-slate-600 dark:text-slate-300">{previewModal.description}</p>}
              {previewModal.fields.map((f, idx) =>
                f.type === 'section' ? (
                  <div key={idx} className="pt-2 border-b border-slate-200 dark:border-slate-700 pb-1 font-bold text-sm text-[#0284C7]">{f.label}</div>
                ) : (
                  <div key={idx} className="space-y-1">
                    <label className="block font-semibold">{f.label} {f.required && <span className="text-rose-500">*</span>}</label>
                    {f.type === 'textarea' ? (
                      <textarea rows={2} disabled className="w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-950 px-2.5 py-1.5" placeholder="Isian paragraf..." />
                    ) : f.type === 'select' ? (
                      <select disabled className="w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-950 px-2.5 py-1.5">
                        {(f.options || []).map((o) => <option key={o}>{o}</option>)}
                      </select>
                    ) : f.type === 'radio' ? (
                      <div className="space-y-1">{(f.options || []).map((o) => <div key={o} className="flex items-center gap-2"><input type="radio" disabled /><span>{o}</span></div>)}</div>
                    ) : f.type === 'checkbox_group' ? (
                      <div className="space-y-1">{(f.options || []).map((o) => <div key={o} className="flex items-center gap-2"><input type="checkbox" disabled /><span>{o}</span></div>)}</div>
                    ) : f.type === 'checkbox' ? (
                      <div className="flex items-center gap-2"><input type="checkbox" disabled /><span>Ya, saya menyetujui</span></div>
                    ) : f.type === 'file' ? (
                      <div className="rounded-lg border border-dashed border-slate-300 p-2 text-slate-400">Unggahan berkas (PDF/DOCX/Gambar)</div>
                    ) : (
                      <input type={f.type} disabled className="w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-950 px-2.5 py-1.5" />
                    )}
                  </div>
                )
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Submissions & Review Modal */}
      <Modal
        open={Boolean(submissionsModal)}
        onClose={() => setSubmissionsModal(null)}
        title={`Pendaftar: ${submissionsModal?.title || ''}`}
        maxWidth="max-w-3xl"
      >
        {submissionsModal && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-600 dark:text-slate-300">Total pendaftar tercatat: {submissionsModal.items.length}</span>
              <div className="flex items-center gap-2">
                {isNational && (
                  <>
                    <a
                      href={apiUrl(`/api/v47/forms/${submissionsModal.formId}/export-xlsx`)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" /> Unduh Excel (.xlsx)
                    </a>
                    <a
                      href={apiUrl(`/api/v47/forms/${submissionsModal.formId}/export-csv`)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" /> CSV
                    </a>
                  </>
                )}
              </div>
            </div>
            {submissionsModal.items.length === 0 ? (
              <p className="py-6 text-center text-slate-500">Belum ada kiriman pendaftar.</p>
            ) : (
              <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
                {submissionsModal.items.map((sub) => (
                  <div key={sub.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{sub.submitterName} · {sub.submitterEmail}</p>
                        <p className="text-[11px] font-mono text-slate-500">{sub.referenceCode} · {sub.provinceName} · {formatTanggalIndonesia(sub.createdAt, true)}</p>
                      </div>
                      <Badge tone={sub.status === 'disetujui' ? 'emerald' : sub.status === 'ditolak' ? 'rose' : 'sky'}>{sub.status}</Badge>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                      {Object.entries(sub.answers || {}).map(([k, v]: [string, any]) => (
                        <div key={k}>
                          <span className="font-semibold text-slate-500">{k}: </span>
                          {v && typeof v === 'object' && v.fileId ? (
                            <a href={apiUrl(`/api/v47/forms/${submissionsModal.formId}/files/${v.fileId}?download=1`)} className="text-[#0284C7] underline">
                              {v.fileName || 'Unduh Berkas'}
                            </a>
                          ) : Array.isArray(v) ? (
                            <span>{v.join(', ')}</span>
                          ) : (
                            <span>{String(v ?? '-')}</span>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        value={reviewNotes[sub.id] ?? sub.reviewNote ?? ''}
                        onChange={(e) => setReviewNotes((prev) => ({ ...prev, [sub.id]: e.target.value }))}
                        placeholder="Catatan peninjau..."
                        className="flex-1 min-w-[160px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1"
                      />
                      <button type="button" onClick={() => handleReviewSubmission(submissionsModal.formId, sub.id, 'disetujui')} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold">Setujui</button>
                      <button type="button" onClick={() => handleReviewSubmission(submissionsModal.formId, sub.id, 'ditolak')} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold">Tolak</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Pindahkan Formulir ke Pusat Sampah?"
        message={
          deleteTarget
            ? deleteTarget.softDeleteNote || `Formulir "${deleteTarget.title}" akan dipindahkan ke Pusat Sampah. Data kiriman responden tetap tersimpan aman.`
            : ''
        }
        danger
        confirmLabel="Ya, Pindahkan ke Sampah"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

// ==================== 4. KEMITRAAN / MITRA PANEL ====================
export function MitraPanel({
  partners: externalPartners,
  onReload,
}: {
  partners?: any[];
  onReload?: () => void;
}) {
  const { user, notify } = useAuth();
  const [partners, setPartners] = useState<any[]>(externalPartners || []);
  const [loading, setLoading] = useState(!externalPartners);
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('semua');

  const [selected, setSelected] = useState<any | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [replyText, setReplyText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [uploadingMou, setUploadingMou] = useState(false);

  useEffect(() => {
    if (externalPartners) {
      setPartners(externalPartners);
      setLoading(false);
    }
  }, [externalPartners]);

  const fetchPartners = async () => {
    setLoading(true);
    try {
      const res = await apiGet<{ partners: any[] }>('/api/v47/partners');
      setPartners(res.partners || []);
      onReload?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat data mitra.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!externalPartners) fetchPartners();
  }, []);

  const openManageModal = async (pt: any) => {
    setSelected({
      ...pt,
      validFrom: pt.validFrom || '',
      validUntil: pt.validUntil || '',
      partnerStatus: pt.partnerStatus || 'aktif',
      picName: pt.picName || user?.fullName || '',
      decisionNote: pt.decisionNote || '',
      publicMilestoneNote: pt.publicMilestoneNote || '',
      monitoringNotes: pt.monitoringNotes || '',
      outcomeReport: pt.outcomeReport || '',
    });
    try {
      const res = await apiGet<{ messages: any[] }>(`/api/v47/partners/${pt.id}/messages`);
      setMessages(res.messages || []);
    } catch {
      setMessages([]);
    }
  };

  const handleSavePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    try {
      await apiPatch(`/api/v47/partners/${selected.id}`, {
        status: selected.status,
        partnerStatus: selected.partnerStatus,
        validFrom: selected.validFrom || null,
        validUntil: selected.validUntil || null,
        picName: selected.picName,
        decisionNote: selected.decisionNote,
        publicMilestoneNote: selected.publicMilestoneNote,
        monitoringNotes: selected.monitoringNotes,
        outcomeReport: selected.outcomeReport,
      });
      notify(`Data kemitraan ${selected.trackingCode} disimpan.`, 'success');
      setSelected(null);
      await fetchPartners();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan pembaruan kemitraan.', 'error');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || replyText.trim().length < 3) return;
    setSendingMsg(true);
    try {
      await apiPost(`/api/v47/partners/${selected.id}/messages`, { message: replyText.trim() });
      setReplyText('');
      const res = await apiGet<{ messages: any[] }>(`/api/v47/partners/${selected.id}/messages`);
      setMessages(res.messages || []);
      notify('Pesan balasan terkirim ke email & portal mitra.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim pesan.', 'error');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleUploadMou = async (file: File) => {
    if (!selected) return;
    setUploadingMou(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiPostFormData<{ fileId: string; originalName: string }>(`/api/v47/partners/${selected.id}/upload-mou`, fd);
      setSelected((prev: any) => (prev ? { ...prev, mouFileId: res.fileId, mouFileName: res.originalName } : null));
      notify('Berkas MoU berhasil diunggah.', 'success');
      await fetchPartners();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah berkas MoU.', 'error');
    } finally {
      setUploadingMou(false);
    }
  };

  const handleRemindExpiry = async (ptId: string) => {
    try {
      await apiPost(`/api/v47/partners/${ptId}/remind-expiry`, {});
      notify('Email pengingat masa berlaku kemitraan telah dikirim.', 'success');
      const res = await apiGet<{ messages: any[] }>(`/api/v47/partners/${ptId}/messages`);
      setMessages(res.messages || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim pengingat.', 'error');
    }
  };

  const total = partners.length;
  const activeCount = partners.filter((p) => p.status === 'disetujui' && p.partnerStatus === 'aktif' && !p.isExpired).length;
  const pendingCount = partners.filter((p) => ['diajukan', 'ditinjau', 'diskusi_lanjutan'].includes(p.status)).length;
  const expiringSoonCount = partners.filter((p) => p.isExpiringSoon).length;

  const filtered = partners.filter((p) => {
    const matchStatus =
      statusFilter === 'semua' ||
      (statusFilter === 'segera_berakhir' ? p.isExpiringSoon : statusFilter === 'berakhir' ? p.isExpired : p.status === statusFilter);
    const q = searchQ.trim().toLowerCase();
    const matchQ =
      !q ||
      String(p.organizationName || '').toLowerCase().includes(q) ||
      String(p.trackingCode || '').toLowerCase().includes(q) ||
      String(p.title || '').toLowerCase().includes(q);
    return matchStatus && matchQ;
  });

  return (
    <div className="space-y-4 text-xs">
      {/* Stats Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <GlassCard className="p-3.5"><p className="text-[11px] text-slate-500">Total Pengajuan</p><p className="text-xl font-bold text-slate-900 dark:text-white">{total}</p></GlassCard>
        <GlassCard className="p-3.5"><p className="text-[11px] text-slate-500">Mitra Aktif</p><p className="text-xl font-bold text-emerald-600">{activeCount}</p></GlassCard>
        <GlassCard className="p-3.5"><p className="text-[11px] text-slate-500">Menunggu / Proses</p><p className="text-xl font-bold text-[#0284C7]">{pendingCount}</p></GlassCard>
        <GlassCard className="p-3.5"><p className="text-[11px] text-slate-500">Segera Berakhir (&le; 30 hr)</p><p className="text-xl font-bold text-amber-600">{expiringSoonCount}</p></GlassCard>
      </div>

      <GlassCard className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Handshake className="w-4 h-4 text-[#0284C7]" /> Manajemen Kemitraan, Sponsor &amp; MoU (/mitra)
          </h2>
          <a href="/mitra" className="text-[#0284C7] font-semibold hover:underline inline-flex items-center gap-1">
            Portal /mitra <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Cari instansi, token, judul kerja sama..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5">
            <option value="semua">Semua Status</option>
            <option value="diajukan">Diajukan</option>
            <option value="ditinjau">Ditinjau</option>
            <option value="diskusi_lanjutan">Diskusi Lanjutan / MoU</option>
            <option value="disetujui">Disetujui</option>
            <option value="segera_berakhir">Masa Berlaku Segera Berakhir</option>
            <option value="berakhir">Sudah Berakhir</option>
            <option value="ditolak">Ditolak</option>
          </select>
        </div>

        {loading ? (
          <LoadingSkeleton rows={4} />
        ) : filtered.length === 0 ? (
          <EmptyState title="Belum ada data kemitraan" description="Usulan baru dari portal publik /mitra akan masuk ke daftar ini." />
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
            {filtered.map((pt) => (
              <div key={pt.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {pt.trackingCode} — {pt.organizationName} ({pt.title})
                  </p>
                  <p className="text-slate-500">
                    {pt.partnershipType} · Narahubung: {pt.contactName} ({pt.contactEmail})
                    {pt.validUntil ? ` · Berlaku s.d. ${pt.validUntil}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {pt.isExpiringSoon && <Badge tone="amber">Segera Berakhir</Badge>}
                  {pt.isExpired && <Badge tone="rose">Berakhir</Badge>}
                  {pt.mouFileId && <Badge tone="emerald">MoU Terlampir</Badge>}
                  <Badge tone={pt.status === 'disetujui' ? 'emerald' : pt.status === 'ditolak' ? 'rose' : 'sky'}>{pt.status}</Badge>
                  <button
                    type="button"
                    onClick={() => openManageModal(pt)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                  >
                    Kelola &amp; Pesan
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `Kemitraan ${selected.trackingCode}: ${selected.organizationName}` : 'Kelola Kemitraan'}
        maxWidth="max-w-3xl"
      >
        {selected && (
          <div className="space-y-5 text-xs">
            <form onSubmit={handleSavePartner} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold mb-1">Status Pengajuan</label>
                  <select value={selected.status} onChange={(e) => setSelected({ ...selected, status: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2">
                    <option value="diajukan">Diajukan</option>
                    <option value="ditinjau">Ditinjau</option>
                    <option value="perlu_revisi">Perlu Revisi</option>
                    <option value="diskusi_lanjutan">Diskusi Lanjutan / MoU</option>
                    <option value="disetujui">Disetujui</option>
                    <option value="ditolak">Ditolak</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Status Keaktifan Mitra</label>
                  <select value={selected.partnerStatus} onChange={(e) => setSelected({ ...selected, partnerStatus: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2">
                    <option value="aktif">Aktif</option>
                    <option value="nonaktif">Nonaktif / Tangguh</option>
                    <option value="berakhir">Berakhir / Selesai</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">PIC DPBI</label>
                  <input value={selected.picName} onChange={(e) => setSelected({ ...selected, picName: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold mb-1">Berlaku Dari</label>
                  <input type="date" value={selected.validFrom} onChange={(e) => setSelected({ ...selected, validFrom: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Berlaku Hingga</label>
                  <input type="date" value={selected.validUntil} onChange={(e) => setSelected({ ...selected, validUntil: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold mb-1">Catatan Publik (Tampil di Pelacakan Token)</label>
                  <textarea rows={2} value={selected.decisionNote} onChange={(e) => setSelected({ ...selected, decisionNote: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Laporan Capaian / Monitoring Internal</label>
                  <textarea rows={2} value={selected.monitoringNotes} onChange={(e) => setSelected({ ...selected, monitoringNotes: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2" />
                </div>
              </div>

              {/* Files & MoU section */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="flex flex-wrap items-center gap-2">
                  {selected.attachmentFileId && (
                    <a href={apiUrl(`/api/v47/partners/${selected.id}/files/${selected.attachmentFileId}?download=1`)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 font-semibold">
                      <Download className="w-3.5 h-3.5" /> Proposal ({selected.attachmentFileName || 'Berkas'})
                    </a>
                  )}
                  {selected.mouFileId && (
                    <a href={apiUrl(`/api/v47/partners/${selected.id}/files/${selected.mouFileId}?download=1`)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                      <Download className="w-3.5 h-3.5" /> MoU ({selected.mouFileName || 'MoU'})
                    </a>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#0284C7] text-[#0284C7] font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" /> {uploadingMou ? 'Mengunggah...' : 'Unggah MoU PDF/DOCX'}
                    <input
                      type="file"
                      accept=".pdf,.docx"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadMou(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => handleRemindExpiry(selected.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 text-amber-800 bg-amber-50 font-semibold"
                  >
                    <Clock className="w-3.5 h-3.5" /> Kirim Pengingat
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Simpan Pembaruan</button>
              </div>
            </form>

            {/* 2-Way Chat Thread */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <h4 className="font-bold text-slate-900 dark:text-white">Riwayat Komunikasi 2-Arah Mitra &amp; DPBI ({messages.length})</h4>
              <div className="max-h-52 overflow-y-auto space-y-2 bg-slate-50 dark:bg-slate-900/50 rounded-xl p-3">
                {messages.length === 0 ? (
                  <p className="text-slate-400 text-center py-3">Belum ada riwayat percakapan.</p>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-lg p-2.5 ${
                        m.senderType === 'sekretariat'
                          ? 'bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 ml-6'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 mr-6'
                      }`}
                    >
                      <div className="flex justify-between gap-2 text-[11px] font-bold">
                        <span>{m.senderName}</span>
                        <span className="text-slate-400 font-normal">{formatTanggalIndonesia(m.createdAt, true)}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-line">{m.message}</p>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={handleSendMessage} className="flex gap-2">
                <input
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Tulis balasan untuk narahubung mitra (juga dikirim via email)..."
                  className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <button type="submit" disabled={sendingMsg} className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold disabled:opacity-50 inline-flex items-center gap-1.5">
                  <Send className="w-3.5 h-3.5" /> Kirim
                </button>
              </form>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ==================== 5. FAQ PUBLIK PANEL ====================
export function FaqPanel({
  faqs: externalFaqs,
  onReload,
}: {
  faqs?: any[];
  onReload?: () => void;
}) {
  const { notify } = useAuth();
  const [faqs, setFaqs] = useState<any[]>(externalFaqs || []);
  const [loading, setLoading] = useState(!externalFaqs);
  const [editingFaq, setEditingFaq] = useState<any | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newFaq, setNewFaq] = useState({ question: '', answer: '', category: 'Umum', status: 'disetujui' });
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; question: string } | null>(null);

  useEffect(() => {
    if (externalFaqs) {
      setFaqs(externalFaqs);
      setLoading(false);
    }
  }, [externalFaqs]);

  const fetchFaqs = async () => {
    setLoading(true);
    try {
      const res = await apiGet<{ faqs: any[] }>('/api/v47/faq');
      setFaqs(res.faqs || []);
      onReload?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat FAQ.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!externalFaqs) fetchFaqs();
  }, []);

  const handleCreateFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/v47/faq', newFaq);
      notify('Entri FAQ berhasil ditambahkan (disaring dari PII otomatis).', 'success');
      setCreateOpen(false);
      setNewFaq({ question: '', answer: '', category: 'Umum', status: 'disetujui' });
      await fetchFaqs();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat FAQ.', 'error');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFaq) return;
    try {
      await apiPatch(`/api/v47/faq/${editingFaq.id}`, editingFaq);
      notify('FAQ diperbarui.', 'success');
      setEditingFaq(null);
      await fetchFaqs();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui FAQ.', 'error');
    }
  };

  const quickStatus = async (id: string, status: 'disetujui' | 'ditolak') => {
    try {
      await apiPatch(`/api/v47/faq/${id}`, { status });
      notify(`Status FAQ diubah ke ${status}.`, 'success');
      await fetchFaqs();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah status FAQ.', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiDelete(`/api/v47/faq/${deleteTarget.id}`);
      notify('Entri FAQ dihapus.', 'success');
      setDeleteTarget(null);
      await fetchFaqs();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus FAQ.', 'error');
    }
  };

  return (
    <GlassCard className="p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-[#0284C7]" /> Kelola FAQ Publik &amp; Kandidat dari Tiket ({faqs.length})
          </h2>
          <p className="text-slate-500">Seluruh konten disaring otomatis dari PII sebelum tampil di /bantuan.</p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
        >
          <Plus className="w-3.5 h-3.5" /> Tambah FAQ Baru
        </button>
      </div>

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : faqs.length === 0 ? (
        <EmptyState title="Belum ada FAQ" description="Tambahkan FAQ baru atau promosikan dari tiket kendala selesai." />
      ) : (
        <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
          {faqs.map((fq) => (
            <div key={fq.id} className="py-3 space-y-1.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="font-bold text-slate-900 dark:text-white">{fq.question}</p>
                <Badge tone={fq.status === 'disetujui' ? 'emerald' : fq.status === 'ditolak' ? 'rose' : 'amber'}>{fq.status}</Badge>
              </div>
              <p className="text-slate-600 dark:text-slate-300">{fq.answer}</p>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] text-slate-400 mr-auto">Kategori: {fq.category}</span>
                {fq.status !== 'disetujui' && (
                  <button type="button" onClick={() => quickStatus(fq.id, 'disetujui')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold">
                    <CheckCircle2 className="w-3 h-3" /> Setujui
                  </button>
                )}
                {fq.status !== 'ditolak' && (
                  <button type="button" onClick={() => quickStatus(fq.id, 'ditolak')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 text-amber-700 font-semibold">
                    <XCircle className="w-3 h-3" /> Tolak
                  </button>
                )}
                <button type="button" onClick={() => setEditingFaq({ ...fq })} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold">
                  <Edit3 className="w-3 h-3" /> Ubah
                </button>
                <button type="button" onClick={() => setDeleteTarget({ id: fq.id, question: fq.question })} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold">
                  <Trash2 className="w-3 h-3" /> Hapus
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Tambah FAQ Publik Baru" maxWidth="max-w-lg">
        <form onSubmit={handleCreateFaq} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Pertanyaan *</label>
            <input required value={newFaq.question} onChange={(e) => setNewFaq({ ...newFaq, question: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Jawaban Lengkap *</label>
            <textarea required rows={4} value={newFaq.answer} onChange={(e) => setNewFaq({ ...newFaq, answer: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-semibold mb-1">Kategori</label>
              <input value={newFaq.category} onChange={(e) => setNewFaq({ ...newFaq, category: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Status Awal</label>
              <select value={newFaq.status} onChange={(e) => setNewFaq({ ...newFaq, status: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                <option value="disetujui">Disetujui &amp; Tayang</option>
                <option value="menunggu_persetujuan">Menunggu Persetujuan</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="px-3 py-2 rounded-xl border border-slate-300 font-semibold">Batal</button>
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Simpan FAQ</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editingFaq)} onClose={() => setEditingFaq(null)} title="Ubah Entri FAQ" maxWidth="max-w-lg">
        {editingFaq && (
          <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">Pertanyaan</label>
              <input required value={editingFaq.question} onChange={(e) => setEditingFaq({ ...editingFaq, question: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Jawaban</label>
              <textarea required rows={4} value={editingFaq.answer} onChange={(e) => setEditingFaq({ ...editingFaq, answer: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold mb-1">Kategori</label>
                <input value={editingFaq.category} onChange={(e) => setEditingFaq({ ...editingFaq, category: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Status</label>
                <select value={editingFaq.status} onChange={(e) => setEditingFaq({ ...editingFaq, status: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                  <option value="disetujui">Disetujui</option>
                  <option value="menunggu_persetujuan">Menunggu Persetujuan</option>
                  <option value="ditolak">Ditolak</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingFaq(null)} className="px-3 py-2 rounded-xl border border-slate-300 font-semibold">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Simpan</button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Entri FAQ?"
        message={deleteTarget ? `FAQ "${deleteTarget.question}" akan dihapus permanen.` : ''}
        danger
        confirmLabel="Ya, Hapus"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </GlassCard>
  );
}

// ==================== 6. ROLE-SCOPED CONTENT STUDIO (/studio-konten) ====================
export function ContentStudioPage({ initialTab }: { initialTab?: string } = {}) {
  const { user, navigate } = useAuth();
  const isKorwilOrAbove = ['koordinator_wilayah', ...NATIONAL_EDIT_ROLES].includes(user?.role || '');
  const isNational = NATIONAL_EDIT_ROLES.includes(user?.role || '');
  const [activeTab, setActiveTab] = useState<'editorial' | 'promosi' | 'galeri' | 'formulir'>(
    initialTab === 'promosi'
      ? 'promosi'
      : initialTab === 'galeri'
      ? 'galeri'
      : initialTab === 'formulir'
      ? 'formulir'
      : 'editorial'
  );

  const tabs = [
    { id: 'editorial', label: 'Berita, Artikel & Opini (Terpisah)' },
    { id: 'promosi', label: 'Pusat Publikasi & Promosi' },
    ...(isKorwilOrAbove
      ? [
          { id: 'galeri', label: 'Galeri Nusantara' },
          { id: 'formulir', label: 'Formulir Dinamis' },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Studio Konten &amp; Publikasi DPBI
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Ruang redaksi terpisah untuk Berita Faktual (5W+1H), Artikel Mendalam, dan Opini Publik, Pusat Publikasi &amp; Promosi Terpadu, Pustaka Media, Kalender Editorial, Galeri Nusantara, serta Form Builder Digital.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/kalendar-editorial')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
          >
            <Clock className="w-3.5 h-3.5 text-[#0284C7]" /> Kalender Editorial
          </button>
          <button
            type="button"
            onClick={() => navigate('/pustaka-media')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
          >
            <ImageIcon className="w-3.5 h-3.5 text-[#0284C7]" /> Pustaka Media
          </button>
          {isKorwilOrAbove && (
            <>
              <button
                type="button"
                onClick={() => navigate('/analitik-konten')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#0284C7]" /> Analitik Konten
              </button>
              <button
                type="button"
                onClick={() => navigate('/formulir-builder')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
              >
                <FileText className="w-3.5 h-3.5 text-[#0284C7]" /> Form Builder 18 Field
              </button>
              <button
                type="button"
                onClick={() => navigate('/galeri-admin')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
              >
                <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> Galeri &amp; Watermark
              </button>
            </>
          )}
          {isNational && (
            <>
              <button
                type="button"
                onClick={() => navigate('/mitra-kelola')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
              >
                <Handshake className="w-3.5 h-3.5 text-[#0284C7]" /> Kelola Mitra
              </button>
              <button
                type="button"
                onClick={() => navigate('/pengaturan/cms')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
              >
                <Globe className="w-3.5 h-3.5 text-[#0284C7]" /> CMS Penuh
              </button>
            </>
          )}
        </div>
      </div>

      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as 'editorial' | 'promosi' | 'galeri' | 'formulir')}
      />

      {activeTab === 'editorial' && <EditorialStudioPanel />}
      {activeTab === 'promosi' && <PublicationPromoHubPanel />}
      {activeTab === 'galeri' && isKorwilOrAbove && <GaleriPanel />}
      {activeTab === 'formulir' && isKorwilOrAbove && <FormulirPanel />}
    </div>
  );
}
