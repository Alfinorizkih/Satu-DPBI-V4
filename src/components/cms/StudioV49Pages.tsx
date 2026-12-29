import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  BookOpen,
  Calendar as CalendarIcon,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderOpen,
  Globe,
  Handshake,
  History,
  Image as ImageIcon,
  Layers,
  Link2,
  Lock,
  Mail,
  MessageSquare,
  Newspaper,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Table,
  Tag,
  Trash2,
  Upload,
  Users,
  Video,
  XCircle,
} from 'lucide-react';
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPostFormData, apiPut, apiUrl } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { INDONESIA_PROVINCES } from '../../lib/provinces';
import { ROLE_LABELS, formatTanggalIndonesia } from '../../lib/rbac';
import {
  ARTICLE_CATEGORIES,
  ARTICLE_KIND_LABELS,
  EDITORIAL_STATUS_LABELS,
  FORM_FIELD_CATALOG,
  FORM_VISIBILITY_LABELS,
  NEWS_CATEGORIES,
  OPINI_CATEGORIES,
  analyzeEditorialDraftFactualHints,
  calculateReadingMinutes,
  computeSimpleTextDiff,
  formatEditorialWib,
  isFieldVisibleByBranching,
  splitFormIntoSections,
  validateDynamicFormFull,
  type ArticleKind,
  type EditorialContentType,
  type EditorialStatus,
  type ExtendedFormField,
  type FormFieldType,
} from '../../lib/editorial';
import { Badge, EmptyState, GlassCard, LoadingSkeleton, Modal, SearchBar } from '../ui';

const NATIONAL_EDIT_ROLES = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'];

function statusBadgeTone(status: string): 'neutral' | 'sky' | 'amber' | 'emerald' | 'rose' {
  if (['diterbitkan', 'disetujui', 'aktif', 'terverifikasi', 'selesai'].includes(status)) return 'emerald';
  if (['revisi', 'perlu_lengkapi', 'perlu_perbaikan', 'ditolak', 'berakhir', 'dihapus', 'dicabut'].includes(status)) return 'rose';
  if (['terjadwal', 'dikoreksi', 'dalam_evaluasi', 'verifikasi', 'ditinjau', 'sedang_ditinjau'].includes(status)) return 'sky';
  if (['draft', 'draf', 'diarsipkan', 'ditutup', 'disembunyikan'].includes(status)) return 'neutral';
  return 'amber';
}

// ==================== 1. EDITORIAL STUDIO PANEL (BERITA vs ARTIKEL vs OPINI TERPISAH) ====================
export function EditorialStudioPanel({
  forcedContentType,
}: {
  forcedContentType?: EditorialContentType;
}) {
  const { user, navigate, notify } = useAuth();
  const isNational = NATIONAL_EDIT_ROLES.includes(user?.role || '');
  const canModerate = isNational || user?.role === 'koordinator_wilayah';
  const [subTab, setSubTab] = useState<'berita' | 'artikel' | 'opini' | 'kategori' | 'komentar'>(
    forcedContentType || 'berita'
  );
  const [items, setItems] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [tags, setTags] = useState<any[]>([]);
  const [comments, setComments] = useState<any[]>([]);
  const [commentSearch, setCommentSearch] = useState('');
  const [reportedOnly, setReportedOnly] = useState(false);
  const [commentHistoryModal, setCommentHistoryModal] = useState<{ comment: any; history: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Full-page Inline Editor State
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [advancedMetaOpen, setAdvancedMetaOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [photoTool, setPhotoTool] = useState<{ url: string; caption: string; align: 'left' | 'center' | 'right'; width: '25' | '50' | '75' | '100' }>({
    url: '',
    caption: '',
    align: 'center',
    width: '75',
  });
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [videoTool, setVideoTool] = useState<{ url: string; title: string }>({ url: '', title: '' });
  const [form, setForm] = useState<any>({
    contentType: 'berita' as EditorialContentType,
    slug: '',
    title: '',
    subtitle: '',
    category: NEWS_CATEGORIES[0],
    excerpt: '',
    bodyMarkdown: '',
    thumbnailUrl: '',
    photoCaption: '',
    photoSource: '',
    eventLocation: '',
    eventDate: '',
    reporterName: user?.fullName || '',
    provinceCode: user?.provinceCode || '',
    interviewees: '',
    quoteSpeaker: '',
    quoteSpeakerRole: '',
    quoteText: '',
    sourceReferences: '',
    supportingDocRefs: '',
    editorReviewerName: '',
    factCheckNotes: '',
    whoText: '',
    whatText: '',
    whenText: '',
    whereText: '',
    whyText: '',
    howText: '',
    articleKind: 'opini' as ArticleKind,
    bibliography: '',
    authorBio: '',
    tags: '',
    seoTitle: '',
    seoDescription: '',
    focusKeyword: '',
    scheduledPublishAt: '',
    status: isNational ? 'diterbitkan' : 'diajukan',
    isFeatured: false,
    commentsEnabled: true,
    ratingsEnabled: true,
    changeNote: '',
  });

  // Decision / Correction / Revision Modals
  const [decisionTarget, setDecisionTarget] = useState<{ item: any; decision: 'approve' | 'revisi' | 'reject' | 'archive' } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [correctTarget, setCorrectTarget] = useState<any | null>(null);
  const [correctionNote, setCorrectionNote] = useState('');
  const [correctionBody, setCorrectionBody] = useState('');
  const [revisionModal, setRevisionModal] = useState<{ item: any; revisions: any[]; selectedIdx: number } | null>(null);

  // Category & Tag quick create
  const [newCat, setNewCat] = useState({ contentType: 'berita' as EditorialContentType, name: '', description: '' });
  const [newTag, setNewTag] = useState({ contentType: 'berita' as EditorialContentType, name: '' });

  const loadAll = async () => {
    setLoading(true);
    try {
      const [edRes, catRes, tagRes] = await Promise.all([
        apiGet<{ items: any[] }>('/api/v49/editorial'),
        apiGet<{ categories: any[] }>('/api/v49/editorial/categories'),
        apiGet<{ tags: any[] }>('/api/v49/editorial/tags'),
      ]);
      setItems(edRes.items || []);
      setCategories(catRes.categories || []);
      setTags(tagRes.tags || []);
      if (canModerate) {
        const cmtRes = await apiGet<{ comments: any[] }>('/api/v49/editorial/comments').catch(() => ({ comments: [] }));
        setComments(cmtRes.comments || []);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat data editorial.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const openCreateModal = (type: EditorialContentType) => {
    const defaultCat =
      categories.find((c) => c.contentType === type && c.status === 'aktif')?.name ||
      (type === 'artikel' ? ARTICLE_CATEGORIES[0] : type === 'opini' ? OPINI_CATEGORIES[0] : NEWS_CATEGORIES[0]);
    setEditingId(null);
    setForm({
      contentType: type,
      slug: '',
      title: '',
      subtitle: '',
      category: defaultCat,
      excerpt: '',
      bodyMarkdown: '',
      thumbnailUrl: '',
      photoCaption: '',
      photoSource: '',
      eventLocation: '',
      eventDate: '',
      reporterName: user?.fullName || '',
      provinceCode: user?.provinceCode || '',
      interviewees: '',
      quoteSpeaker: '',
      quoteSpeakerRole: '',
      quoteText: '',
      sourceReferences: '',
      supportingDocRefs: '',
      editorReviewerName: '',
      factCheckNotes: '',
      whoText: '',
      whatText: '',
      whenText: '',
      whereText: '',
      whyText: '',
      howText: '',
      articleKind: 'opini',
      bibliography: '',
      authorBio: '',
      tags: '',
      seoTitle: '',
      seoDescription: '',
      focusKeyword: '',
      scheduledPublishAt: '',
      status: isNational ? 'diterbitkan' : 'diajukan',
      isFeatured: false,
      commentsEnabled: true,
      ratingsEnabled: true,
      changeNote: '',
    });
    setEditorOpen(true);
  };

  const openEditModal = async (row: any) => {
    try {
      const detail = await apiGet<{ item: any }>(`/api/v49/editorial/${encodeURIComponent(row.id)}`);
      const d = detail.item;
      const q0 = Array.isArray(d.interviewQuotes) && d.interviewQuotes[0] ? d.interviewQuotes[0] : null;
      setEditingId(d.id);
      setForm({
        contentType: d.contentType || 'berita',
        slug: d.slug || '',
        title: d.title || '',
        subtitle: d.subtitle || '',
        category: d.category || '',
        excerpt: d.excerpt || '',
        bodyMarkdown: d.bodyMarkdown || d.body_markdown || '',
        thumbnailUrl: d.thumbnailUrl || '',
        photoCaption: d.photoCaption || '',
        photoSource: d.photoSource || '',
        eventLocation: d.eventLocation || '',
        eventDate: d.eventDate || '',
        reporterName: d.reporterName || '',
        provinceCode: d.provinceCode || '',
        interviewees: Array.isArray(d.interviewees) ? d.interviewees.join(', ') : '',
        quoteSpeaker: q0?.speaker || '',
        quoteSpeakerRole: q0?.role || '',
        quoteText: q0?.quote || '',
        sourceReferences: d.sourceReferences || '',
        supportingDocRefs: Array.isArray(d.supportingDocRefs) ? d.supportingDocRefs.join(', ') : '',
        editorReviewerName: d.editorReviewerName || '',
        factCheckNotes: d.factCheckNotes || '',
        whoText: d.whoText || '',
        whatText: d.whatText || '',
        whenText: d.whenText || '',
        whereText: d.whereText || '',
        whyText: d.whyText || '',
        howText: d.howText || '',
        articleKind: d.articleKind || 'opini',
        bibliography: d.bibliography || '',
        authorBio: d.authorBio || '',
        tags: Array.isArray(d.tags) ? d.tags.join(', ') : '',
        seoTitle: d.seoTitle || '',
        seoDescription: d.seoDescription || '',
        focusKeyword: d.focusKeyword || '',
        scheduledPublishAt: d.scheduledPublishAt || '',
        status: d.status || 'draft',
        isFeatured: Boolean(d.isFeatured),
        commentsEnabled: d.commentsEnabled !== false,
        ratingsEnabled: d.ratingsEnabled !== false,
        changeNote: '',
      });
      setEditorOpen(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuka draf konten.', 'error');
    }
  };

  const handleUploadThumbnail = async (file: File) => {
    setUploadingMedia(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiPostFormData<{ ok: boolean; viewUrl: string }>('/api/v49/media-library/upload', fd);
      setForm((prev: any) => ({ ...prev, thumbnailUrl: res.viewUrl }));
      notify('Foto utama berhasil diunggah ke Pustaka Media.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah gambar.', 'error');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        interviewQuotes: form.quoteText.trim()
          ? [{ speaker: form.quoteSpeaker.trim() || 'Narasumber', role: form.quoteSpeakerRole.trim(), quote: form.quoteText.trim() }]
          : [],
      };
      if (editingId) {
        await apiPatch(`/api/v49/editorial/${encodeURIComponent(editingId)}`, payload);
        notify('Konten berhasil diperbarui.', 'success');
      } else {
        await apiPost('/api/v49/editorial', payload);
        const typeLbl = form.contentType === 'artikel' ? 'Artikel' : form.contentType === 'opini' ? 'Opini' : 'Berita';
        notify(`${typeLbl} berhasil disimpan.`, 'success');
      }
      setEditorOpen(false);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan konten.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDecide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionTarget) return;
    try {
      await apiPost(`/api/v49/editorial/${encodeURIComponent(decisionTarget.item.id)}/decide`, {
        decision: decisionTarget.decision,
        note: decisionNote,
      });
      notify('Keputusan alur persetujuan tersimpan.', 'success');
      setDecisionTarget(null);
      setDecisionNote('');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses keputusan.', 'error');
    }
  };

  const handleCorrectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctTarget) return;
    try {
      await apiPost(`/api/v49/editorial/${encodeURIComponent(correctTarget.id)}/correct`, {
        correctionNote,
        bodyMarkdown: correctionBody,
      });
      notify('Ralat resmi (Dikoreksi) berhasil diterbitkan.', 'success');
      setCorrectTarget(null);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menerbitkan ralat.', 'error');
    }
  };

  const openRevisions = async (row: any) => {
    try {
      const res = await apiGet<{ item: any; revisions: any[] }>(`/api/v49/editorial/${encodeURIComponent(row.id)}`);
      setRevisionModal({ item: res.item, revisions: res.revisions || [], selectedIdx: 0 });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat riwayat revisi.', 'error');
    }
  };

  const handleRestoreRevision = async (postId: string, revId: string) => {
    try {
      await apiPost(`/api/v49/editorial/${encodeURIComponent(postId)}/revisions/${encodeURIComponent(revId)}/restore`, {});
      notify('Versi konten berhasil dipulihkan menjadi draf aktif.', 'success');
      setRevisionModal(null);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memulihkan versi.', 'error');
    }
  };

  const handleModerateComment = async (commentId: string, status: string) => {
    try {
      await apiPatch(`/api/v49/editorial/comments/${encodeURIComponent(commentId)}`, { status });
      notify(`Status komentar diperbarui menjadi ${status}.`, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memoderasi komentar.', 'error');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/v49/editorial/categories', newCat);
      setNewCat({ ...newCat, name: '', description: '' });
      notify('Kategori baru berhasil ditambahkan.', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambah kategori.', 'error');
    }
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/v49/editorial/tags', newTag);
      setNewTag({ ...newTag, name: '' });
      notify('Tag baru berhasil ditambahkan.', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambah tag.', 'error');
    }
  };

  const openCommentHistory = async (commentRow: any) => {
    try {
      const res = await apiGet<{ comment: any; history: any[] }>(
        `/api/v49/editorial/comments/${encodeURIComponent(commentRow.id)}/history`
      );
      setCommentHistoryModal({ comment: res.comment || commentRow, history: res.history || [] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat riwayat audit komentar.', 'error');
    }
  };

  const filteredComments = useMemo(() => {
    const q = commentSearch.trim().toLowerCase();
    return comments.filter((c) => {
      if (reportedOnly && !(Number(c.reportCount || 0) > 0)) return false;
      if (!q) return true;
      return (
        String(c.body || '').toLowerCase().includes(q) ||
        String(c.authorName || '').toLowerCase().includes(q) ||
        String(c.postTitle || '').toLowerCase().includes(q)
      );
    });
  }, [comments, commentSearch, reportedOnly]);

  const filteredList = useMemo(() => {
    const activeType = subTab === 'artikel' ? 'artikel' : subTab === 'opini' ? 'opini' : 'berita';
    return items.filter((item) => {
      if (item.contentType !== activeType) return false;
      if (statusFilter && item.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          String(item.title || '').toLowerCase().includes(q) ||
          String(item.authorName || '').toLowerCase().includes(q) ||
          String(item.category || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, subTab, statusFilter, search]);

  const draftHints = useMemo(
    () => analyzeEditorialDraftFactualHints(form.title || '', form.bodyMarkdown || ''),
    [form.title, form.bodyMarkdown]
  );

  const liveReadMin = draftHints.readingMinutes;

  const activeCategoryChoices = useMemo(() => {
    const list = categories.filter((c) => c.contentType === form.contentType && c.status === 'aktif').map((c) => c.name);
    if (list.length > 0) return list;
    return form.contentType === 'artikel'
      ? [...ARTICLE_CATEGORIES]
      : form.contentType === 'opini'
      ? [...OPINI_CATEGORIES]
      : [...NEWS_CATEGORIES];
  }, [categories, form.contentType]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'berita', label: `Berita Faktual (${items.filter((i) => i.contentType === 'berita').length})` },
            { id: 'artikel', label: `Artikel Mendalam (${items.filter((i) => i.contentType === 'artikel').length})` },
            { id: 'opini', label: `Opini Publik (${items.filter((i) => i.contentType === 'opini').length})` },
            { id: 'kategori', label: `Kategori & Tag (${categories.length})` },
            ...(canModerate ? [{ id: 'komentar', label: `Moderasi Komentar (${comments.length})` }] : []),
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setEditorOpen(false);
                setSubTab(t.id as any);
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-[#0B1F3A] text-white dark:bg-[#0284C7]'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {!editorOpen && (subTab === 'berita' || subTab === 'artikel' || subTab === 'opini') && (
          <button
            type="button"
            onClick={() => openCreateModal(subTab)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold hover:bg-[#0369A1] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {subTab === 'artikel' ? 'Tulis Artikel Baru' : subTab === 'opini' ? 'Tulis Opini Baru' : 'Tulis Berita Baru'}
          </button>
        )}
      </div>

      {!editorOpen && (subTab === 'berita' || subTab === 'artikel' || subTab === 'opini') && (
        <GlassCard className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex-1 min-w-[200px]">
              <SearchBar value={search} onChange={setSearch} placeholder={`Cari judul, penulis, atau kategori ${subTab}...`} />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            >
              <option value="">Semua Status</option>
              {Object.entries(EDITORIAL_STATUS_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </select>
          </div>

          {loading ? (
            <LoadingSkeleton rows={4} />
          ) : filteredList.length === 0 ? (
            <EmptyState
              title={`Belum ada ${subTab === 'artikel' ? 'artikel' : subTab === 'opini' ? 'opini' : 'berita'}`}
              description={`Klik tombol tambah di atas untuk menyusun ${subTab} baru sesuai pedoman editorial SATU DPBI.`}
            />
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
              {filteredList.map((row) => {
                const publicPath = `${row.contentType === 'artikel' ? '/artikel' : row.contentType === 'opini' ? '/opini' : '/berita'}/${row.slug}`;
                return (
                  <div key={row.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={statusBadgeTone(row.status)}>
                          {EDITORIAL_STATUS_LABELS[row.status as EditorialStatus] || row.status}
                        </Badge>
                        <Badge tone="neutral">{row.category || 'Umum'}</Badge>
                        {row.readingMinutes ? (
                          <Badge tone="sky">
                            {row.contentType === 'berita'
                              ? `Berita · ${row.readingMinutes} mnt baca`
                              : `${ARTICLE_KIND_LABELS[row.articleKind as ArticleKind] || row.articleKind || 'Tulisan'} · ${row.readingMinutes} mnt baca`}
                          </Badge>
                        ) : null}
                        {row.isFeatured && <Badge tone="amber">Unggulan</Badge>}
                      </div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{row.title}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {row.authorName} · {row.provinceName || 'Nasional'} · {row.viewsCount} tayang · {row.commentsCount} komentar
                        {row.ratingSummary?.count > 0 ? ` · ★ ${row.ratingSummary.average} (${row.ratingSummary.count})` : ''}
                      </p>
                      {row.revisionNote && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-400">Catatan Revisi: {row.revisionNote}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0 text-xs">
                      <button
                        type="button"
                        onClick={() => openEditModal(row)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Ubah
                      </button>
                      <button
                        type="button"
                        onClick={() => openRevisions(row)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                      >
                        <History className="w-3.5 h-3.5" /> Revisi
                      </button>
                      {row.canCurrentUserDecide && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionTarget({ item: row, decision: 'approve' });
                              setDecisionNote('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Setujui
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionTarget({ item: row, decision: 'revisi' });
                              setDecisionNote('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 text-amber-700 font-semibold"
                          >
                            Minta Revisi
                          </button>
                        </>
                      )}
                      {isNational && ['diterbitkan', 'dikoreksi'].includes(row.status) && (
                        <button
                          type="button"
                          onClick={async () => {
                            const detail = await apiGet<{ item: any }>(`/api/v49/editorial/${encodeURIComponent(row.id)}`);
                            setCorrectTarget(detail.item);
                            setCorrectionNote('');
                            setCorrectionBody(detail.item.bodyMarkdown || '');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-300 text-sky-700 dark:text-sky-300 font-semibold"
                        >
                          Ralat Resmi
                        </button>
                      )}
                      {['diterbitkan', 'dikoreksi'].includes(row.status) && (
                        <button
                          type="button"
                          onClick={() => navigate(publicPath)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-[#0284C7]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Lihat Publik
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>
      )}

      {!editorOpen && subTab === 'kategori' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <GlassCard className="p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#0284C7]" /> Kategori Terpisah Berita, Artikel &amp; Opini
            </h3>
            {isNational && (
              <form onSubmit={handleCreateCategory} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <select
                  value={newCat.contentType}
                  onChange={(e) => setNewCat({ ...newCat, contentType: e.target.value as EditorialContentType })}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="berita">Kategori Berita</option>
                  <option value="artikel">Kategori Artikel</option>
                  <option value="opini">Kategori Opini</option>
                </select>
                <input
                  required
                  placeholder="Nama kategori baru"
                  value={newCat.name}
                  onChange={(e) => setNewCat({ ...newCat, name: e.target.value })}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <button type="submit" className="rounded-xl bg-[#0284C7] text-white font-semibold px-3 py-2">
                  + Tambah Kategori
                </button>
              </form>
            )}
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs max-h-96 overflow-y-auto">
              {categories.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <Badge tone={c.contentType === 'artikel' ? 'sky' : c.contentType === 'opini' ? 'emerald' : 'amber'}>{c.contentType}</Badge>
                      <span className="font-bold text-slate-900 dark:text-white">{c.name}</span>
                      <span className="text-slate-400 font-mono">/{c.slug}</span>
                    </div>
                    <p className="text-[11px] text-slate-500">{c.postCount} konten</p>
                  </div>
                  {isNational && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiPatch(`/api/v49/editorial/categories/${encodeURIComponent(c.id)}`, {
                          status: c.status === 'aktif' ? 'diarsipkan' : 'aktif',
                        });
                        await loadAll();
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      {c.status === 'aktif' ? 'Arsipkan' : 'Aktifkan'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </GlassCard>

          <GlassCard className="p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Tag className="w-4 h-4 text-[#0284C7]" /> Tag Editorial Berita, Artikel &amp; Opini
            </h3>
            {canModerate && (
              <form onSubmit={handleCreateTag} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <select
                  value={newTag.contentType}
                  onChange={(e) => setNewTag({ ...newTag, contentType: e.target.value as EditorialContentType })}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="berita">Tag Berita</option>
                  <option value="artikel">Tag Artikel</option>
                  <option value="opini">Tag Opini</option>
                </select>
                <input
                  required
                  placeholder="Nama tag..."
                  value={newTag.name}
                  onChange={(e) => setNewTag({ ...newTag, name: e.target.value })}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <button type="submit" className="rounded-xl bg-[#0284C7] text-white font-semibold px-3 py-2">
                  + Tambah Tag
                </button>
              </form>
            )}
            <div className="flex flex-wrap gap-2">
              {tags.map((tg) => (
                <span
                  key={tg.id}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs ${
                    tg.status === 'aktif'
                      ? 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                      : 'opacity-50 border-dashed border-slate-300'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase text-[#0284C7]">
                    {tg.contentType === 'artikel' ? 'ART' : tg.contentType === 'opini' ? 'OPN' : 'BRT'}
                  </span>
                  <span>#{tg.name}</span>
                </span>
              ))}
            </div>
          </GlassCard>
        </div>
      )}

      {!editorOpen && subTab === 'komentar' && canModerate && (
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#0284C7]" /> Antrean Moderasi &amp; Audit Komentar ({filteredComments.length})
            </h3>
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={reportedOnly}
                onChange={(e) => setReportedOnly(e.target.checked)}
              />
              <span>Hanya yang Dilaporkan Pembaca</span>
            </label>
          </div>
          <SearchBar value={commentSearch} onChange={setCommentSearch} placeholder="Cari isi komentar, nama penulis, atau judul tulisan..." />
          {filteredComments.length === 0 ? (
            <EmptyState title="Tidak ada komentar cocok" description="Belum ada komentar atau laporan komentar yang sesuai filter." />
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
              {filteredComments.map((c) => (
                <div key={c.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={statusBadgeTone(c.status)}>{c.status}</Badge>
                      <Badge tone="neutral">{c.postType || 'berita'}</Badge>
                      <span className="font-bold text-slate-900 dark:text-white">{c.authorName}</span>
                      <span className="text-slate-400">pada "{c.postTitle}"</span>
                      {c.reportCount > 0 && <Badge tone="rose">{c.reportCount} laporan</Badge>}
                      {c.editedAt && <Badge tone="sky">Disunting</Badge>}
                      {c.deletedBy && <span className="text-[11px] text-rose-600">Dihapus oleh {c.deletedBy}</span>}
                    </div>
                    <p className="text-slate-700 dark:text-slate-200">{c.body}</p>
                    <p className="text-[11px] text-slate-400">
                      Dikirim {formatEditorialWib(c.createdAt)}
                      {c.editedAt ? ` · Disunting ${formatEditorialWib(c.editedAt)}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openCommentHistory(c)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      <History className="w-3 h-3" /> Riwayat
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModerateComment(c.id, 'diterbitkan')}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                    >
                      Terbitkan
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModerateComment(c.id, 'disembunyikan')}
                      className="px-2.5 py-1 rounded-lg border border-amber-300 text-amber-700 font-semibold"
                    >
                      Sembunyikan
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModerateComment(c.id, 'dihapus')}
                      className="px-2.5 py-1 rounded-lg border border-rose-300 text-rose-600 font-semibold"
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {/* Full-Page Inline Editorial Composer / Editor */}
      {editorOpen && (
        <GlassCard className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="text-xs font-semibold text-[#0284C7] hover:underline mb-1 inline-block"
              >
                ← Kembali ke Daftar {form.contentType === 'artikel' ? 'Artikel' : form.contentType === 'opini' ? 'Opini' : 'Berita'}
              </button>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {editingId
                  ? `Ubah ${form.contentType === 'artikel' ? 'Artikel' : form.contentType === 'opini' ? 'Opini' : 'Berita'}`
                  : form.contentType === 'artikel'
                  ? 'Tulis Artikel Mendalam Baru'
                  : form.contentType === 'opini'
                  ? 'Tulis Opini Publik Baru'
                  : 'Tulis Berita Baru'}
              </h3>
            </div>
            <Badge tone="sky">Estimasi Baca: {liveReadMin} menit</Badge>
          </div>
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1">Judul *</label>
              <input
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Kategori *</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                {activeCategoryChoices.map((c: string) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1">Subjudul / Lead</label>
              <input
                value={form.subtitle}
                onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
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
                <option value="">Nasional / Lintas Provinsi</option>
                {INDONESIA_PROVINCES.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <label className="block font-semibold mb-1">URL Foto Utama / Unggah Media</label>
              <div className="flex gap-2">
                <input
                  value={form.thumbnailUrl}
                  onChange={(e) => setForm({ ...form, thumbnailUrl: e.target.value })}
                  placeholder="/assets/... atau unggah"
                  className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <label className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                  <span>{uploadingMedia ? '...' : 'Unggah'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadThumbnail(f);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold mb-1">Caption Foto</label>
                <input
                  value={form.photoCaption}
                  onChange={(e) => setForm({ ...form, photoCaption: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Kredit Fotografer</label>
                <input
                  value={form.photoSource}
                  onChange={(e) => setForm({ ...form, photoSource: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
          </div>

          {/* Asisten Editorial Otomatis (Opsional & Berbasis Fakta Naskah) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setAssistantOpen((prev) => !prev)}
                className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-[#0284C7]" />
                <span>Asisten Editorial (Analisis Draf Otomatis)</span>
                <span className="text-[11px] font-normal text-slate-500 ml-1">
                  {assistantOpen ? '· Tutup' : '· Buka Bantuan Penulisan (Opsional)'}
                </span>
              </button>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {draftHints.wordCount} kata · {draftHints.readingMinutes} mnt baca
              </span>
            </div>

            {assistantOpen && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3 text-[11px] text-slate-600 dark:text-slate-300">
                <p>
                  Ringkasan analisis otomatis di bawah ini diambil langsung dari teks yang Anda tulis tanpa mengarang
                  fakta, nama, tanggal, atau kutipan baru.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-white">Saran Slug &amp; Meta Deskripsi</p>
                    <p className="font-mono text-[#0284C7] truncate">{draftHints.suggestedSlug || '—'}</p>
                    <p className="line-clamp-2">{draftHints.suggestedExcerpt || 'Tulis isi artikel untuk saran teras.'}</p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-white">Deteksi Struktur &amp; Konsistensi</p>
                    <p>
                      Tanggal ditemukan: {draftHints.detectedDates.length > 0 ? draftHints.detectedDates.join(', ') : 'Tidak ada'}
                    </p>
                    <p>
                      Subjudul terdeteksi: {draftHints.detectedHeadings.length} · Kutipan: {draftHints.detectedQuotes.length}
                    </p>
                  </div>
                </div>
                {draftHints.consistencyNotes.length > 0 && (
                  <ul className="list-disc pl-4 space-y-0.5 text-amber-700 dark:text-amber-300">
                    {draftHints.consistencyNotes.map((note, idx) => (
                      <li key={idx}>{note}</li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev: any) => ({
                        ...prev,
                        slug: prev.slug || draftHints.suggestedSlug,
                        excerpt: prev.excerpt || draftHints.suggestedExcerpt,
                        seoTitle: prev.seoTitle || draftHints.suggestedSeoTitle,
                        seoDescription: prev.seoDescription || draftHints.suggestedSeoDescription,
                        tags: prev.tags || draftHints.suggestedTags.join(', '),
                      }))
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold cursor-pointer"
                  >
                    Terapkan Saran Slug, Ringkasan &amp; Tag
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Metadata Redaksi Lanjutan (Opsional & Dapat Dilipat) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3.5 space-y-2.5">
            <button
              type="button"
              onClick={() => setAdvancedMetaOpen((prev) => !prev)}
              className="w-full flex items-center justify-between gap-2 font-bold text-slate-900 dark:text-white cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                {form.contentType === 'berita' ? (
                  <Newspaper className="w-4 h-4 text-[#C9972C]" />
                ) : (
                  <BookOpen className="w-4 h-4 text-[#0284C7]" />
                )}
                <span>Metadata Redaksi Lanjutan (Opsional)</span>
              </span>
              <span className="text-[11px] font-normal text-slate-500">
                {advancedMetaOpen ? 'Tutup Rincian' : 'Tambahkan Narasumber / Kutipan / Referensi'}
              </span>
            </button>

            {advancedMetaOpen && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                {form.contentType === 'berita' ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <input placeholder="Lokasi Kejadian (Opsional)" value={form.eventLocation} onChange={(e) => setForm({ ...form, eventLocation: e.target.value })} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5" />
                      <input type="datetime-local" value={form.eventDate} onChange={(e) => setForm({ ...form, eventDate: e.target.value })} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5" />
                      <input placeholder="Reporter / Penulis (Opsional)" value={form.reporterName} onChange={(e) => setForm({ ...form, reporterName: e.target.value })} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input placeholder="Sumber Rujukan (Opsional)" value={form.sourceReferences} onChange={(e) => setForm({ ...form, sourceReferences: e.target.value })} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5" />
                      <input placeholder="Narasumber (pisahkan koma)" value={form.interviewees} onChange={(e) => setForm({ ...form, interviewees: e.target.value })} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5" />
                      <input placeholder="Nama & Jabatan Penutur Kutipan" value={form.quoteSpeaker} onChange={(e) => setForm({ ...form, quoteSpeaker: e.target.value })} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5" />
                      <input placeholder="Kutipan Langsung Narasumber" value={form.quoteText} onChange={(e) => setForm({ ...form, quoteText: e.target.value })} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5" />
                    </div>
                  </>
                ) : (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-semibold mb-1">Jenis Tulisan Artikel</label>
                        <select value={form.articleKind} onChange={(e) => setForm({ ...form, articleKind: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5">
                          {Object.entries(ARTICLE_KIND_LABELS).map(([k, lbl]) => (
                            <option key={k} value={k}>
                              {lbl}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Biografi Singkat Penulis</label>
                        <input value={form.authorBio} onChange={(e) => setForm({ ...form, authorBio: e.target.value })} placeholder="Duta Pelajar / Penulis..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5" />
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Daftar Pustaka / Referensi Pendukung (Opsional)</label>
                      <textarea rows={2} value={form.bibliography} onChange={(e) => setForm({ ...form, bibliography: e.target.value })} placeholder="Cantumkan buku, jurnal, atau dokumen rujukan..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5" />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="block font-semibold mb-1">Ringkasan / Teras Singkat</label>
            <textarea rows={2} value={form.excerpt} onChange={(e) => setForm({ ...form, excerpt: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="font-semibold">
                Isi Lengkap (Markdown) *{' '}
                <span className="text-[11px] font-normal text-slate-500 ml-1">
                  ({(form.bodyMarkdown || '').trim().split(/\s+/).filter(Boolean).length} kata · {liveReadMin} menit baca)
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-1 text-[11px]">
                {[
                  { lbl: 'H2', snippet: '\n## Subjudul Bagian\n' },
                  { lbl: 'Tebal', snippet: ' **teks tebal** ' },
                  { lbl: 'Miring', snippet: ' *teks miring* ' },
                  { lbl: 'Daftar', snippet: '\n- Poin 1\n- Poin 2\n' },
                  { lbl: 'Kutipan', snippet: '\n> Kutipan penting narasumber\n' },
                  { lbl: 'Tautan', snippet: ' [teks tautan](https://satu.dutapelajarberbudaya.web.id) ' },
                  { lbl: 'Tabel', snippet: '\n\n| Kolom 1 | Kolom 2 |\n| --- | --- |\n| Data 1 | Data 2 |\n\n' },
                ].map((btn) => (
                  <button
                    key={btn.lbl}
                    type="button"
                    onClick={() =>
                      setForm((prev: any) => ({
                        ...prev,
                        bodyMarkdown: `${prev.bodyMarkdown || ''}${btn.snippet}`,
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-semibold hover:border-[#0284C7]"
                  >
                    {btn.lbl === 'Tabel' && <Table className="w-3 h-3 text-[#0284C7]" />}
                    {btn.lbl}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setPhotoTool({ url: '', caption: '', align: 'center', width: '75' });
                    setPhotoModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-semibold hover:border-[#0284C7]"
                >
                  <ImageIcon className="w-3 h-3 text-[#0284C7]" />
                  <span>Sisipkan Foto (Opsi)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVideoTool({ url: '', title: '' });
                    setVideoModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-semibold hover:border-[#0284C7]"
                >
                  <Video className="w-3 h-3 text-[#0284C7]" />
                  <span>Sematkan Video</span>
                </button>
              </div>
            </div>
            <textarea required minLength={20} rows={8} value={form.bodyMarkdown} onChange={(e) => setForm({ ...form, bodyMarkdown: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input placeholder="Tag (pisahkan koma)" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
              <option value="draft">Simpan sebagai Draft</option>
              {!isNational && <option value="diajukan">Ajukan Persetujuan Redaksi</option>}
              {isNational && (
                <>
                  <option value="disetujui">Disetujui (Belum Tayang)</option>
                  <option value="terjadwal">Terjadwal Tayang</option>
                  <option value="diterbitkan">Terbitkan Sekarang</option>
                </>
              )}
            </select>
          </div>

          {/* SEO & URL Slug + Google Snippet Preview */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#0284C7]" /> Pengaturan SEO, Slug URL &amp; Pratinjau Google
              </span>
              <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                Deskripsi: {(form.seoDescription || '').length}/160
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Slug URL (otomatis jika dikosongkan)</label>
                <input
                  placeholder="contoh: deklarasi-literasi-budaya-2026"
                  value={form.slug}
                  onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/\s+/g, '-') })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Judul SEO (opsional)</label>
                <input
                  placeholder="Judul tampil di hasil pencarian Google..."
                  value={form.seoTitle}
                  onChange={(e) => setForm({ ...form, seoTitle: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Deskripsi SEO / Meta Description</label>
              <textarea
                rows={2}
                maxLength={220}
                placeholder="Ringkasan ringkas 120–160 karakter untuk mesin pencari & media sosial..."
                value={form.seoDescription}
                onChange={(e) => setForm({ ...form, seoDescription: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Pratinjau Hasil Pencarian</p>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-mono truncate">
                https://satu.dutapelajarberbudaya.web.id/{form.contentType === 'artikel' ? 'artikel' : form.contentType === 'opini' ? 'opini' : 'berita'}/
                {(form.slug || form.title || 'judul-konten')
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/^-|-$/g, '')}
              </p>
              <p className="text-sm font-semibold text-[#1a0dab] dark:text-sky-400 line-clamp-1">
                {form.seoTitle || form.title || 'Judul Konten Redaksi SATU DPBI'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                {form.seoDescription || form.excerpt || 'Ringkasan konten berita atau artikel resmi SATU DPBI akan muncul di sini.'}
              </p>
            </div>
          </div>

          {form.status === 'terjadwal' && (
            <div>
              <label className="block font-semibold mb-1">Jadwal Publikasi (WIB)</label>
              <input type="datetime-local" required value={form.scheduledPublishAt} onChange={(e) => setForm({ ...form, scheduledPublishAt: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 text-xs">
            {isNational && (
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={form.isFeatured} onChange={(e) => setForm({ ...form, isFeatured: e.target.checked })} />
                <span>Tandai sebagai Berita/Artikel Unggulan</span>
              </label>
            )}
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={form.commentsEnabled} onChange={(e) => setForm({ ...form, commentsEnabled: e.target.checked })} />
              <span>Aktifkan Komentar Pembaca</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={form.ratingsEnabled} onChange={(e) => setForm({ ...form, ratingsEnabled: e.target.checked })} />
              <span>Aktifkan Penilaian Bintang 1–5</span>
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button type="button" onClick={() => setEditorOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">
              Batal
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
              {saving ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Simpan Konten'}
            </button>
          </div>
        </form>
        </GlassCard>
      )}

      {/* Insert Photo with Align / Width / Caption Modal */}
      <Modal open={photoModalOpen} onClose={() => setPhotoModalOpen(false)} title="Sisipkan Foto ke Naskah (Ukuran & Posisi)" maxWidth="max-w-md">
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Unggah Foto Baru ke Pustaka Media</label>
            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-semibold cursor-pointer hover:border-[#0284C7]">
              <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>{uploadingMedia ? 'Mengunggah...' : 'Pilih Berkas Gambar'}</span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  setUploadingMedia(true);
                  try {
                    const fd = new FormData();
                    fd.append('file', f);
                    const res = await apiPostFormData<{ ok: boolean; viewUrl: string }>('/api/v49/media-library/upload', fd);
                    setPhotoTool((prev) => ({
                      ...prev,
                      url: res.viewUrl,
                      caption: prev.caption || f.name.replace(/\.[^.]+$/, ''),
                    }));
                    notify('Foto berhasil diunggah, lengkapi opsi tampilan lalu sisipkan.', 'success');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Gagal mengunggah foto.', 'error');
                  } finally {
                    setUploadingMedia(false);
                  }
                }}
              />
            </label>
          </div>
          <div>
            <label className="block font-semibold mb-1">Atau Masukkan URL Foto *</label>
            <input
              value={photoTool.url}
              onChange={(e) => setPhotoTool({ ...photoTool, url: e.target.value })}
              placeholder="/api/v49/media-library/file/... atau https://..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Keterangan / Caption Foto</label>
            <input
              value={photoTool.caption}
              onChange={(e) => setPhotoTool({ ...photoTool, caption: e.target.value })}
              placeholder="Dokumentasi kegiatan DPBI..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-semibold mb-1">Posisi</label>
              <select
                value={photoTool.align}
                onChange={(e) => setPhotoTool({ ...photoTool, align: e.target.value as any })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="left">Rata Kiri</option>
                <option value="center">Tengah</option>
                <option value="right">Rata Kanan</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Lebar Tampilan</label>
              <select
                value={photoTool.width}
                onChange={(e) => setPhotoTool({ ...photoTool, width: e.target.value as any })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="25">25% (Kecil)</option>
                <option value="50">50% (Sedang)</option>
                <option value="75">75% (Besar)</option>
                <option value="100">100% (Penuh)</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPhotoModalOpen(false)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">
              Batal
            </button>
            <button
              type="button"
              onClick={() => {
                if (!photoTool.url.trim()) {
                  notify('Unggah atau isi URL foto terlebih dahulu.', 'error');
                  return;
                }
                const cap = photoTool.caption.trim() || 'Dokumentasi';
                const md = `\n\n![${cap}|align=${photoTool.align};width=${photoTool.width}](${photoTool.url.trim()})\n\n`;
                setForm((prev: any) => ({ ...prev, bodyMarkdown: `${prev.bodyMarkdown || ''}${md}` }));
                setPhotoModalOpen(false);
                notify('Foto beserta ukuran & posisi disisipkan.', 'success');
              }}
              className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
            >
              Sisipkan ke Naskah
            </button>
          </div>
        </div>
      </Modal>

      {/* Embed Video Modal */}
      <Modal open={videoModalOpen} onClose={() => setVideoModalOpen(false)} title="Sematkan Video (MP4 / WebM / YouTube / Vimeo)" maxWidth="max-w-md">
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Unggah Berkas Video (MP4 / WebM)</label>
            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-semibold cursor-pointer hover:border-[#0284C7]">
              <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>{uploadingMedia ? 'Mengunggah...' : 'Pilih Berkas Video'}</span>
              <input
                type="file"
                accept="video/mp4,video/webm"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  setUploadingMedia(true);
                  try {
                    const fd = new FormData();
                    fd.append('file', f);
                    const res = await apiPostFormData<{ ok: boolean; viewUrl: string }>('/api/v49/media-library/upload', fd);
                    setVideoTool((prev) => ({
                      ...prev,
                      url: res.viewUrl,
                      title: prev.title || f.name.replace(/\.[^.]+$/, ''),
                    }));
                    notify('Video berhasil diunggah ke Pustaka Media.', 'success');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Gagal mengunggah video.', 'error');
                  } finally {
                    setUploadingMedia(false);
                  }
                }}
              />
            </label>
          </div>
          <div>
            <label className="block font-semibold mb-1">Atau Tautan Video (YouTube / Vimeo / MP4) *</label>
            <input
              value={videoTool.url}
              onChange={(e) => setVideoTool({ ...videoTool, url: e.target.value })}
              placeholder="https://www.youtube.com/watch?v=... atau https://vimeo.com/..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Judul / Keterangan Video</label>
            <input
              value={videoTool.title}
              onChange={(e) => setVideoTool({ ...videoTool, title: e.target.value })}
              placeholder="Cuplikan Kegiatan Duta Pelajar"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setVideoModalOpen(false)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">
              Batal
            </button>
            <button
              type="button"
              onClick={() => {
                if (!videoTool.url.trim()) {
                  notify('Unggah video atau masukkan tautan video terlebih dahulu.', 'error');
                  return;
                }
                const title = videoTool.title.trim() || 'Video Kegiatan';
                const md = `\n\n[video: ${title}](${videoTool.url.trim()})\n\n`;
                setForm((prev: any) => ({ ...prev, bodyMarkdown: `${prev.bodyMarkdown || ''}${md}` }));
                setVideoModalOpen(false);
                notify('Embed video disisipkan ke dalam naskah.', 'success');
              }}
              className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
            >
              Sisipkan Video
            </button>
          </div>
        </div>
      </Modal>

      {/* Comment History Modal */}
      <Modal open={Boolean(commentHistoryModal)} onClose={() => setCommentHistoryModal(null)} title="Riwayat Audit Komentar" maxWidth="max-w-xl">
        {commentHistoryModal && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3 border border-slate-200 dark:border-slate-800">
              <p className="font-bold text-slate-900 dark:text-white">{commentHistoryModal.comment?.author_name || 'Pengirim'}</p>
              <p className="text-slate-600 dark:text-slate-300 mt-1">{commentHistoryModal.comment?.body}</p>
            </div>
            {commentHistoryModal.history.length === 0 ? (
              <p className="text-slate-500 py-4 text-center">Belum ada riwayat perubahan atau moderasi tercatat.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
                {commentHistoryModal.history.map((h) => (
                  <div key={h.id} className="py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone="sky">{h.action}</Badge>
                      <span className="text-[11px] text-slate-400">{formatEditorialWib(h.createdAt)}</span>
                    </div>
                    <p className="font-semibold text-slate-800 dark:text-slate-200">
                      {h.actorName} {h.beforeStatus || h.afterStatus ? `(${h.beforeStatus || '—'} → ${h.afterStatus || '—'})` : ''}
                    </p>
                    {h.note && <p className="text-slate-500">{h.note}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Decision Modal */}
      <Modal open={Boolean(decisionTarget)} onClose={() => setDecisionTarget(null)} title="Keputusan Redaksi" maxWidth="max-w-md">
        {decisionTarget && (
          <form onSubmit={handleDecide} className="space-y-3 text-xs">
            <p className="font-semibold text-slate-900 dark:text-white">{decisionTarget.item.title}</p>
            <textarea
              rows={3}
              required={decisionTarget.decision !== 'approve'}
              minLength={decisionTarget.decision !== 'approve' ? 5 : 0}
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder="Catatan editor / alasan keputusan..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDecisionTarget(null)} className="px-3 py-2 rounded-xl border border-slate-300 font-semibold">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Kirim Keputusan</button>
            </div>
          </form>
        )}
      </Modal>

      {/* Official Correction Modal */}
      <Modal open={Boolean(correctTarget)} onClose={() => setCorrectTarget(null)} title="Terbitkan Ralat / Koreksi Resmi" maxWidth="max-w-2xl">
        {correctTarget && (
          <form onSubmit={handleCorrectSubmit} className="space-y-3 text-xs">
            <p className="font-bold text-slate-900 dark:text-white">{correctTarget.title}</p>
            <div>
              <label className="block font-semibold mb-1">Catatan Ralat Resmi (tampil di portal publik) *</label>
              <input required minLength={8} value={correctionNote} onChange={(e) => setCorrectionNote(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Isi Terkoreksi</label>
              <textarea rows={6} value={correctionBody} onChange={(e) => setCorrectionBody(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCorrectTarget(null)} className="px-3 py-2 rounded-xl border border-slate-300 font-semibold">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Terbitkan Ralat</button>
            </div>
          </form>
        )}
      </Modal>

      {/* Revision History & Diff Modal */}
      <Modal open={Boolean(revisionModal)} onClose={() => setRevisionModal(null)} title="Riwayat Revisi & Pembandingan Versi" maxWidth="max-w-3xl">
        {revisionModal && (
          <div className="space-y-4 text-xs">
            <p className="font-bold text-slate-900 dark:text-white">{revisionModal.item.title}</p>
            {revisionModal.revisions.length === 0 ? (
              <EmptyState title="Belum ada riwayat snapshot" description="Snapshot versi tercatat otomatis setiap kali konten dibuat atau diubah." />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                  {revisionModal.revisions.map((r, idx) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setRevisionModal({ ...revisionModal, selectedIdx: idx })}
                      className={`w-full text-left p-2.5 rounded-xl border ${
                        revisionModal.selectedIdx === idx
                          ? 'border-[#0284C7] bg-sky-50/70 dark:bg-sky-950/30'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <p className="font-bold">Versi #{r.version_number} · {r.status_at_snapshot}</p>
                      <p className="text-[11px] text-slate-500">{r.actor_name} · {formatTanggalIndonesia(r.created_at, true)}</p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{r.change_note}</p>
                    </button>
                  ))}
                </div>
                <div className="md:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
                  {(() => {
                    const selected = revisionModal.revisions[revisionModal.selectedIdx];
                    let snapBody = '';
                    try {
                      snapBody = JSON.parse(selected.snapshot_json || '{}').body_markdown || '';
                    } catch {
                      snapBody = '';
                    }
                    const diff = computeSimpleTextDiff(snapBody, revisionModal.item.bodyMarkdown || '');
                    return (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold">Diff Versi #{selected.version_number} → Versi Saat Ini</span>
                          <button
                            type="button"
                            onClick={() => handleRestoreRevision(revisionModal.item.id, selected.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold"
                          >
                            <RotateCcw className="w-3 h-3" /> Pulihkan Versi Ini
                          </button>
                        </div>
                        <div className="max-h-60 overflow-y-auto font-mono text-[11px] bg-slate-50 dark:bg-slate-950 p-2.5 rounded-lg space-y-0.5">
                          {diff.map((line, i) => (
                            <div
                              key={i}
                              className={
                                line.type === 'added'
                                  ? 'bg-emerald-100/80 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 px-1'
                                  : line.type === 'removed'
                                  ? 'bg-rose-100/80 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200 px-1'
                                  : 'text-slate-600 dark:text-slate-400 px-1'
                              }
                            >
                              {line.type === 'added' ? '+ ' : line.type === 'removed' ? '- ' : '  '}
                              {line.text}
                            </div>
                          ))}
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

// ==================== 2. KALENDER EDITORIAL (/kalendar-editorial) ====================
export function EditorialCalendarPage() {
  const { navigate } = useAuth();
  const [data, setData] = useState<{ editorialItems: any[]; announcements: any[]; organizationEvents: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState<'all' | 'berita' | 'artikel' | 'agenda'>('all');

  useEffect(() => {
    apiGet<{ editorialItems: any[]; announcements: any[]; organizationEvents: any[] }>('/api/v49/editorial/calendar')
      .then(setData)
      .catch(() => setData({ editorialItems: [], announcements: [], organizationEvents: [] }))
      .finally(() => setLoading(false));
  }, []);

  const combined = useMemo(() => {
    if (!data) return [];
    const list: any[] = [];
    if (typeFilter === 'all' || typeFilter === 'berita' || typeFilter === 'artikel') {
      for (const e of data.editorialItems) {
        if (typeFilter !== 'all' && e.contentType !== typeFilter) continue;
        list.push({
          id: `ed-${e.id}`,
          kind: e.contentType === 'artikel' ? 'Artikel' : 'Berita',
          title: e.title,
          status: e.status,
          date: e.date,
          meta: `${e.category} · ${e.authorName} · ${e.provinceName}`,
        });
      }
    }
    if (typeFilter === 'all' || typeFilter === 'agenda') {
      for (const a of data.announcements) {
        list.push({
          id: `ann-${a.id}`,
          kind: 'Pengumuman',
          title: a.title,
          status: a.status,
          date: a.scheduled_at || a.published_at,
          meta: `Prioritas ${a.priority}`,
        });
      }
      for (const ev of data.organizationEvents) {
        list.push({
          id: `ev-${ev.id}`,
          kind: 'Agenda DPBI',
          title: ev.title,
          status: 'terjadwal',
          date: ev.start_at,
          meta: `${ev.category || 'Agenda'} · ${ev.location || 'Nasional'}`,
        });
      }
    }
    return list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }, [data, typeFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Kalender Editorial &amp; Publikasi</h1>
          <p className="text-xs text-slate-500">Pemantauan jadwal tayang Berita, Artikel, Pengumuman, dan Agenda Kegiatan Nasional.</p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/studio-konten')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold"
        >
          <Newspaper className="w-3.5 h-3.5" /> Buka Studio Konten
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {[
          { id: 'all', label: 'Semua Jadwal' },
          { id: 'berita', label: 'Berita' },
          { id: 'artikel', label: 'Artikel' },
          { id: 'agenda', label: 'Pengumuman & Agenda' },
        ].map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setTypeFilter(f.id as any)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              typeFilter === f.id ? 'bg-[#0B1F3A] text-white dark:bg-[#0284C7]' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <GlassCard className="p-5">
        {loading ? (
          <LoadingSkeleton rows={5} />
        ) : combined.length === 0 ? (
          <EmptyState title="Kalender kosong" description="Belum ada publikasi terjadwal atau agenda tercatat." />
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
            {combined.map((item) => (
              <div key={item.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="sky">{item.kind}</Badge>
                    <Badge tone={statusBadgeTone(item.status)}>{item.status}</Badge>
                    <span className="font-bold text-slate-900 dark:text-white">{item.title}</span>
                  </div>
                  <p className="text-[11px] text-slate-500">{item.meta}</p>
                </div>
                <span className="text-[11px] font-mono text-slate-500 shrink-0">{formatEditorialWib(item.date)}</span>
              </div>
            ))}
          </div>
        )}
      </GlassCard>
    </div>
  );
}

// ==================== 3. PUSTAKA MEDIA (/pustaka-media) ====================
export function MediaLibraryPage() {
  const { notify } = useAuth();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [deleteRefs, setDeleteRefs] = useState<{ type: string; id: string; title: string }[] | null>(null);
  const [deletingMedia, setDeletingMedia] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiGet<{ items: any[] }>('/api/v49/media-library');
      setItems(res.items || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat pustaka media.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await apiPostFormData('/api/v49/media-library/upload', fd);
      notify('Berkas media berhasil ditambahkan ke Pustaka Media.', 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah berkas.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteMedia = async (item: any, force = false) => {
    setDeletingMedia(true);
    try {
      await apiDelete(`/api/v49/media-library/${encodeURIComponent(item.id)}${force ? '?force=1' : ''}`);
      notify(`Media "${item.fileName}" dipindahkan ke Pusat Sampah secara aman.`, 'success');
      setDeleteTarget(null);
      setDeleteRefs(null);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const refs = Array.isArray(err.payload?.references) ? (err.payload.references as Array<{ type: string; id: string; title: string }>) : [];
        setDeleteTarget(item);
        setDeleteRefs(refs);
        return;
      }
      notify(err instanceof Error ? err.message : 'Gagal menghapus media.', 'error');
    } finally {
      setDeletingMedia(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? items.filter((i) => String(i.fileName || '').toLowerCase().includes(q) || String(i.uploaderName || '').toLowerCase().includes(q)) : items;
  }, [items, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Pustaka Media &amp; Aset Terpusat</h1>
          <p className="text-xs text-slate-500">Repositori aset gambar, video, dan berkas editorial dengan pelacakan pemakaian lintas konten.</p>
        </div>
        <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold cursor-pointer">
          <Upload className="w-3.5 h-3.5" />
          <span>{uploading ? 'Mengunggah...' : 'Unggah Media Baru'}</span>
          <input
            type="file"
            accept="image/*,application/pdf,video/mp4,video/webm"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUpload(f);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      <SearchBar value={search} onChange={setSearch} placeholder="Cari nama berkas media atau pengunggah..." />

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : filtered.length === 0 ? (
        <EmptyState title="Pustaka media kosong" description="Unggah gambar atau dokumen media untuk digunakan pada Berita, Artikel, dan Pengumuman." />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((m) => (
            <GlassCard key={m.id} className="p-4 space-y-2.5 text-xs">
              <div className="h-36 rounded-xl bg-slate-100 dark:bg-slate-900 overflow-hidden flex items-center justify-center border border-slate-200 dark:border-slate-800">
                {String(m.mimeType || '').startsWith('image/') ? (
                  <img src={apiUrl(m.viewUrl)} alt={m.fileName} className="w-full h-full object-cover" />
                ) : (
                  <FileText className="w-8 h-8 text-slate-400" />
                )}
              </div>
              <p className="font-bold text-slate-900 dark:text-white truncate">{m.fileName}</p>
              <p className="text-[11px] text-slate-500">
                {m.module} · {Math.round((m.sizeBytes || 0) / 1024)} KB · {m.uploaderName}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-500">
                  Dipakai di {(m.usedInPosts?.length || 0) + (m.usedInGallery?.length || 0)} item
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(m.viewUrl);
                      notify('URL aset disalin ke papan klip.', 'success');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    <Copy className="w-3 h-3" /> Salin URL
                  </button>
                  <button
                    type="button"
                    disabled={deletingMedia}
                    onClick={() => {
                      setDeleteRefs(null);
                      void handleDeleteMedia(m, false);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold"
                  >
                    <Trash2 className="w-3 h-3" /> Hapus
                  </button>
                </div>
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(deleteTarget && deleteRefs)}
        onClose={() => {
          setDeleteTarget(null);
          setDeleteRefs(null);
        }}
        title="Media Masih Digunakan Konten Aktif"
        maxWidth="max-w-md"
      >
        {deleteTarget && deleteRefs && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-amber-300 bg-amber-50/80 dark:bg-amber-950/30 p-3 text-amber-900 dark:text-amber-200 space-y-1">
              <p className="font-bold">Berkas "{deleteTarget.fileName}" masih direferensikan oleh {deleteRefs.length} item:</p>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                {deleteRefs.map((ref, i) => (
                  <li key={`${ref.id}-${i}`}>
                    [{ref.type}] {ref.title || ref.id}
                  </li>
                ))}
              </ul>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Menghapus paksa akan memindahkan berkas ke Pusat Sampah sehingga tautan pada konten di atas tidak lagi menampilkan berkas ini sampai dipulihkan.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteRefs(null);
                }}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingMedia}
                onClick={() => void handleDeleteMedia(deleteTarget, true)}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white font-semibold disabled:opacity-50"
              >
                {deletingMedia ? 'Menghapus...' : 'Hapus Paksa ke Sampah'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ==================== 4. ANALITIK KONTEN (/analitik-konten) ====================
export function ContentAnalyticsPage() {
  const [stats, setStats] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiGet('/api/v49/editorial/analytics')
      .then(setStats)
      .catch(() => setStats(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <LoadingSkeleton rows={6} />;
  if (!stats) return <EmptyState title="Statistik tidak tersedia" description="Periksa hak akses peran Anda untuk melihat analitik redaksi." />;

  const s = stats.summary || {};

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Analitik Konten, Formulir &amp; Galeri</h1>
        <p className="text-xs text-slate-500">Ringkasan keterbacaan Berita, Artikel, partisipasi Formulir Dinamis, dan unduhan Galeri Nusantara.</p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Berita Faktual', val: s.newsCount ?? 0, sub: `${s.publishedCount ?? 0} terbit total` },
          { label: 'Artikel Mendalam', val: s.articleCount ?? 0, sub: `${s.pendingReviewCount ?? 0} menunggu tinjauan` },
          { label: 'Opini Publik', val: s.opinionCount ?? 0, sub: 'Tulisan gagasan & opini' },
          { label: 'Total Kunjungan Baca', val: s.totalViews ?? 0, sub: `${s.totalUniqueVisitors ?? 0} pengunjung unik` },
          { label: 'Rata-rata Rating', val: s.avgRating ? `${s.avgRating} ★` : '—', sub: `${s.totalRatings ?? 0} penilai · ${s.totalComments ?? 0} komentar` },
          { label: 'Formulir Aktif', val: s.activeForms ?? 0, sub: `${s.formSubmissions ?? 0} tanggapan masuk` },
          { label: 'Aset Galeri Nusantara', val: s.galleryItems ?? 0, sub: `${s.galleryDownloads ?? 0} unduhan ber-watermark` },
        ].map((card) => (
          <GlassCard key={card.label} className="p-4">
            <p className="text-[11px] font-semibold text-slate-500">{card.label}</p>
            <p className="text-2xl font-bold font-display text-slate-900 dark:text-white mt-1 tabular-nums">{card.val}</p>
            <p className="text-[11px] text-slate-500 mt-0.5">{card.sub}</p>
          </GlassCard>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard className="p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Konten Paling Banyak Dibaca</h3>
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
            {(stats.topViewed || []).map((p: any) => (
              <div key={p.id} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase text-[#0284C7] mr-1.5">{p.contentType}</span>
                  <span className="font-semibold text-slate-900 dark:text-white truncate">{p.title}</span>
                </div>
                <span className="font-mono font-bold shrink-0">{p.viewsCount}</span>
              </div>
            ))}
          </div>
        </GlassCard>

        <GlassCard className="p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Sebaran Wilayah &amp; Penulis Terproduktif</h3>
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
            {(stats.provinces || []).slice(0, 8).map((p: any) => (
              <div key={p.code} className="py-2 flex items-center justify-between gap-2">
                <span className="font-semibold">{p.name}</span>
                <span className="font-mono">{p.count} konten · {p.views} tayang</span>
              </div>
            ))}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}

// ==================== 5. FORM BUILDER DIGITAL (/formulir-builder) ====================
export function FormBuilderAdminPage({
  initialFormId,
  initialMode = 'list',
}: {
  initialFormId?: string;
  initialMode?: 'list' | 'create' | 'edit' | 'responses';
}) {
  const { user, notify, navigate } = useAuth();
  const isNational = NATIONAL_EDIT_ROLES.includes(user?.role || '');
  const [forms, setForms] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialFormId || null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'desain' | 'visibilitas' | 'undangan' | 'tanggapan' | 'revisi' | 'analitik'>(
    initialMode === 'responses' ? 'tanggapan' : 'desain'
  );
  const [designSubMode, setDesignSubMode] = useState<'builder' | 'preview'>('builder');
  const [formSearch, setFormSearch] = useState('');

  const [editState, setEditState] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [lastPrivateToken, setLastPrivateToken] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [invitations, setInvitations] = useState<any[]>([]);
  const [inviteEmailsText, setInviteEmailsText] = useState('');
  const [inviteMessage, setInviteMessage] = useState('');
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [formRevisions, setFormRevisions] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any | null>(null);

  const [newFormTitle, setNewFormTitle] = useState('');
  const [newFormCategory, setNewFormCategory] = useState('kegiatan');
  const [newFormVisibility, setNewFormVisibility] = useState<'publik' | 'privat_tautan' | 'privat_email' | 'terbatas'>('publik');
  const [newFormDescription, setNewFormDescription] = useState('');
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, any>>({});
  const [previewSectionIdx, setPreviewSectionIdx] = useState(0);
  const [previewValidationErrors, setPreviewValidationErrors] = useState<Record<string, string>>({});
  const [previewValidationSummary, setPreviewValidationSummary] = useState<string | null>(null);
  const [previewValidationOk, setPreviewValidationOk] = useState(false);
  const [deleteImpact, setDeleteImpact] = useState<{
    id: string;
    title: string;
    submissionCount: number;
    softDeleteNote: string;
  } | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deletingForm, setDeletingForm] = useState(false);

  useEffect(() => {
    if (initialFormId) setSelectedId(initialFormId);
    if (initialMode === 'responses') {
      setTab((prev) => (prev === 'analitik' ? 'analitik' : 'tanggapan'));
    } else if (initialMode === 'edit') {
      setTab((prev) => (prev === 'tanggapan' || prev === 'analitik' ? 'desain' : prev));
    }
  }, [initialFormId, initialMode]);

  const loadForms = async (overrideSelectedId?: string) => {
    setLoading(true);
    try {
      const res = await apiGet<{ forms: any[] }>('/api/v49/forms');
      const list = res.forms || [];
      setForms(list);
      const preferredId = overrideSelectedId || initialFormId || selectedId;
      const targetId = preferredId && list.some((f) => f.id === preferredId) ? preferredId : list[0]?.id || null;
      setSelectedId(targetId);
      if (targetId) {
        const picked = list.find((f) => f.id === targetId);
        setEditState({
          ...picked,
          notifyEmailsText: Array.isArray(picked.notifyEmails) ? picked.notifyEmails.join(', ') : '',
        });
      } else {
        setEditState(null);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat daftar formulir.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadForms();
  }, [initialFormId]);

  const loadFormExtras = async (formObj: any) => {
    if (!formObj) return;
    try {
      const [invRes, subRes, revRes, anaRes] = await Promise.all([
        apiGet<{ invitations: any[] }>(`/api/v49/forms/${encodeURIComponent(formObj.id)}/invitations`).catch(() => ({ invitations: [] })),
        apiGet<{ submissions: any[] }>(`/api/v49/forms/${encodeURIComponent(formObj.id)}/submissions`).catch(() => ({ submissions: [] })),
        apiGet<{ revisions: any[] }>(`/api/v49/forms/${encodeURIComponent(formObj.id)}/revisions`).catch(() => ({ revisions: [] })),
        apiGet(`/api/v49/forms/${encodeURIComponent(formObj.id)}/analytics`).catch(() => null),
      ]);
      setInvitations(invRes.invitations || []);
      setSubmissions(subRes.submissions || []);
      setFormRevisions(revRes.revisions || []);
      setAnalytics(anaRes);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (editState?.id) {
      void loadFormExtras(editState);
      const shareUrl = `${window.location.origin}/formulir/${editState.slug}${lastPrivateToken ? `?token=${lastPrivateToken}` : ''}`;
      QRCode.toDataURL(shareUrl, { width: 180, margin: 1 }).then(setQrDataUrl).catch(() => setQrDataUrl(null));
    }
  }, [editState?.id, editState?.slug, lastPrivateToken]);

  const handleSelectForm = (f: any, targetMode: 'edit' | 'responses' = 'edit') => {
    setSelectedId(f.id);
    setLastPrivateToken(null);
    setPreviewAnswers({});
    setPreviewSectionIdx(0);
    setPreviewValidationErrors({});
    setPreviewValidationSummary(null);
    setPreviewValidationOk(false);
    setEditState({
      ...f,
      notifyEmailsText: Array.isArray(f.notifyEmails) ? f.notifyEmails.join(', ') : '',
    });
    setTab(targetMode === 'responses' ? 'tanggapan' : 'desain');
    navigate(
      targetMode === 'responses'
        ? `/formulir-builder/${encodeURIComponent(f.id)}/tanggapan`
        : `/formulir-builder/${encodeURIComponent(f.id)}/edit`
    );
  };

  const handleCreateForm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiPost<{ id: string; privateAccessToken?: string }>('/api/v49/forms', {
        title: newFormTitle,
        description: newFormDescription,
        category: newFormCategory,
        visibilityMode: newFormVisibility,
        fields: [
          { key: 'catatan_responden', label: 'Catatan / Jawaban Utama', type: 'textarea', required: true },
        ],
      });
      if (res.privateAccessToken) setLastPrivateToken(res.privateAccessToken);
      setNewFormTitle('');
      setNewFormDescription('');
      setSelectedId(res.id);
      notify('Formulir digital baru berhasil dibuat.', 'success');
      await loadForms(res.id);
      setTab('desain');
      navigate(`/formulir-builder/${encodeURIComponent(res.id)}/edit`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat formulir.', 'error');
    }
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editState) return;
    setSaving(true);
    try {
      const res = await apiPatch<{ privateAccessToken?: string }>(`/api/v49/forms/${encodeURIComponent(editState.id)}`, {
        title: editState.title,
        slug: editState.slug,
        category: editState.category,
        description: editState.description,
        fields: editState.fields || [],
        status: editState.status,
        visibilityMode: editState.visibilityMode,
        showInPublicList: editState.showInPublicList,
        showInInternalSearch: editState.showInInternalSearch,
        allowSearchIndex: editState.allowSearchIndex,
        requireLogin: editState.requireLogin,
        oneResponsePerUser: editState.oneResponsePerUser,
        allowDraft: editState.allowDraft !== false,
        allowEditResponse: Boolean(editState.allowEditResponse),
        allowedRoles: editState.allowedRoles || [],
        allowedProvinces: editState.allowedProvinces || [],
        opensAt: editState.opensAt || null,
        closesAt: editState.closesAt || null,
        quota: editState.quota ? Number(editState.quota) : null,
        closedMessage: editState.closedMessage,
        confirmationMessage: editState.confirmationMessage,
        notifyEmails: editState.notifyEmailsText || '',
      });
      if (res.privateAccessToken) setLastPrivateToken(res.privateAccessToken);
      notify('Konfigurasi & struktur formulir disimpan.', 'success');
      await loadForms();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan formulir.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const addField = (type: FormFieldType) => {
    if (!editState) return;
    const catMeta = FORM_FIELD_CATALOG.find((c) => c.type === type);
    const nextIdx = (editState.fields?.length || 0) + 1;
    const newField: ExtendedFormField = {
      key: `${type}_${nextIdx}`,
      label: catMeta?.label || `Pertanyaan ${nextIdx}`,
      type,
      required: type !== 'section' && type !== 'description',
      options: ['radio', 'checkbox', 'select'].includes(type) ? ['Pilihan 1', 'Pilihan 2'] : undefined,
      scaleMin: type === 'linear_scale' ? 1 : undefined,
      scaleMax: type === 'linear_scale' ? 5 : undefined,
    };
    setEditState({ ...editState, fields: [...(editState.fields || []), newField] });
  };

  const handleSendInvitations = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editState) return;
    try {
      const res = await apiPost<{ sentCount: number; failedCount: number }>(`/api/v49/forms/${encodeURIComponent(editState.id)}/invitations`, {
        emailsText: inviteEmailsText,
        customMessage: inviteMessage,
      });
      setInviteEmailsText('');
      notify(`Undangan diproses: ${res.sentCount} terkirim, ${res.failedCount} gagal.`, 'success');
      await loadFormExtras(editState);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim undangan.', 'error');
    }
  };

  const handleOpenDeleteImpact = async () => {
    if (!editState) return;
    try {
      const impact = await apiGet<{ id: string; title: string; submissionCount: number; softDeleteNote: string }>(
        `/api/v49/forms/${encodeURIComponent(editState.id)}/delete-impact`
      );
      setDeleteReason('');
      setDeleteImpact(impact);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memeriksa dampak penghapusan formulir.', 'error');
    }
  };

  const handleSoftDeleteForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteImpact) return;
    setDeletingForm(true);
    try {
      await apiDelete(`/api/v49/forms/${encodeURIComponent(deleteImpact.id)}`, {
        reason: deleteReason.trim() || 'Dihapus melalui Form Builder (soft-delete).',
      });
      notify(`Formulir "${deleteImpact.title}" dipindahkan ke Pusat Sampah secara aman.`, 'success');
      setDeleteImpact(null);
      setSelectedId(null);
      await loadForms();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memindahkan formulir ke Pusat Sampah.', 'error');
    } finally {
      setDeletingForm(false);
    }
  };

  const visibleForms = useMemo(() => {
    const q = formSearch.trim().toLowerCase();
    return q
      ? forms.filter(
          (f) =>
            String(f.title || '').toLowerCase().includes(q) ||
            String(f.slug || '').toLowerCase().includes(q) ||
            String(f.category || '').toLowerCase().includes(q)
        )
      : forms;
  }, [forms, formSearch]);

  if (initialMode === 'create') {
    return (
      <div className="space-y-5 max-w-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => navigate('/formulir-builder')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Daftar Formulir
            </button>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Buat Formulir Digital Baru</h1>
            <p className="text-xs text-slate-500">Langkah awal: tentukan judul, kategori, deskripsi, dan mode akses sebelum menyusun 18 tipe komponen field.</p>
          </div>
        </div>

        <GlassCard className="p-6">
          <form onSubmit={handleCreateForm} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">Judul Formulir *</label>
              <input
                required
                minLength={3}
                value={newFormTitle}
                onChange={(e) => setNewFormTitle(e.target.value)}
                placeholder="Mis. Formulir Pendaftaran Duta Pelajar Wilayah 2027"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Deskripsi Singkat (Opsional)</label>
              <textarea
                rows={3}
                value={newFormDescription}
                onChange={(e) => setNewFormDescription(e.target.value)}
                placeholder="Tujuan pengumpulan data dan petunjuk pengisian responden..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-zinc-950 px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Kategori</label>
                <select
                  value={newFormCategory}
                  onChange={(e) => setNewFormCategory(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-zinc-950 px-3 py-2"
                >
                  <option value="kegiatan">Kegiatan</option>
                  <option value="survei">Survei</option>
                  <option value="pendaftaran">Pendaftaran</option>
                  <option value="evaluasi">Evaluasi</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Mode Akses &amp; Visibilitas</label>
                <select
                  value={newFormVisibility}
                  onChange={(e) => setNewFormVisibility(e.target.value as any)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-zinc-950 px-3 py-2"
                >
                  {Object.entries(FORM_VISIBILITY_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => navigate('/formulir-builder')}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
              >
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold">
                Buat &amp; Lanjut ke Pembangun Field
              </button>
            </div>
          </form>
        </GlassCard>
      </div>
    );
  }

  if (initialMode === 'list') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Form Builder Digital &amp; Distribusi</h1>
            <p className="text-xs text-slate-500">Pembuat formulir, manajemen undangan, serta peninjauan tanggapan dalam halaman kerja terpisah.</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/formulir-builder/buat')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" /> Buat Formulir Baru
          </button>
        </div>

        <SearchBar value={formSearch} onChange={setFormSearch} placeholder="Cari judul, slug, atau kategori formulir..." />

        {loading ? (
          <LoadingSkeleton rows={5} />
        ) : visibleForms.length === 0 ? (
          <EmptyState
            title="Belum ada formulir"
            description="Buat formulir digital pertama untuk pendaftaran kegiatan, survei wilayah, atau evaluasi."
            actionLabel="Buat Formulir Baru"
            onAction={() => navigate('/formulir-builder/buat')}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleForms.map((f) => (
              <GlassCard key={f.id} className="p-5 flex flex-col justify-between gap-4 text-xs">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={statusBadgeTone(f.status)}>{f.status}</Badge>
                    <Badge tone="neutral">{FORM_VISIBILITY_LABELS[f.visibilityMode as keyof typeof FORM_VISIBILITY_LABELS] || f.visibilityMode}</Badge>
                  </div>
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">{f.title}</h2>
                  <p className="text-[11px] text-slate-500 line-clamp-2">{f.description || 'Tanpa deskripsi tambahan.'}</p>
                  <p className="font-mono text-[11px] text-[#0284C7] tabular-nums">
                    /{f.slug} · {f.submissionCount || 0} tanggapan · {(f.fields || []).length} field
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-200 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => handleSelectForm(f, 'edit')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit Formulir
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectForm(f, 'responses')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                  >
                    <Table className="w-3.5 h-3.5 text-[#0284C7]" /> Tanggapan ({f.submissionCount || 0})
                  </button>
                  <a
                    href={`/formulir/${f.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </GlassCard>
            ))}
          </div>
        )}
      </div>
    );
  }

  const visibleTabItems =
    initialMode === 'responses'
      ? [
          { id: 'tanggapan', label: `Tanggapan & Ekspor (${submissions.length})` },
          { id: 'analitik', label: 'Analitik Formulir' },
        ]
      : [
          { id: 'desain', label: `Desain 18 Field (${(editState?.fields || []).length})` },
          { id: 'visibilitas', label: 'Visibilitas, Akses & Jadwal' },
          { id: 'undangan', label: `Undangan Email (${invitations.length})` },
          { id: 'revisi', label: `Riwayat Revisi (${formRevisions.length})` },
        ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => navigate('/formulir-builder')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Daftar Formulir
          </button>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            {initialMode === 'responses' ? 'Tanggapan & Ekspor Formulir' : 'Editor Formulir Digital'}
          </h1>
          <p className="text-xs text-slate-500">
            {initialMode === 'responses'
              ? 'Kelola kiriman responden, pemutakhiran status tinjauan, statistik jawaban, serta ekspor XLSX/CSV/ZIP.'
              : 'Susun 18 tipe komponen field, logika percabangan, visibilitas akses, undangan email, dan pratinjau responden.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editState && initialMode === 'responses' && (
            <button
              type="button"
              onClick={() => handleSelectForm(editState, 'edit')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
            >
              <Edit3 className="w-3.5 h-3.5 text-[#0284C7]" /> Buka Editor Field
            </button>
          )}
          {editState && initialMode !== 'responses' && (
            <button
              type="button"
              onClick={() => handleSelectForm(editState, 'responses')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
            >
              <Table className="w-3.5 h-3.5 text-[#0284C7]" /> Lihat Tanggapan ({submissions.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/formulir-builder/buat')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" /> Buat Formulir Baru
          </button>
        </div>
      </div>

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : (
        <div className="space-y-4">
          {!editState ? (
            <EmptyState
              title="Formulir tidak ditemukan"
              description="Kembali ke daftar formulir untuk memilih formulir atau membuat formulir baru."
              actionLabel="Daftar Formulir"
              onAction={() => navigate('/formulir-builder')}
            />
          ) : (
            <GlassCard className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">{editState.title}</h2>
                  <p className="text-[11px] text-slate-500">
                    Status persetujuan: <strong>{editState.approvalStatus}</strong> · Tautan: <code className="text-[#0284C7]">/formulir/{editState.slug}</code>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {isNational && editState.approvalStatus === 'menunggu_nasional' && editState.createdById !== user?.id && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiPost(`/api/v49/forms/${encodeURIComponent(editState.id)}/approve`, { decision: 'disetujui' });
                        notify('Formulir disetujui & diaktifkan.', 'success');
                        await loadForms();
                      }}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-semibold"
                    >
                      Setujui Formulir Nasional
                    </button>
                  )}
                  <a
                    href={`/formulir/${editState.slug}${lastPrivateToken ? `?token=${lastPrivateToken}` : ''}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Buka Tautan
                  </a>
                  {(isNational || editState.createdById === user?.id || (user?.role === 'koordinator_wilayah' && editState.provinceCode === user?.provinceCode)) && (
                    <button
                      type="button"
                      onClick={handleOpenDeleteImpact}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-600 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Hapus (Sampah)
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {visibleTabItems.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id as any)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap ${
                      tab === t.id ? 'bg-[#0B1F3A] text-white dark:bg-[#0284C7]' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

                {(tab === 'desain' || tab === 'visibilitas') && (
                  <form onSubmit={handleSaveForm} className="space-y-4 text-xs">
                    {tab === 'desain' && (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100/70 dark:bg-slate-900/60 p-2">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 px-1">
                            Tampilan Editor Formulir
                          </span>
                          <div className="inline-flex rounded-lg bg-white dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-700">
                            <button
                              type="button"
                              onClick={() => setDesignSubMode('builder')}
                              className={`px-3 py-1 rounded-md font-semibold ${
                                designSubMode === 'builder' ? 'bg-[#0284C7] text-white' : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              Mode Pembangun
                            </button>
                            <button
                              type="button"
                              onClick={() => setDesignSubMode('preview')}
                              className={`px-3 py-1 rounded-md font-semibold ${
                                designSubMode === 'preview' ? 'bg-[#0284C7] text-white' : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              Pratinjau Responden
                            </button>
                          </div>
                        </div>

                        {designSubMode === 'preview' ? (
                          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-5 space-y-4">
                            {(() => {
                              const previewSections = splitFormIntoSections(editState.fields || []);
                              const safeIdx = Math.min(previewSectionIdx, Math.max(0, previewSections.length - 1));
                              const activePrevSec = previewSections[safeIdx];
                              const livePrev = validateDynamicFormFull(editState.fields || [], previewAnswers, {
                                includeIdentitySection: false,
                                includeConsentSection: false,
                                submittedAttempt: Object.keys(previewValidationErrors).length > 0,
                              });
                              return (
                                <>
                                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                                    <div>
                                      <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">{editState.title || 'Judul Formulir'}</h3>
                                      {editState.description && (
                                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{editState.description}</p>
                                      )}
                                      <p className="text-[11px] text-[#0284C7] mt-1 font-medium">
                                        Pratinjau menggunakan aturan validasi multi-bagian yang sama persis dengan formulir publik.
                                      </p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const check = validateDynamicFormFull(editState.fields || [], previewAnswers, {
                                            includeIdentitySection: false,
                                            includeConsentSection: false,
                                            submittedAttempt: true,
                                          });
                                          setPreviewValidationErrors(check.fieldErrors);
                                          if (!check.valid) {
                                            setPreviewValidationOk(false);
                                            setPreviewValidationSummary(check.summaryMessage);
                                            if (check.firstInvalidSectionIndex >= 0) setPreviewSectionIdx(check.firstInvalidSectionIndex);
                                          } else {
                                            setPreviewValidationOk(true);
                                            setPreviewValidationSummary('Simulasi validasi lulus: seluruh bagian dan field wajib terpenuhi.');
                                          }
                                        }}
                                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0284C7] text-white text-[11px] font-semibold"
                                      >
                                        <CheckCircle2 className="w-3 h-3" /> Uji Validasi Formulir
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setPreviewAnswers({});
                                          setPreviewValidationErrors({});
                                          setPreviewValidationSummary(null);
                                          setPreviewValidationOk(false);
                                          setPreviewSectionIdx(0);
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold hover:border-[#0284C7]"
                                      >
                                        <RotateCcw className="w-3 h-3" /> Reset Jawaban Pratinjau
                                      </button>
                                    </div>
                                  </div>

                                  {previewValidationSummary && (
                                    <div
                                      role="status"
                                      className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
                                        previewValidationOk
                                          ? 'border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                                          : 'border-rose-300 bg-rose-50/70 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
                                      }`}
                                    >
                                      {previewValidationSummary}
                                    </div>
                                  )}

                                  {previewSections.length === 0 ? (
                                    <p className="text-slate-500 italic">Belum ada field pertanyaan pada formulir ini.</p>
                                  ) : (
                                    <>
                                      {previewSections.length > 1 && (
                                        <div className="flex flex-wrap gap-1.5">
                                          {previewSections.map((sec, sIdx) => {
                                            const st = livePrev.sectionStatuses[sIdx];
                                            return (
                                              <button
                                                key={sec.id}
                                                type="button"
                                                onClick={() => setPreviewSectionIdx(sIdx)}
                                                className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold ${
                                                  st === 'memiliki_kesalahan'
                                                    ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                                                    : sIdx === safeIdx
                                                    ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 text-[#0284C7]'
                                                    : st === 'lengkap'
                                                    ? 'border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300'
                                                    : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                                }`}
                                              >
                                                {sIdx + 1}. {sec.title}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      )}
                                      <div className="space-y-4">
                                        {activePrevSec && (
                                          <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
                                            <h4 className="font-bold text-sm text-[#0284C7]">{activePrevSec.title}</h4>
                                            {activePrevSec.description && <p className="text-[11px] text-slate-500">{activePrevSec.description}</p>}
                                          </div>
                                        )}
                                        {(activePrevSec?.fields || [])
                                          .filter((fld: ExtendedFormField) => isFieldVisibleByBranching(fld, previewAnswers))
                                          .map((fld: ExtendedFormField, idx: number) => {
                                            const val = previewAnswers[fld.key];
                                            const fErr = previewValidationErrors[fld.key];
                                            if (fld.type === 'description') {
                                              return (
                                                <div key={`${fld.key}-${idx}`} className="rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 p-3 text-slate-700 dark:text-slate-200">
                                                  <p className="font-semibold">{fld.label}</p>
                                                  {fld.description && <p className="text-[11px] mt-0.5">{fld.description}</p>}
                                                </div>
                                              );
                                            }
                                            return (
                                              <div key={`${fld.key}-${idx}`} className={`rounded-xl bg-white dark:bg-slate-900 border p-3.5 space-y-2 ${fErr ? 'border-rose-500' : 'border-slate-200 dark:border-slate-800'}`}>
                                                <div className="flex flex-wrap items-center justify-between gap-1">
                                                  <label className="block font-semibold text-slate-900 dark:text-white">
                                                    {fld.label} {fld.required && <span className="text-rose-500">*</span>}
                                                  </label>
                                                  {fld.showIf?.fieldKey && (
                                                    <span className="text-[10px] font-semibold text-sky-600 dark:text-sky-400">
                                                      Muncul bersyarat ({fld.showIf.fieldKey})
                                                    </span>
                                                  )}
                                                </div>
                                                {fld.description && <p className="text-[11px] text-slate-500">{fld.description}</p>}
                                                {fld.type === 'textarea' ? (
                                                  <textarea
                                                    rows={2}
                                                    value={typeof val === 'string' ? val : ''}
                                                    onChange={(e) => setPreviewAnswers((prev) => ({ ...prev, [fld.key]: e.target.value }))}
                                                    placeholder={fld.placeholder || 'Jawaban panjang responden...'}
                                                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 bg-white dark:bg-slate-950"
                                                  />
                                                ) : fld.type === 'select' ? (
                                                  <select
                                                    value={typeof val === 'string' ? val : ''}
                                                    onChange={(e) => setPreviewAnswers((prev) => ({ ...prev, [fld.key]: e.target.value }))}
                                                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 bg-white dark:bg-slate-950"
                                                  >
                                                    <option value="">— Pilih salah satu —</option>
                                                    {(fld.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
                                                  </select>
                                                ) : fld.type === 'radio' ? (
                                                  <div className="space-y-1">
                                                    {(fld.options || ['Pilihan 1', 'Pilihan 2']).map((o) => (
                                                      <label key={o} className="flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer">
                                                        <input
                                                          type="radio"
                                                          name={`preview-${fld.key}`}
                                                          checked={val === o}
                                                          onChange={() => setPreviewAnswers((prev) => ({ ...prev, [fld.key]: o }))}
                                                        />
                                                        <span>{o}</span>
                                                      </label>
                                                    ))}
                                                  </div>
                                                ) : fld.type === 'checkbox' ? (
                                                  <div className="space-y-1">
                                                    {(fld.options || ['Pilihan 1', 'Pilihan 2']).map((o) => {
                                                      const arr: string[] = Array.isArray(val) ? val : [];
                                                      const checked = arr.includes(o);
                                                      return (
                                                        <label key={o} className="flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer">
                                                          <input
                                                            type="checkbox"
                                                            checked={checked}
                                                            onChange={(e) => {
                                                              const nextArr = e.target.checked ? [...arr, o] : arr.filter((x) => x !== o);
                                                              setPreviewAnswers((prev) => ({ ...prev, [fld.key]: nextArr }));
                                                            }}
                                                          />
                                                          <span>{o}</span>
                                                        </label>
                                                      );
                                                    })}
                                                  </div>
                                                ) : fld.type === 'linear_scale' || fld.type === 'rating' ? (
                                                  <div className="flex flex-wrap items-center gap-2">
                                                    {Array.from({ length: Math.min(10, (fld.scaleMax || 5) - (fld.scaleMin || 1) + 1) }, (_, i) => (fld.scaleMin || 1) + i).map((n) => (
                                                      <button
                                                        key={n}
                                                        type="button"
                                                        onClick={() => setPreviewAnswers((prev) => ({ ...prev, [fld.key]: n }))}
                                                        className={`w-8 h-8 rounded-lg border flex items-center justify-center font-mono font-semibold transition-colors ${
                                                          Number(val) === n
                                                            ? 'bg-[#0284C7] border-[#0284C7] text-white'
                                                            : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#0284C7]'
                                                        }`}
                                                      >
                                                        {n}
                                                      </button>
                                                    ))}
                                                  </div>
                                                ) : fld.type === 'consent' ? (
                                                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer">
                                                    <input
                                                      type="checkbox"
                                                      checked={Boolean(val)}
                                                      onChange={(e) => setPreviewAnswers((prev) => ({ ...prev, [fld.key]: e.target.checked }))}
                                                    />
                                                    <span>Saya menyetujui pernyataan di atas</span>
                                                  </label>
                                                ) : fld.type === 'file' ? (
                                                  <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2.5 text-[11px] text-slate-500">
                                                    Unggah berkas aktif pada halaman pengisian resmi (<code className="text-[#0284C7]">/formulir/{editState.slug}</code>).
                                                  </div>
                                                ) : (
                                                  <input
                                                    type={
                                                      fld.type === 'date'
                                                        ? 'date'
                                                        : fld.type === 'time'
                                                        ? 'time'
                                                        : fld.type === 'number'
                                                        ? 'number'
                                                        : fld.type === 'email'
                                                        ? 'email'
                                                        : fld.type === 'tel'
                                                        ? 'tel'
                                                        : fld.type === 'url'
                                                        ? 'url'
                                                        : 'text'
                                                    }
                                                    value={typeof val === 'string' || typeof val === 'number' ? String(val) : ''}
                                                    onChange={(e) => setPreviewAnswers((prev) => ({ ...prev, [fld.key]: e.target.value }))}
                                                    placeholder={fld.placeholder || (fld.type === 'signature' ? 'Ketik nama lengkap sebagai tanda tangan digital...' : `Input (${fld.type})`)}
                                                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 bg-white dark:bg-slate-950"
                                                  />
                                                )}
                                                {fErr && <p className="text-[11px] text-rose-600 dark:text-rose-400">{fErr}</p>}
                                              </div>
                                            );
                                          })}
                                      </div>
                                    </>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        ) : (
                          <>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="sm:col-span-2">
                            <label className="block font-semibold mb-1">Judul Formulir</label>
                            <input required value={editState.title} onChange={(e) => setEditState({ ...editState, title: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                          </div>
                          <div>
                            <label className="block font-semibold mb-1">Slug URL (/formulir/...)</label>
                            <input required value={editState.slug} onChange={(e) => setEditState({ ...editState, slug: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono" />
                          </div>
                        </div>

                        <div>
                          <label className="block font-semibold mb-1">Deskripsi &amp; Petunjuk Pengisian</label>
                          <textarea rows={2} value={editState.description || ''} onChange={(e) => setEditState({ ...editState, description: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                        </div>

                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2 bg-slate-50/70 dark:bg-slate-900/40">
                          <p className="font-bold text-slate-900 dark:text-white">Tambah Komponen Field (18 Tipe Lengkap)</p>
                          <div className="flex flex-wrap gap-1.5">
                            {FORM_FIELD_CATALOG.map((fc) => (
                              <button
                                key={fc.type}
                                type="button"
                                onClick={() => addField(fc.type)}
                                className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-[#0284C7] text-[11px] font-medium"
                              >
                                + {fc.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-2.5">
                          {(editState.fields || []).map((fld: ExtendedFormField, idx: number) => (
                            <div key={`${fld.key}-${idx}`} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold text-[#0284C7]">
                                  #{idx + 1} · {FORM_FIELD_CATALOG.find((c) => c.type === fld.type)?.label || fld.type}
                                </span>
                                <div className="flex items-center gap-2">
                                  <label className="inline-flex items-center gap-1">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(fld.required)}
                                      onChange={(e) => {
                                        const next = [...editState.fields];
                                        next[idx] = { ...fld, required: e.target.checked };
                                        setEditState({ ...editState, fields: next });
                                      }}
                                    />
                                    <span>Wajib</span>
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = editState.fields.filter((_: any, i: number) => i !== idx);
                                      setEditState({ ...editState, fields: next });
                                    }}
                                    className="text-rose-600 font-semibold"
                                  >
                                    Hapus
                                  </button>
                                </div>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  value={fld.label}
                                  onChange={(e) => {
                                    const next = [...editState.fields];
                                    next[idx] = { ...fld, label: e.target.value };
                                    setEditState({ ...editState, fields: next });
                                  }}
                                  placeholder="Label pertanyaan..."
                                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                                />
                                <input
                                  value={fld.key}
                                  onChange={(e) => {
                                    const next = [...editState.fields];
                                    next[idx] = { ...fld, key: e.target.value };
                                    setEditState({ ...editState, fields: next });
                                  }}
                                  placeholder="kunci_field"
                                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                                />
                              </div>
                              {['radio', 'checkbox', 'select'].includes(fld.type) && (
                                <input
                                  value={(fld.options || []).join(', ')}
                                  onChange={(e) => {
                                    const next = [...editState.fields];
                                    next[idx] = {
                                      ...fld,
                                      options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                                    };
                                    setEditState({ ...editState, fields: next });
                                  }}
                                  placeholder="Opsi pilihan (pisahkan dengan koma)..."
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                                />
                              )}
                              {fld.type !== 'section' && fld.type !== 'description' && (
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                                  {(fld.type === 'text' || fld.type === 'textarea' || fld.type === 'signature') && (
                                    <>
                                      <input
                                        type="number"
                                        min={0}
                                        value={fld.minLength ?? ''}
                                        onChange={(e) => {
                                          const next = [...editState.fields];
                                          next[idx] = { ...fld, minLength: e.target.value ? Number(e.target.value) : undefined };
                                          setEditState({ ...editState, fields: next });
                                        }}
                                        placeholder="Min. karakter"
                                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                                      />
                                      <input
                                        type="number"
                                        min={0}
                                        value={fld.maxLength ?? ''}
                                        onChange={(e) => {
                                          const next = [...editState.fields];
                                          next[idx] = { ...fld, maxLength: e.target.value ? Number(e.target.value) : undefined };
                                          setEditState({ ...editState, fields: next });
                                        }}
                                        placeholder="Maks. karakter"
                                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                                      />
                                    </>
                                  )}
                                  {fld.type === 'number' && (
                                    <>
                                      <input
                                        type="number"
                                        value={fld.minNumber ?? ''}
                                        onChange={(e) => {
                                          const next = [...editState.fields];
                                          next[idx] = { ...fld, minNumber: e.target.value !== '' ? Number(e.target.value) : undefined };
                                          setEditState({ ...editState, fields: next });
                                        }}
                                        placeholder="Nilai minimal"
                                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                                      />
                                      <input
                                        type="number"
                                        value={fld.maxNumber ?? ''}
                                        onChange={(e) => {
                                          const next = [...editState.fields];
                                          next[idx] = { ...fld, maxNumber: e.target.value !== '' ? Number(e.target.value) : undefined };
                                          setEditState({ ...editState, fields: next });
                                        }}
                                        placeholder="Nilai maksimal"
                                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                                      />
                                    </>
                                  )}
                                  {fld.type === 'checkbox' && Array.isArray(fld.options) && fld.options.length > 0 && (
                                    <input
                                      type="number"
                                      min={0}
                                      value={fld.minSelections ?? ''}
                                      onChange={(e) => {
                                        const next = [...editState.fields];
                                        next[idx] = { ...fld, minSelections: e.target.value ? Number(e.target.value) : undefined };
                                        setEditState({ ...editState, fields: next });
                                      }}
                                      placeholder="Min. pilihan dicentang"
                                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                                    />
                                  )}
                                  <input
                                    value={fld.customErrorMessage || ''}
                                    onChange={(e) => {
                                      const next = [...editState.fields];
                                      next[idx] = { ...fld, customErrorMessage: e.target.value };
                                      setEditState({ ...editState, fields: next });
                                    }}
                                    placeholder="Pesan kesalahan khusus (opsional)"
                                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 sm:col-span-1"
                                  />
                                </div>
                              )}
                              {idx > 0 && (
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px] bg-slate-50 dark:bg-slate-900/50 p-2 rounded-lg">
                                  <select
                                    value={fld.showIf?.fieldKey || ''}
                                    onChange={(e) => {
                                      const next = [...editState.fields];
                                      next[idx] = {
                                        ...fld,
                                        showIf: e.target.value ? { fieldKey: e.target.value, operator: fld.showIf?.operator || 'equals', value: fld.showIf?.value || '' } : null,
                                      };
                                      setEditState({ ...editState, fields: next });
                                    }}
                                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                                  >
                                    <option value="">Selalu tampil (tanpa percabangan)</option>
                                    {(editState.fields as ExtendedFormField[])
                                      .slice(0, idx)
                                      .filter((pf) => pf.type !== 'section' && pf.type !== 'description')
                                      .map((pf) => (
                                        <option key={pf.key} value={pf.key}>
                                          Tampil jika "{pf.label}"...
                                        </option>
                                      ))}
                                  </select>
                                  {fld.showIf?.fieldKey && (
                                    <>
                                      <select
                                        value={fld.showIf.operator}
                                        onChange={(e) => {
                                          const next = [...editState.fields];
                                          next[idx] = { ...fld, showIf: { ...fld.showIf!, operator: e.target.value as any } };
                                          setEditState({ ...editState, fields: next });
                                        }}
                                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                                      >
                                        <option value="equals">Sama dengan</option>
                                        <option value="not_equals">Tidak sama dengan</option>
                                        <option value="contains">Mengandung kata</option>
                                        <option value="not_empty">Tidak kosong</option>
                                      </select>
                                      <input
                                        value={fld.showIf.value || ''}
                                        onChange={(e) => {
                                          const next = [...editState.fields];
                                          next[idx] = { ...fld, showIf: { ...fld.showIf!, value: e.target.value } };
                                          setEditState({ ...editState, fields: next });
                                        }}
                                        placeholder="Nilai pembanding..."
                                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                                      />
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                        </>
                        )}
                      </>
                    )}

                    {tab === 'visibilitas' && (
                      <div className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                            <label className="block font-semibold mb-1">Mode Visibilitas Akses</label>
                            <select
                              value={editState.visibilityMode}
                              onChange={(e) => setEditState({ ...editState, visibilityMode: e.target.value })}
                              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                            >
                              {Object.entries(FORM_VISIBILITY_LABELS).map(([k, lbl]) => (
                                <option key={k} value={k}>
                                  {lbl}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block font-semibold mb-1">Status Formulir</label>
                            <select
                              value={editState.status}
                              onChange={(e) => setEditState({ ...editState, status: e.target.value })}
                              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                            >
                              <option value="draft">Draft</option>
                              <option value="aktif">Aktif Menerima Tanggapan</option>
                              <option value="ditutup">Ditutup</option>
                            </select>
                          </div>
                          <div>
                            <label className="block font-semibold mb-1">Kuota Maksimal Responden</label>
                            <input
                              type="number"
                              min={0}
                              value={editState.quota || ''}
                              onChange={(e) => setEditState({ ...editState, quota: e.target.value })}
                              placeholder="Tanpa batas"
                              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                            />
                          </div>
                        </div>

                        {editState.visibilityMode === 'privat_tautan' && (
                          <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/40 dark:bg-amber-950/20 p-3 space-y-2">
                            <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <Lock className="w-3.5 h-3.5 text-[#C9972C]" /> Tautan Khusus Privat ({editState.accessTokenPreview || 'Token Aktif'})
                            </p>
                            {lastPrivateToken ? (
                              <p className="font-mono text-[11px] bg-white dark:bg-slate-950 p-2 rounded-lg border">
                                {window.location.origin}/formulir/{editState.slug}?token={lastPrivateToken}
                              </p>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  const r = await apiPatch<{ privateAccessToken?: string }>(`/api/v49/forms/${encodeURIComponent(editState.id)}`, {
                                    visibilityMode: 'privat_tautan',
                                    regenerateToken: true,
                                  });
                                  if (r.privateAccessToken) setLastPrivateToken(r.privateAccessToken);
                                  notify('Token akses khusus baru diterbitkan.', 'success');
                                }}
                                className="px-3 py-1.5 rounded-lg bg-[#C9972C] text-white font-semibold"
                              >
                                Terbitkan / Putar Token Tautan Privat
                              </button>
                            )}
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block font-semibold mb-1">Jadwal Buka Formulir</label>
                            <input type="datetime-local" value={editState.opensAt || ''} onChange={(e) => setEditState({ ...editState, opensAt: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                          </div>
                          <div>
                            <label className="block font-semibold mb-1">Jadwal Tutup Formulir</label>
                            <input type="datetime-local" value={editState.closesAt || ''} onChange={(e) => setEditState({ ...editState, closesAt: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                          </div>
                          <div>
                            <label className="block font-semibold mb-1">Email Notifikasi Admin (pisahkan koma)</label>
                            <input value={editState.notifyEmailsText || ''} onChange={(e) => setEditState({ ...editState, notifyEmailsText: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                          </div>
                          <div>
                            <label className="block font-semibold mb-1">Pesan Konfirmasi Setelah Kirim</label>
                            <input value={editState.confirmationMessage || ''} onChange={(e) => setEditState({ ...editState, confirmationMessage: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-4">
                          <label className="inline-flex items-center gap-1.5">
                            <input type="checkbox" checked={Boolean(editState.oneResponsePerUser)} onChange={(e) => setEditState({ ...editState, oneResponsePerUser: e.target.checked })} />
                            <span>Batasi 1 Pengisian per Email/Pengguna</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5">
                            <input type="checkbox" checked={editState.allowDraft !== false} onChange={(e) => setEditState({ ...editState, allowDraft: e.target.checked })} />
                            <span>Izinkan Simpan Draf Pengisian</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5">
                            <input type="checkbox" checked={Boolean(editState.allowEditResponse)} onChange={(e) => setEditState({ ...editState, allowEditResponse: e.target.checked })} />
                            <span>Izinkan Ubah Tanggapan Setelah Kirim</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5">
                            <input type="checkbox" checked={Boolean(editState.requireLogin)} onChange={(e) => setEditState({ ...editState, requireLogin: e.target.checked })} />
                            <span>Wajib Login Akun SATU DPBI</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5">
                            <input type="checkbox" checked={Boolean(editState.showInPublicList)} onChange={(e) => setEditState({ ...editState, showInPublicList: e.target.checked })} />
                            <span>Tampilkan di Direktori /formulir Publik</span>
                          </label>
                        </div>

                        {qrDataUrl && (
                          <div className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                            <img src={qrDataUrl} alt="QR Formulir" className="w-20 h-20 rounded-lg border bg-white p-1" />
                            <div>
                              <p className="font-bold">Kode QR Formulir</p>
                              <p className="text-[11px] text-slate-500">Siap dipindai untuk poster sosialisasi kegiatan DPBI.</p>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
                      <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                        {saving ? 'Menyimpan...' : 'Simpan Pengaturan Formulir'}
                      </button>
                    </div>
                  </form>
                )}

                {tab === 'undangan' && (
                  <div className="space-y-4 text-xs">
                    <form onSubmit={handleSendInvitations} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <p className="font-bold text-slate-900 dark:text-white">Kirim Undangan Pengisian via Email Resmi</p>
                      <textarea
                        required
                        rows={3}
                        value={inviteEmailsText}
                        onChange={(e) => setInviteEmailsText(e.target.value)}
                        placeholder="email1@domain.id|Nama Penerima, email2@domain.id|Nama 2"
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                      <input
                        value={inviteMessage}
                        onChange={(e) => setInviteMessage(e.target.value)}
                        placeholder="Pesan pengantar tambahan (opsional)..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button type="submit" className="px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                          <Send className="w-3.5 h-3.5 inline mr-1" /> Kirim Undangan Sekarang
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await apiPost<{ reminded: number }>(`/api/v49/forms/${encodeURIComponent(editState.id)}/invitations/remind`, {});
                            notify(`Pengingat dikirim ke ${r.reminded} penerima yang belum mengisi.`, 'success');
                            await loadFormExtras(editState);
                          }}
                          className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
                        >
                          Kirim Pengingat Belum Mengisi
                        </button>
                      </div>
                    </form>

                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {invitations.map((inv) => (
                        <div key={inv.id} className="py-2 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold">{inv.name || inv.email}</p>
                            <p className="text-[11px] text-slate-500">{inv.email}</p>
                          </div>
                          <Badge tone={statusBadgeTone(inv.status)}>{inv.status}</Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {tab === 'tanggapan' && (
                  <div className="space-y-4 text-xs">
                    <div className="flex flex-wrap gap-2">
                      <a href={apiUrl(`/api/v49/forms/${encodeURIComponent(editState.id)}/export-xlsx`)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-semibold">
                        <FileSpreadsheet className="w-3.5 h-3.5" /> Unduh Excel (.xlsx)
                      </a>
                      <a href={apiUrl(`/api/v49/forms/${encodeURIComponent(editState.id)}/export-csv`)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">
                        <Download className="w-3.5 h-3.5" /> Unduh CSV
                      </a>
                      {isNational && (
                        <a href={apiUrl(`/api/v49/forms/${encodeURIComponent(editState.id)}/export-attachments`)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">
                          <FileArchive className="w-3.5 h-3.5" /> Unduh Lampiran (.zip)
                        </a>
                      )}
                    </div>
                    {submissions.length === 0 ? (
                      <EmptyState title="Belum ada tanggapan" description="Tanggapan responden akan muncul di tabel ini." />
                    ) : (
                      <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                        {submissions.map((sub) => (
                          <div key={sub.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-bold text-[#0284C7]">{sub.submissionCode}</span>
                                <Badge tone={statusBadgeTone(sub.status)}>{sub.status}</Badge>
                              </div>
                              <p className="font-bold text-slate-900 dark:text-white mt-0.5">{sub.applicantName} ({sub.applicantEmail})</p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {['ditinjau', 'disetujui', 'ditolak'].map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={async () => {
                                    await apiPatch(`/api/v49/forms/${encodeURIComponent(editState.id)}/submissions/${encodeURIComponent(sub.id)}`, { status: st });
                                    await loadFormExtras(editState);
                                  }}
                                  className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold capitalize"
                                >
                                  {st}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {tab === 'revisi' && (
                  <div className="space-y-3 text-xs">
                    {formRevisions.length === 0 ? (
                      <EmptyState title="Belum ada riwayat revisi" description="Setiap penyimpanan konfigurasi atau field formulir mencatat snapshot versi baru." />
                    ) : (
                      <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                        {formRevisions.map((rev) => (
                          <div key={rev.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <p className="font-bold text-slate-900 dark:text-white">
                                Versi #{rev.versionNumber} · {rev.title}
                              </p>
                              <p className="text-[11px] text-slate-500 mt-0.5">{rev.changeNote || 'Pembaruan formulir'}</p>
                            </div>
                            <span className="text-[11px] text-slate-400 shrink-0">
                              {rev.actorName} · {formatEditorialWib(rev.createdAt)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {tab === 'analitik' && analytics && (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                        <p className="text-slate-500">Total Tanggapan</p>
                        <p className="text-xl font-bold tabular-nums">{analytics.totalSubmissions}</p>
                      </div>
                      <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                        <p className="text-slate-500">Kuota</p>
                        <p className="text-xl font-bold tabular-nums">{analytics.quota ?? 'Tanpa Batas'}</p>
                      </div>
                    </div>
                    <div className="space-y-2">
                      {(analytics.fields || []).map((fld: any) => (
                        <div key={fld.key} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                          <p className="font-bold">{fld.label} <span className="text-slate-400">({fld.answered} jawaban)</span></p>
                          {Object.keys(fld.distribution || {}).length > 0 && (
                            <div className="flex flex-wrap gap-2 mt-1.5">
                              {Object.entries(fld.distribution).map(([k, v]: [string, any]) => (
                                <Badge key={k} tone="sky">{k}: {v}</Badge>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </GlassCard>
          )}
        </div>
      )}

      <Modal
        open={Boolean(deleteImpact)}
        onClose={() => setDeleteImpact(null)}
        title="Konfirmasi Hapus Formulir (Non-Destruktif)"
        maxWidth="max-w-md"
      >
        {deleteImpact && (
          <form onSubmit={handleSoftDeleteForm} className="space-y-3 text-xs">
            <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-3 text-amber-900 dark:text-amber-200 space-y-1">
              <p className="font-bold">{deleteImpact.title}</p>
              <p>{deleteImpact.softDeleteNote}</p>
              <p className="font-semibold">Total kiriman responden tersimpan aman: {deleteImpact.submissionCount}</p>
            </div>
            <label className="block font-semibold">
              Alasan Penghapusan (Opsional)
              <input
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="Misal: Formulir periode lama digantikan versi baru"
                className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setDeleteImpact(null)} className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">
                Batal
              </button>
              <button type="submit" disabled={deletingForm} className="px-4 py-2 rounded-xl bg-rose-600 text-white font-semibold disabled:opacity-50">
                {deletingForm ? 'Memindahkan...' : 'Pindahkan ke Pusat Sampah'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

// ==================== 6. GALERI ADMIN & WATERMARK STUDIO (/galeri-admin) ====================
export function GalleryAdminPage() {
  const { user, notify } = useAuth();
  const isNational = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user?.role || '');
  const [items, setItems] = useState<any[]>([]);
  const [wmConfig, setWmConfig] = useState<any>({
    enabled: true,
    position: 'bottom-right',
    opacity: 0.35,
    logoScale: 0.09,
    margin: 24,
  });
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [newItem, setNewItem] = useState({
    title: '',
    caption: '',
    albumName: 'Galeri Nusantara',
    location: '',
    activityDate: '',
    photographerName: user?.fullName || '',
    eventName: '',
    usageRights: 'Hak Publikasi Resmi DPBI',
    allowDownload: true,
    piiScreened: true,
    privateFileId: '',
    imageUrl: '',
  });

  const loadAll = async () => {
    setLoading(true);
    try {
      const [galRes, wmRes] = await Promise.all([
        apiGet<{ items: any[] }>('/api/v49/gallery'),
        NATIONAL_EDIT_ROLES.includes(user?.role || '')
          ? apiGet<{ config: any }>('/api/v49/gallery/watermark').catch(() => ({ config: null }))
          : Promise.resolve({ config: null }),
      ]);
      setItems(galRes.items || []);
      if (wmRes.config) setWmConfig(wmRes.config);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat galeri.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleUploadPhoto = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiPostFormData<{ fileId: string; previewUrl: string }>('/api/v49/gallery/upload', fd);
      setNewItem((prev) => ({ ...prev, privateFileId: res.fileId, imageUrl: res.previewUrl }));
      notify('Foto asli berhasil diunggah ke penyimpanan aman.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah foto.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateGallery = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/v49/gallery', newItem);
      setCreateOpen(false);
      notify('Dokumentasi galeri tersimpan.', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan foto galeri.', 'error');
    }
  };

  const handleSaveWatermark = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiPut<{ config: any }>('/api/v49/gallery/watermark', {
        enabled: wmConfig.enabled !== false,
        position: wmConfig.position || 'bottom-right',
        opacity: wmConfig.opacity ?? 0.35,
        logoScale: wmConfig.logoScale ?? 0.09,
        margin: wmConfig.margin ?? 24,
        text: '',
      });
      setWmConfig(res.config);
      notify('Pengaturan Watermark Logo Monokrom DPBI disimpan.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan watermark.', 'error');
    }
  };

  const previewUrl = apiUrl(
    `/api/v49/gallery/watermark/preview?position=${encodeURIComponent(wmConfig.position || 'bottom-right')}&opacity=${wmConfig.opacity ?? 0.35}&logoScale=${wmConfig.logoScale ?? 0.09}&margin=${wmConfig.margin ?? 24}&enabled=${wmConfig.enabled !== false}`
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Pengelolaan Galeri Nusantara &amp; Watermark</h1>
          <p className="text-xs text-slate-500">Kurasi dokumentasi kegiatan berizin publikasi beserta watermark otomatis logo DPBI monokrom saat unduhan publik.</p>
        </div>
        {!createOpen ? (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" /> Tambah Dokumentasi Galeri
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCreateOpen(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
          >
            ← Kembali ke Galeri &amp; Watermark
          </button>
        )}
      </div>

      {createOpen ? (
        <GlassCard className="p-5 sm:p-6 max-w-2xl">
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-4">Tambah Dokumentasi Galeri Nusantara</h2>
          <form onSubmit={handleCreateGallery} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">Unggah Foto Asli (Resolusi Tinggi) *</label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadPhoto(f);
                }}
                className="w-full"
              />
              {uploading && <p className="text-[#0284C7] mt-1">Mengunggah foto...</p>}
              {newItem.imageUrl && (
                <img src={apiUrl(newItem.imageUrl)} alt="Pratinjau foto baru" className="mt-2 h-32 rounded-xl object-cover border border-slate-200 dark:border-slate-800" />
              )}
            </div>
            <div>
              <label className="block font-semibold mb-1">Judul Dokumentasi *</label>
              <input required value={newItem.title} onChange={(e) => setNewItem({ ...newItem, title: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input placeholder="Nama Album" value={newItem.albumName} onChange={(e) => setNewItem({ ...newItem, albumName: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              <input placeholder="Fotografer / Kredit" value={newItem.photographerName} onChange={(e) => setNewItem({ ...newItem, photographerName: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              <input placeholder="Lokasi" value={newItem.location} onChange={(e) => setNewItem({ ...newItem, location: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              <input type="date" value={newItem.activityDate} onChange={(e) => setNewItem({ ...newItem, activityDate: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
            </div>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={newItem.allowDownload} onChange={(e) => setNewItem({ ...newItem, allowDownload: e.target.checked })} />
              <span>Izinkan unduhan publik (otomatis dibubuhi logo watermark monokrom DPBI)</span>
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button type="button" onClick={() => setCreateOpen(false)} className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Simpan ke Galeri</button>
            </div>
          </form>
        </GlassCard>
      ) : (
        <>
          {/* Live Monochrome DPBI Logo Watermark Studio */}
          {NATIONAL_EDIT_ROLES.includes(user?.role || '') && (
            <GlassCard className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-5 items-center">
              <form onSubmit={handleSaveWatermark} className="space-y-3 text-xs">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0284C7]" /> Studio Watermark Logo DPBI Monokrom
                </h2>
                <p className="text-[11px] text-slate-500">
                  Unduhan galeri publik secara otomatis dibubuhi emblem resmi DPBI monokrom (tanpa teks tambahan) agar foto tetap bersih.
                </p>
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={wmConfig.enabled !== false} onChange={(e) => setWmConfig({ ...wmConfig, enabled: e.target.checked })} />
                  <span className="font-semibold">Aktifkan Watermark Logo Monokrom pada Unduhan Galeri</span>
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Posisi Logo Watermark</label>
                    <select value={wmConfig.position || 'bottom-right'} onChange={(e) => setWmConfig({ ...wmConfig, position: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                      <option value="bottom-right">Kanan Bawah</option>
                      <option value="bottom-left">Kiri Bawah</option>
                      <option value="top-right">Kanan Atas</option>
                      <option value="top-left">Kiri Atas</option>
                      <option value="center">Tengah (Halus)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Margin Tepi ({wmConfig.margin ?? 24}px)</label>
                    <input type="range" min={12} max={64} step={4} value={wmConfig.margin ?? 24} onChange={(e) => setWmConfig({ ...wmConfig, margin: Number(e.target.value) })} className="w-full" />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Opasitas Logo ({Math.round((wmConfig.opacity ?? 0.35) * 100)}%)</label>
                    <input type="range" min={0.1} max={0.9} step={0.05} value={wmConfig.opacity ?? 0.35} onChange={(e) => setWmConfig({ ...wmConfig, opacity: Number(e.target.value) })} className="w-full" />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Skala Logo ({Math.round((wmConfig.logoScale ?? 0.09) * 100)}%)</label>
                    <input type="range" min={0.05} max={0.18} step={0.01} value={wmConfig.logoScale ?? 0.09} onChange={(e) => setWmConfig({ ...wmConfig, logoScale: Number(e.target.value) })} className="w-full" />
                  </div>
                </div>
                {isNational && (
                  <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                    Simpan Konfigurasi Watermark
                  </button>
                )}
              </form>
              <div className="space-y-2">
                <p className="text-[11px] font-semibold text-slate-500">Pratinjau Langsung Watermark Logo Monokrom (Sharp Composite):</p>
                <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
                  <img src={previewUrl} alt="Pratinjau Watermark Logo DPBI" className="w-full max-h-60 object-contain mx-auto" />
                </div>
              </div>
            </GlassCard>
          )}

          {/* Gallery Items */}
          <GlassCard className="p-5">
            {loading ? (
              <LoadingSkeleton rows={4} />
            ) : items.length === 0 ? (
              <EmptyState title="Galeri kosong" description="Unggah foto dokumentasi pertama Anda." />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {items.map((g) => (
                  <div key={g.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2 text-xs">
                    <div className="h-36 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-900">
                      <img src={apiUrl(g.imageUrl)} alt={g.altText || g.title} className="w-full h-full object-cover" />
                    </div>
                    <div className="flex items-center justify-between gap-1.5">
                      <Badge tone={statusBadgeTone(g.moderation_status)}>{g.moderation_status}</Badge>
                      <span className="text-[11px] text-slate-500 tabular-nums">{g.downloadCount} unduhan</span>
                    </div>
                    <p className="font-bold text-slate-900 dark:text-white truncate">{g.title}</p>
                    <p className="text-[11px] text-slate-500">{g.albumName} · {g.photographerName}</p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiPatch(`/api/v49/gallery/${encodeURIComponent(g.id)}`, { allowDownload: !g.allowDownload });
                          await loadAll();
                        }}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                      >
                        {g.allowDownload ? 'Unduh: Aktif' : 'Unduh: Nonaktif'}
                      </button>
                      {isNational && g.moderation_status !== 'disetujui' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiPatch(`/api/v49/gallery/${encodeURIComponent(g.id)}`, { moderationStatus: 'disetujui', piiScreened: true, isPublic: true });
                            await loadAll();
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                        >
                          Publikasikan
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </>
      )}
    </div>
  );
}

// ==================== 7. TATA KELOLA MITRA (/mitra-kelola) ====================
export function PartnerAdminPage() {
  const { user, notify } = useAuth();
  const isKorwil = user?.role === 'koordinator_wilayah';
  const [accounts, setAccounts] = useState<any[]>([]);
  const [proposals, setProposals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'proposal' | 'akun' | 'direktori'>(isKorwil ? 'direktori' : 'direktori');

  // Categorized Partners & Communities Directory state
  const [dirCategories, setDirCategories] = useState<any[]>([]);
  const [dirItems, setDirItems] = useState<any[]>([]);
  const [isNationalReviewer, setIsNationalReviewer] = useState(false);
  const [dirFormOpen, setDirFormOpen] = useState(false);
  const [dirForm, setDirForm] = useState({
    name: '',
    shortName: '',
    categorySlug: 'komunitas',
    provinceCode: '',
    logoFileId: '',
    logoPreviewUrl: '',
    website: '',
    description: '',
    cooperationPeriod: '2026–2027',
    relatedPrograms: '',
    proofReference: '',
    cooperationStatus: 'diajukan',
    isFeatured: false,
    showInMarquee: true,
    sortOrder: 100,
    note: '',
  });
  const [logoUploading, setLogoUploading] = useState(false);
  const [newCategoryForm, setNewCategoryForm] = useState({ name: '', description: '', sortOrder: 20, showInMarquee: true });
  const [dirReviewTarget, setDirReviewTarget] = useState<any | null>(null);
  const [dirReviewForm, setDirReviewForm] = useState({ status: 'dipublikasikan', note: '', proofReference: '' });

  // Full-page inline account governance state
  const [selectedAccount, setSelectedAccount] = useState<any | null>(null);
  const [accountDocs, setAccountDocs] = useState<any[]>([]);
  const [accountHistory, setAccountHistory] = useState<any[]>([]);
  const [accountDocsLoading, setAccountDocsLoading] = useState(false);
  const [actionNote, setActionNote] = useState('');
  const [docReviewNotes, setDocReviewNotes] = useState<Record<string, string>>({});
  const [portfolioDraft, setPortfolioDraft] = useState({
    portfolioVisible: false,
    portfolioSortOrder: 100,
    portfolioCategory: '',
    cooperationFocus: '',
    organizationProfile: '',
  });

  const [selectedProp, setSelectedProp] = useState<any | null>(null);
  const [statusUpdate, setStatusUpdate] = useState({
    status: 'aktif',
    validFrom: '',
    validUntil: '',
    picName: '',
    decisionNote: '',
  });
  const [meetingForm, setMeetingForm] = useState({ date: '', agenda: '', summary: '' });

  const load = async () => {
    setLoading(true);
    try {
      const dirRes = await apiGet<{ isNationalReviewer: boolean; categories: any[]; items: any[] }>('/api/partners-directory/manage');
      setIsNationalReviewer(Boolean(dirRes.isNationalReviewer));
      setDirCategories(dirRes.categories || []);
      setDirItems(dirRes.items || []);

      if (!isKorwil) {
        try {
          const res = await apiGet<{ accounts: any[]; partners: any[] }>('/api/v49/partners');
          setAccounts(res.accounts || []);
          setProposals(res.partners || []);
        } catch {
          // fallback if partner role lacks v49 overview permission
        }
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat data kemitraan.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleUploadDirLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiPostFormData<{ fileId: string; previewUrl: string }>('/api/partners-directory/logo/upload', fd);
      setDirForm((prev) => ({ ...prev, logoFileId: res.fileId, logoPreviewUrl: res.previewUrl }));
      notify('Logo mitra / komunitas berhasil diunggah.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah logo.', 'error');
    } finally {
      setLogoUploading(false);
    }
  };

  const handleCreateDirItem = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/partners-directory', {
        ...dirForm,
        provinceCode: isKorwil ? user?.provinceCode : dirForm.provinceCode || null,
        submitImmediately: true,
      });
      notify(
        isKorwil
          ? 'Pengajuan komunitas/mitra wilayah berhasil dikirim untuk persetujuan Nasional.'
          : 'Entri direktori mitra & komunitas berhasil disimpan.',
        'success'
      );
      setDirFormOpen(false);
      setDirForm({
        name: '',
        shortName: '',
        categorySlug: 'komunitas',
        provinceCode: '',
        logoFileId: '',
        logoPreviewUrl: '',
        website: '',
        description: '',
        cooperationPeriod: '2026–2027',
        relatedPrograms: '',
        proofReference: '',
        cooperationStatus: 'diajukan',
        isFeatured: false,
        showInMarquee: true,
        sortOrder: 100,
        note: '',
      });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan entri mitra & komunitas.', 'error');
    }
  };

  const handleReviewDirItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dirReviewTarget) return;
    try {
      await apiPost(`/api/partners-directory/${encodeURIComponent(dirReviewTarget.id)}/review`, dirReviewForm);
      notify(`Status ${dirReviewTarget.name} diperbarui ke ${dirReviewForm.status}.`, 'success');
      setDirReviewTarget(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui tinjauan mitra.', 'error');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/partners-directory/categories', newCategoryForm);
      notify('Kategori mitra baru berhasil ditambahkan.', 'success');
      setNewCategoryForm({ name: '', description: '', sortOrder: 20, showInMarquee: true });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambah kategori.', 'error');
    }
  };

  const handleToggleCategoryMarquee = async (cat: any) => {
    try {
      await apiPatch(`/api/partners-directory/categories/${encodeURIComponent(cat.id)}`, {
        showInMarquee: !Boolean(cat.show_in_marquee),
      });
      notify(`Kategori "${cat.name}" diperbarui.`, 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui kategori.', 'error');
    }
  };

  const openAccountDetail = async (acc: any) => {
    setSelectedAccount(acc);
    setActionNote('');
    setPortfolioDraft({
      portfolioVisible: Boolean(acc.portfolioVisible),
      portfolioSortOrder: Number(acc.portfolioSortOrder || 100),
      portfolioCategory: acc.portfolioCategory || acc.organizationType || '',
      cooperationFocus: acc.cooperationFocus || '',
      organizationProfile: acc.organizationProfile || '',
    });
    setAccountDocsLoading(true);
    try {
      const [docsRes, histRes] = await Promise.all([
        apiGet<{ documents: any[] }>(`/api/v49/partners/${encodeURIComponent(acc.id)}/documents`),
        apiGet<{ history: any[] }>(`/api/v49/partners/${encodeURIComponent(acc.id)}/history`),
      ]);
      setAccountDocs(docsRes.documents || []);
      setAccountHistory(histRes.history || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat detail dokumen & riwayat mitra.', 'error');
    } finally {
      setAccountDocsLoading(false);
    }
  };

  const handleLifecycleAction = async (
    action: 'tinjau' | 'perlu_perbaikan' | 'setujui' | 'tolak' | 'tangguhkan' | 'cabut' | 'aktifkan_kembali'
  ) => {
    if (!selectedAccount) return;
    if (['perlu_perbaikan', 'tolak', 'tangguhkan', 'cabut'].includes(action) && actionNote.trim().length < 5) {
      notify('Isi catatan alasan resmi minimal 5 karakter sebelum melanjutkan tindakan ini.', 'error');
      return;
    }
    try {
      const res = await apiPost<{ partner: any }>(
        `/api/v49/partners/${encodeURIComponent(selectedAccount.id)}/verify-action`,
        { action, note: actionNote.trim() }
      );
      notify(`Aksi tata kelola mitra (${action.replace(/_/g, ' ')}) berhasil dijalankan.`, 'success');
      if (res.partner) setSelectedAccount(res.partner);
      setActionNote('');
      await load();
      await openAccountDetail(res.partner || selectedAccount);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan aksi verifikasi mitra.', 'error');
    }
  };

  const handleReviewDoc = async (docId: string, reviewStatus: 'disetujui' | 'perlu_perbaikan' | 'ditolak') => {
    if (!selectedAccount) return;
    try {
      await apiPatch(`/api/v49/partners/${encodeURIComponent(selectedAccount.id)}/documents/${encodeURIComponent(docId)}/review`, {
        reviewStatus,
        reviewNote: docReviewNotes[docId] || '',
      });
      notify(`Status dokumen diperbarui ke ${reviewStatus}.`, 'success');
      await openAccountDetail(selectedAccount);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui status dokumen.', 'error');
    }
  };

  const handleSavePortfolio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAccount) return;
    try {
      const res = await apiPatch<{ partner: any }>(
        `/api/v49/partners/${encodeURIComponent(selectedAccount.id)}/portfolio`,
        portfolioDraft
      );
      notify('Pengaturan Portofolio Publik Mitra disimpan.', 'success');
      if (res.partner) setSelectedAccount(res.partner);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan portofolio mitra.', 'error');
    }
  };

  const handleUpdateProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProp) return;
    try {
      await apiPatch(`/api/v49/partners/${encodeURIComponent(selectedProp.id)}/status`, statusUpdate);
      notify('Status kerja sama mitra berhasil diperbarui.', 'success');
      setSelectedProp(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui kemitraan.', 'error');
    }
  };

  const handleRecordMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProp) return;
    try {
      await apiPost(`/api/v49/partners/${encodeURIComponent(selectedProp.id)}/meetings`, meetingForm);
      setMeetingForm({ date: '', agenda: '', summary: '' });
      notify('Catatan pertemuan kemitraan tersimpan.', 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan notulen.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Tata Kelola Portal Kemitraan &amp; Direktori Mitra DPBI</h1>
        <p className="text-xs text-slate-500">
          Pengelolaan kategori mitra &amp; komunitas terverifikasi (/mitra), marquee beranda, akun organisasi mitra eksternal, serta proposal MoU kerja sama.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => {
            setSelectedAccount(null);
            setTab('direktori');
          }}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold ${tab === 'direktori' ? 'bg-[#0B1F3A] text-white dark:bg-[#0284C7]' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}
        >
          Direktori Mitra &amp; Komunitas ({dirItems.length})
        </button>
        {!isKorwil && (
          <>
            <button
              type="button"
              onClick={() => {
                setSelectedAccount(null);
                setTab('proposal');
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold ${tab === 'proposal' ? 'bg-[#0B1F3A] text-white dark:bg-[#0284C7]' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}
            >
              Proposal &amp; MoU Kerja Sama ({proposals.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('akun')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold ${tab === 'akun' ? 'bg-[#0B1F3A] text-white dark:bg-[#0284C7]' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}
            >
              Akun Organisasi Mitra ({accounts.length})
            </button>
          </>
        )}
      </div>

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : tab === 'direktori' ? (
        <div className="space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-slate-600 dark:text-slate-300">
              {isKorwil
                ? 'Anda dapat mengajukan komunitas pelajar atau calon mitra di provinsi Anda. Publikasi sebagai Mitra Resmi membutuhkan verifikasi bukti kerja sama oleh tim Nasional.'
                : 'Kelola entri Mitra Resmi, Sponsor, Komunitas, dan Mitra Media yang tampil di /mitra serta Marquee beranda.'}
            </p>
            <button
              type="button"
              onClick={() => setDirFormOpen((p) => !p)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
            >
              <Plus className="w-4 h-4" /> {isKorwil ? 'Ajukan Komunitas / Calon Mitra' : 'Tambah Entri Mitra / Komunitas'}
            </button>
          </div>

          {dirFormOpen && (
            <GlassCard className="p-5 border-2 border-[#0284C7]/40 space-y-4">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {isKorwil ? 'Pengajuan Komunitas / Mitra Wilayah ke Nasional' : 'Tambah Entri Direktori Mitra & Komunitas'}
              </h2>
              <form onSubmit={handleCreateDirItem} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Nama Lembaga / Komunitas *</label>
                    <input
                      required
                      minLength={3}
                      value={dirForm.name}
                      onChange={(e) => setDirForm({ ...dirForm, name: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Kategori CMS *</label>
                    <select
                      value={dirForm.categorySlug}
                      onChange={(e) => setDirForm({ ...dirForm, categorySlug: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      {dirCategories.map((c) => (
                        <option key={String(c.slug)} value={String(c.slug)}>
                          {String(c.name)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Periode Kerja Sama</label>
                    <input
                      value={dirForm.cooperationPeriod}
                      onChange={(e) => setDirForm({ ...dirForm, cooperationPeriod: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Website / Tautan Resmi</label>
                    <input
                      value={dirForm.website}
                      onChange={(e) => setDirForm({ ...dirForm, website: e.target.value })}
                      placeholder="https://..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Program Terkait</label>
                    <input
                      value={dirForm.relatedPrograms}
                      onChange={(e) => setDirForm({ ...dirForm, relatedPrograms: e.target.value })}
                      placeholder="Contoh: Festival Pelajar Berbudaya"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Referensi / Nomor MoU (Wajib u/ Mitra Resmi)</label>
                    <input
                      value={dirForm.proofReference}
                      onChange={(e) => setDirForm({ ...dirForm, proofReference: e.target.value })}
                      placeholder="Nomor SK / MoU atau tautan arsip"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold mb-1">Deskripsi Publik Singkat</label>
                  <textarea
                    rows={2}
                    value={dirForm.description}
                    onChange={(e) => setDirForm({ ...dirForm, description: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                    <span className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                      {logoUploading ? 'Mengunggah Logo...' : 'Unggah Logo Resmi (PNG/JPG/WebP)'}
                    </span>
                    <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleUploadDirLogo} className="hidden" />
                  </label>
                  {dirForm.logoPreviewUrl && (
                    <img src={apiUrl(dirForm.logoPreviewUrl)} alt="Pratinjau logo" className="h-10 w-auto rounded border border-slate-200 p-0.5 bg-white" />
                  )}
                  {isNationalReviewer && (
                    <select
                      value={dirForm.cooperationStatus}
                      onChange={(e) => setDirForm({ ...dirForm, cooperationStatus: e.target.value })}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-semibold"
                    >
                      <option value="draf">Simpan sebagai Draf</option>
                      <option value="diajukan">Diajukan</option>
                      <option value="disetujui">Disetujui</option>
                      <option value="dipublikasikan">Langsung Publikasikan</option>
                    </select>
                  )}
                  <label className="inline-flex items-center gap-1.5 font-semibold">
                    <input
                      type="checkbox"
                      checked={dirForm.showInMarquee}
                      onChange={(e) => setDirForm({ ...dirForm, showInMarquee: e.target.checked })}
                    />
                    <span>Tampilkan di Marquee</span>
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setDirFormOpen(false)} className="px-4 py-2 rounded-xl border font-semibold">
                    Batal
                  </button>
                  <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                    Simpan &amp; Ajukan
                  </button>
                </div>
              </form>
            </GlassCard>
          )}

          {/* Directory Entries List */}
          <GlassCard className="p-5 divide-y divide-slate-200/70 dark:divide-slate-800">
            {dirItems.length === 0 ? (
              <EmptyState title="Belum ada entri direktori mitra & komunitas" description="Tambahkan mitra atau komunitas untuk ditampilkan di portal publik /mitra." />
            ) : (
              dirItems.map((item) => (
                <div key={item.id} className="py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    {item.logoPreviewUrl && (
                      <img
                        src={apiUrl(item.logoPreviewUrl)}
                        alt={item.name}
                        className="w-12 h-12 rounded-lg object-contain border border-slate-200 dark:border-slate-700 bg-white p-1 shrink-0"
                      />
                    )}
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-slate-900 dark:text-white text-sm">{item.name}</span>
                        <Badge tone="sky">{item.categoryName}</Badge>
                        <Badge tone={item.cooperationStatus === 'dipublikasikan' ? 'emerald' : 'neutral'}>{item.cooperationStatus}</Badge>
                        {item.isVerifiedOfficial && <Badge tone="emerald">Mitra Resmi Terverifikasi</Badge>}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Periode: {item.cooperationPeriod || '—'} · Pengaju: {item.submittedByName || 'Sistem'}
                        {item.proofReference ? ` · Bukti: ${item.proofReference}` : ''}
                      </p>
                      {item.description && <p className="text-slate-600 dark:text-slate-300 line-clamp-1">{item.description}</p>}
                    </div>
                  </div>
                  {isNationalReviewer && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setDirReviewTarget(item);
                          setDirReviewForm({
                            status: item.cooperationStatus === 'dipublikasikan' ? 'dipublikasikan' : 'dipublikasikan',
                            note: item.reviewNote || '',
                            proofReference: item.proofReference || '',
                          });
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                      >
                        Tinjau &amp; Publikasikan
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </GlassCard>

          {/* National-only CMS Categories Manager */}
          {isNationalReviewer && (
            <GlassCard className="p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Kategori Mitra CMS (Dinamis)</h2>
                <p className="text-[11px] text-slate-500">
                  Kategori di bawah ini langsung membentuk tab dan kelompok tampilan pada halaman publik /mitra.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {dirCategories.map((cat) => (
                  <div key={String(cat.id)} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">{String(cat.name)}</span>
                      <span className="font-mono text-[10px] text-[#0284C7]">{String(cat.slug)}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 line-clamp-2">{String(cat.description || '—')}</p>
                    <button
                      type="button"
                      onClick={() => handleToggleCategoryMarquee(cat)}
                      className="text-[11px] font-semibold text-[#0284C7] hover:underline"
                    >
                      {cat.show_in_marquee ? 'Tampil di Marquee (Klik untuk sembunyikan)' : 'Disembunyikan di Marquee'}
                    </button>
                  </div>
                ))}
              </div>
              <form onSubmit={handleCreateCategory} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <input
                  required
                  placeholder="Nama Kategori Baru (mis. Mitra Pendidikan)"
                  value={newCategoryForm.name}
                  onChange={(e) => setNewCategoryForm({ ...newCategoryForm, name: e.target.value })}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <input
                  placeholder="Deskripsi singkat kategori..."
                  value={newCategoryForm.description}
                  onChange={(e) => setNewCategoryForm({ ...newCategoryForm, description: e.target.value })}
                  className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <button type="submit" className="px-4 py-2 rounded-xl bg-[#0B1F3A] dark:bg-[#0284C7] text-white font-semibold">
                  + Tambah Kategori
                </button>
              </form>
            </GlassCard>
          )}
        </div>
      ) : tab === 'proposal' ? (
        <GlassCard className="p-5 divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
          {proposals.length === 0 ? (
            <EmptyState title="Belum ada proposal kemitraan" description="Proposal dari portal mitra eksternal akan muncul di sini." />
          ) : (
            proposals.map((p) => (
              <div key={p.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-bold text-[#0284C7]">{p.trackingCode}</span>
                    <Badge tone={statusBadgeTone(p.status)}>{p.status}</Badge>
                    {p.isExpiringSoon && <Badge tone="amber">Segera Berakhir</Badge>}
                    {p.isExpired && <Badge tone="rose">Kedaluwarsa</Badge>}
                  </div>
                  <p className="font-bold text-slate-900 dark:text-white">{p.title} — {p.organizationName}</p>
                  <p className="text-[11px] text-slate-500">PIC DPBI: {p.picName || 'Belum ditetapkan'} · Berlaku s.d. {p.validUntil || '—'}</p>
                </div>
                <div className="flex flex-wrap gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProp(p);
                      setStatusUpdate({
                        status: p.status || 'aktif',
                        validFrom: p.validFrom || '',
                        validUntil: p.validUntil || '',
                        picName: p.picName || '',
                        decisionNote: p.decisionNote || '',
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                  >
                    Kelola Alur &amp; Notulen
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiPost(`/api/v49/partners/${encodeURIComponent(p.id)}/remind-expiry`, {});
                      notify('Email pengingat masa berlaku kemitraan terkirim.', 'success');
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    Kirim Pengingat Masa Berlaku
                  </button>
                </div>
              </div>
            ))
          )}
        </GlassCard>
      ) : selectedAccount ? (
        <div className="space-y-4 text-xs">
          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <button
                  type="button"
                  onClick={() => setSelectedAccount(null)}
                  className="text-xs font-semibold text-[#0284C7] hover:underline mb-1 inline-block"
                >
                  ← Kembali ke Daftar Akun Organisasi Mitra
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">{selectedAccount.organizationName}</h2>
                  <Badge tone={statusBadgeTone(selectedAccount.status)}>{selectedAccount.status}</Badge>
                  {selectedAccount.registrationCode && (
                    <span className="font-mono font-bold text-[#0284C7]">{selectedAccount.registrationCode}</span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {selectedAccount.organizationType} · {selectedAccount.provinceName || 'Nasional'} {selectedAccount.regency ? `(${selectedAccount.regency})` : ''} · PIC: {selectedAccount.picName} ({selectedAccount.picTitle || 'PIC'}) · {selectedAccount.email} · {selectedAccount.picPhone}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <p className="font-bold text-slate-900 dark:text-white">Keputusan Verifikasi &amp; Siklus Akun (7 Aksi)</p>
                <textarea
                  rows={2}
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  placeholder="Catatan/alasan resmi (wajib min. 5 karakter untuk Perlu Perbaikan, Tolak, Tangguhkan, Cabut)..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => handleLifecycleAction('tinjau')} className="px-3 py-1.5 rounded-lg border border-sky-300 text-sky-700 dark:text-sky-300 font-semibold">
                    Tandai Sedang Ditinjau
                  </button>
                  <button type="button" onClick={() => handleLifecycleAction('perlu_perbaikan')} className="px-3 py-1.5 rounded-lg border border-amber-300 text-amber-700 font-semibold">
                    Minta Perbaikan
                  </button>
                  <button type="button" onClick={() => handleLifecycleAction('setujui')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold">
                    Setujui &amp; Aktifkan
                  </button>
                  <button type="button" onClick={() => handleLifecycleAction('tolak')} className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-600 font-semibold">
                    Tolak
                  </button>
                  <button type="button" onClick={() => handleLifecycleAction('tangguhkan')} className="px-3 py-1.5 rounded-lg border border-amber-400 text-amber-800 font-semibold">
                    Tangguhkan
                  </button>
                  <button type="button" onClick={() => handleLifecycleAction('cabut')} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold">
                    Cabut Akses
                  </button>
                  <button type="button" onClick={() => handleLifecycleAction('aktifkan_kembali')} className="px-3 py-1.5 rounded-lg border border-emerald-400 text-emerald-700 font-semibold">
                    Aktifkan Kembali
                  </button>
                </div>
                {(selectedAccount.verificationNote || selectedAccount.suspendedReason || selectedAccount.revokedReason) && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    Catatan aktif: {selectedAccount.revokedReason || selectedAccount.suspendedReason || selectedAccount.verificationNote}
                  </p>
                )}
              </div>

              <form onSubmit={handleSavePortfolio} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <p className="font-bold text-slate-900 dark:text-white">Tampilan Portofolio Mitra Resmi (Beranda Publik)</p>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 font-semibold">
                    <input
                      type="checkbox"
                      checked={portfolioDraft.portfolioVisible}
                      onChange={(e) => setPortfolioDraft({ ...portfolioDraft, portfolioVisible: e.target.checked })}
                    />
                    <span>Tampilkan di Karosel Mitra Beranda Publik</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <span>Urutan:</span>
                    <input
                      type="number"
                      min={1}
                      max={9999}
                      value={portfolioDraft.portfolioSortOrder}
                      onChange={(e) => setPortfolioDraft({ ...portfolioDraft, portfolioSortOrder: Number(e.target.value) || 100 })}
                      className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    placeholder="Kategori Portofolio"
                    value={portfolioDraft.portfolioCategory}
                    onChange={(e) => setPortfolioDraft({ ...portfolioDraft, portfolioCategory: e.target.value })}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                  />
                  <input
                    placeholder="Fokus Kerja Sama"
                    value={portfolioDraft.cooperationFocus}
                    onChange={(e) => setPortfolioDraft({ ...portfolioDraft, cooperationFocus: e.target.value })}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                  />
                </div>
                <textarea
                  rows={2}
                  placeholder="Profil ringkas organisasi untuk publik..."
                  value={portfolioDraft.organizationProfile}
                  onChange={(e) => setPortfolioDraft({ ...portfolioDraft, organizationProfile: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                />
                <button type="submit" className="px-3.5 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold">
                  Simpan Pengaturan Portofolio
                </button>
              </form>
            </div>
          </GlassCard>

          <GlassCard className="p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Berkas &amp; Legalitas Organisasi Mitra ({accountDocs.length})</h3>
            {accountDocsLoading ? (
              <LoadingSkeleton rows={3} />
            ) : accountDocs.length === 0 ? (
              <EmptyState title="Belum ada dokumen terunggah" description="Mitra belum mengunggah dokumen legalitas atau profil tambahan." />
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                {accountDocs.map((doc) => (
                  <div key={doc.id} className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={statusBadgeTone(doc.reviewStatus)}>{doc.reviewStatus}</Badge>
                        <Badge tone="neutral">{doc.docType} · v{doc.versionNumber}</Badge>
                        {doc.isExpired && <Badge tone="rose">Kedaluwarsa ({doc.expiresAt})</Badge>}
                        {doc.isExpiringSoon && <Badge tone="amber">Segera Habis ({doc.expiresAt})</Badge>}
                      </div>
                      <p className="font-bold text-slate-900 dark:text-white">{doc.title} ({doc.fileName})</p>
                      <a href={apiUrl(`/api/v49/partners/files/${doc.fileId}?download=1`)} className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline">
                        <Download className="w-3 h-3" /> Unduh / Periksa Berkas
                      </a>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        placeholder="Catatan pemeriksaan..."
                        value={docReviewNotes[doc.id] ?? doc.reviewNote ?? ''}
                        onChange={(e) => setDocReviewNotes({ ...docReviewNotes, [doc.id]: e.target.value })}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1"
                      />
                      <button type="button" onClick={() => handleReviewDoc(doc.id, 'disetujui')} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold">
                        Sah
                      </button>
                      <button type="button" onClick={() => handleReviewDoc(doc.id, 'perlu_perbaikan')} className="px-2.5 py-1 rounded-lg border border-amber-300 text-amber-700 font-semibold">
                        Perlu Perbaikan
                      </button>
                      <button type="button" onClick={() => handleReviewDoc(doc.id, 'ditolak')} className="px-2.5 py-1 rounded-lg border border-rose-300 text-rose-600 font-semibold">
                        Tolak
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Riwayat Audit Verifikasi Mitra ({accountHistory.length})</h3>
            {accountHistory.length === 0 ? (
              <p className="text-slate-500">Belum ada riwayat verifikasi tercatat.</p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                {accountHistory.map((h) => (
                  <div key={h.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">
                        {h.action.replace(/_/g, ' ').toUpperCase()} ({h.fromStatus || '—'} → {h.toStatus})
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">{h.note}</p>
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0">
                      {h.actorName} · {formatEditorialWib(h.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      ) : (
        <GlassCard className="p-5 divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
          {accounts.length === 0 ? (
            <EmptyState title="Belum ada akun organisasi mitra" description="Akun mitra yang mendaftar di /mitra/daftar akan tampil di sini." />
          ) : (
            accounts.map((acc) => (
              <div key={acc.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={statusBadgeTone(acc.status || acc.verificationStatus)}>{acc.status || acc.verificationStatus}</Badge>
                    {acc.portfolioVisible && <Badge tone="sky">Portofolio Publik</Badge>}
                    {acc.registrationCode && <span className="font-mono font-bold text-[#0284C7]">{acc.registrationCode}</span>}
                    <span className="font-bold text-slate-900 dark:text-white">{acc.organizationName}</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {acc.organizationType} · {acc.provinceName || 'Nasional'} · PIC: {acc.picName} ({acc.email})
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openAccountDetail(acc)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                  >
                    Buka Tata Kelola &amp; Berkas
                  </button>
                </div>
              </div>
            ))
          )}
        </GlassCard>
      )}

      <Modal open={Boolean(dirReviewTarget)} onClose={() => setDirReviewTarget(null)} title={`Tinjau & Publikasikan — ${dirReviewTarget?.name || ''}`} maxWidth="max-w-lg">
        {dirReviewTarget && (
          <form onSubmit={handleReviewDirItem} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">Keputusan Status</label>
              <select
                value={dirReviewForm.status}
                onChange={(e) => setDirReviewForm({ ...dirReviewForm, status: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="ditinjau">Sedang Ditinjau</option>
                <option value="disetujui">Disetujui</option>
                <option value="dipublikasikan">Publikasikan ke Portal /mitra</option>
                <option value="berakhir">Berakhir</option>
                <option value="diarsipkan">Arsipkan</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Referensi Bukti / Nomor MoU (Wajib untuk Mitra Resmi)</label>
              <input
                value={dirReviewForm.proofReference}
                onChange={(e) => setDirReviewForm({ ...dirReviewForm, proofReference: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Catatan Tinjauan</label>
              <textarea
                rows={2}
                value={dirReviewForm.note}
                onChange={(e) => setDirReviewForm({ ...dirReviewForm, note: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDirReviewTarget(null)} className="px-4 py-2 rounded-xl border font-semibold">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                Simpan Keputusan
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(selectedProp)} onClose={() => setSelectedProp(null)} title="Kelola Kerja Sama & Notulen Mitra" maxWidth="max-w-2xl">
        {selectedProp && (
          <div className="space-y-4 text-xs">
            <form onSubmit={handleUpdateProposal} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold mb-1">Tahap Alur Kerja Sama</label>
                  <select value={statusUpdate.status} onChange={(e) => setStatusUpdate({ ...statusUpdate, status: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                    {['draf', 'diajukan', 'verifikasi', 'ditinjau', 'revisi', 'disetujui', 'ditolak', 'aktif', 'dalam_evaluasi', 'selesai', 'berakhir'].map((st) => (
                      <option key={st} value={st}>
                        {st.replace(/_/g, ' ').toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">PIC DPBI Penanggung Jawab</label>
                  <input value={statusUpdate.picName} onChange={(e) => setStatusUpdate({ ...statusUpdate, picName: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Mulai Berlaku</label>
                  <input type="date" value={statusUpdate.validFrom} onChange={(e) => setStatusUpdate({ ...statusUpdate, validFrom: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Berlaku Hingga</label>
                  <input type="date" value={statusUpdate.validUntil} onChange={(e) => setStatusUpdate({ ...statusUpdate, validUntil: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                </div>
              </div>
              <textarea rows={2} value={statusUpdate.decisionNote} onChange={(e) => setStatusUpdate({ ...statusUpdate, decisionNote: e.target.value })} placeholder="Catatan perkembangan / keputusan..." className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Simpan Status Kemitraan</button>
            </form>

            <form onSubmit={handleRecordMeeting} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <p className="font-bold">Catat Notulen Pertemuan Baru</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input type="date" value={meetingForm.date} onChange={(e) => setMeetingForm({ ...meetingForm, date: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                <input required minLength={3} placeholder="Agenda Pertemuan" value={meetingForm.agenda} onChange={(e) => setMeetingForm({ ...meetingForm, agenda: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              </div>
              <textarea required minLength={5} rows={2} placeholder="Ringkasan hasil / komitmen pertemuan..." value={meetingForm.summary} onChange={(e) => setMeetingForm({ ...meetingForm, summary: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              <button type="submit" className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">+ Catat Notulen Pertemuan</button>
            </form>
          </div>
        )}
      </Modal>
    </div>
  );
}
