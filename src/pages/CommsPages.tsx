import React, { useEffect, useState } from 'react';
import {
  Archive,
  Bell,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  History,
  Image as ImageIcon,
  Megaphone,
  Pin,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, apiPostFormData } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import {
  FormActionFooter,
  InlineLeaveGuardBanner,
  PageShellHeader,
  useUnsavedChangesGuard,
} from '../components/ui/PageScaffold';
import { ConfirmDialog, Modal } from '../components/ui/Overlay';
import { EmptyState, GlassCard, LoadingSkeleton, StatusIndicator } from '../components/ui/Primitives';
import { INDONESIA_PROVINCES, PROVINCE_BY_CODE } from '../lib/provinces';
import { formatTanggalIndonesia, ROLE_LABELS } from '../lib/rbac';
import { AutosaveBadge, DraftRecoveryAndConflictBanner, useWorkDraft } from '../components/AutosaveStatus';
import type { NotificationRecord, RoleCode, TaskRecord } from '../lib/types';

const TARGETABLE_ROLES: RoleCode[] = [
  'pengurus_nasional',
  'sekretariat_nasional',
  'koordinator_wilayah',
  'duta',
  'alumni',
];

const ANNOUNCEMENT_CATEGORIES = ['Umum', 'Program', 'Keanggotaan', 'Kegiatan', 'Kebijakan', 'Darurat'];

interface AnnouncementHistoryRow {
  id: string;
  action: string;
  status_after: string;
  actor_name: string;
  note: string;
  created_at: string;
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AnnouncementsPage({ mode = 'list', id }: { mode?: 'list' | 'create' | 'detail' | 'edit'; id?: string }) {
  const { user, can, notify, navigate } = useAuth();
  const [items, setItems] = useState<Record<string, unknown>[]>([]);
  const [detailItem, setDetailItem] = useState<Record<string, unknown> | null>(null);
  const [historyRows, setHistoryRows] = useState<AnnouncementHistoryRow[]>([]);
  const [scopeTab, setScopeTab] = useState<'semua' | 'nasional' | 'wilayah' | 'angkatan'>('semua');
  const [statusTab, setStatusTab] = useState<'semua' | 'terbit' | 'draft' | 'terjadwal' | 'arsip'>('semua');
  const [categoryFilter, setCategoryFilter] = useState<string>('semua');
  const [priorityFilter, setPriorityFilter] = useState<string>('semua');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<'image' | 'attachment' | null>(null);
  const [dirty, setDirty] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [historyModalItem, setHistoryModalItem] = useState<{ id: string; title: string } | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<null | { type: 'delete' | 'archive'; id: string; title: string }>(null);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const isFormMode = mode === 'create' || mode === 'edit';
  const {
    confirmLeaveOpen: annLeaveOpen,
    guardAction: guardAnnLeave,
    confirmLeave: confirmAnnLeave,
    cancelLeave: cancelAnnLeave,
  } = useUnsavedChangesGuard(isFormMode && dirty);

  const isKorwil = user?.role === 'koordinator_wilayah';
  const emptyForm = {
    title: '',
    slug: '',
    body: '',
    category: 'Umum',
    scope: isKorwil ? 'wilayah' : 'nasional',
    provinceCode: isKorwil ? (user?.provinceCode || '') : '',
    priority: 'normal',
    status: 'terbit' as 'terbit' | 'terjadwal' | 'draft' | 'arsip',
    scheduledAtLocal: '',
    expiresAtLocal: '',
    isPinned: false,
    pinExpiresAtLocal: '',
    isPublic: false,
    roleTargets: [] as RoleCode[],
    sendEmail: false,
    imageFileId: '',
    imageUrl: '',
    attachmentFileId: '',
    attachmentFileName: '',
  };
  const [form, setForm] = useState(emptyForm);

  const updateAnnForm = (patch: Partial<typeof form>) => {
    setDirty(true);
    setForm((prev) => ({ ...prev, ...patch }));
  };
  const annDraft = useWorkDraft('pengumuman', id || 'baru', form, {
    enabled: isFormMode,
    dirty,
    onApplyServerDraft: (d) => {
      setForm((prev) => ({ ...prev, ...d }));
      setDirty(true);
    },
  });
  const canPublishPublic = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(
    user?.role || ''
  );
  const canManage = can('pengumuman', 'create') || can('pengumuman', 'edit');
  const canDeleteAnn =
    can('pengumuman', 'delete') ||
    ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user?.role || '');

  const load = async () => {
    setLoading(true);
    try {
      if ((mode === 'detail' || mode === 'edit') && id) {
        const res = await apiGet<{ announcement: Record<string, unknown>; history: AnnouncementHistoryRow[] }>(
          `/api/announcements/${encodeURIComponent(id)}`
        );
        const a = res.announcement;
        setDetailItem(a);
        setHistoryRows(res.history || []);
        if (mode === 'edit') {
          let parsedRoles: RoleCode[] = [];
          try {
            if (a.role_targets_json) parsedRoles = JSON.parse(String(a.role_targets_json));
          } catch {
            parsedRoles = [];
          }
          setForm({
            title: String(a.title || ''),
            slug: String(a.slug || ''),
            body: String(a.body || ''),
            category: String(a.category || 'Umum'),
            scope: String(a.scope || 'nasional'),
            provinceCode: a.province_code ? String(a.province_code) : '',
            priority: String(a.priority || 'normal'),
            status: (String(a.status || 'terbit') as typeof emptyForm.status),
            scheduledAtLocal: toDatetimeLocalValue(a.scheduled_at ? String(a.scheduled_at) : null),
            expiresAtLocal: toDatetimeLocalValue(a.expires_at ? String(a.expires_at) : null),
            isPinned: Boolean(a.is_pinned),
            pinExpiresAtLocal: toDatetimeLocalValue(a.pin_expires_at ? String(a.pin_expires_at) : null),
            isPublic: Boolean(a.is_public),
            roleTargets: Array.isArray(parsedRoles) ? parsedRoles : [],
            sendEmail: Boolean(a.send_email),
            imageFileId: a.image_file_id ? String(a.image_file_id) : '',
            imageUrl: a.image_url ? String(a.image_url) : '',
            attachmentFileId: a.attachment_file_id ? String(a.attachment_file_id) : '',
            attachmentFileName: a.attachment_file_name ? String(a.attachment_file_name) : '',
          });
          setDirty(false);
        }
      } else {
        const res = await apiGet<{ announcements: Record<string, unknown>[] }>('/api/announcements');
        setItems(res.announcements || []);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat pengumuman.', 'error');
      if (mode === 'detail' || mode === 'edit') {
        setDetailItem(null);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'create') {
      setForm(emptyForm);
      setDirty(false);
      setLoading(false);
      return;
    }
    load();
  }, [mode, id]);

  const handleUploadAsset = async (kind: 'image' | 'attachment', file: File) => {
    setUploadingKind(kind);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', kind);
      const res = await apiPostFormData<{ ok: boolean; fileId: string; fileName: string; url: string }>(
        '/api/announcements/upload',
        fd
      );
      if (kind === 'image') {
        updateAnnForm({ imageFileId: res.fileId, imageUrl: res.url });
        notify('Gambar sampul pengumuman berhasil diunggah.', 'success');
      } else {
        updateAnnForm({ attachmentFileId: res.fileId, attachmentFileName: res.fileName });
        notify(`Lampiran "${res.fileName}" berhasil diunggah.`, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah berkas pengumuman.', 'error');
    } finally {
      setUploadingKind(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.status === 'terjadwal' && !form.scheduledAtLocal) {
      notify('Pilih tanggal dan waktu publikasi untuk pengumuman terjadwal.', 'warning');
      return;
    }
    setSaving(true);
    try {
      const scheduledIso = form.scheduledAtLocal ? new Date(form.scheduledAtLocal).toISOString() : null;
      const expiresIso = form.expiresAtLocal ? new Date(form.expiresAtLocal).toISOString() : null;
      const payload = {
        title: form.title,
        slug: form.slug.trim() || undefined,
        body: form.body,
        category: form.category,
        scope: form.scope,
        provinceCode: form.scope === 'wilayah' && form.provinceCode ? form.provinceCode : null,
        priority: form.priority,
        status: form.status,
        scheduledAt: form.status === 'terjadwal' ? scheduledIso : null,
        expiresAt: expiresIso,
        isPinned: form.isPinned,
        pinExpiresAt: form.isPinned && form.pinExpiresAtLocal ? new Date(form.pinExpiresAtLocal).toISOString() : null,
        isPublic: form.isPublic,
        roleTargets: form.roleTargets,
        sendEmail: form.sendEmail,
        imageFileId: form.imageFileId || null,
        attachmentFileId: form.attachmentFileId || null,
        attachmentFileName: form.attachmentFileName || null,
      };
      if (mode === 'edit' && id) {
        const res = await apiPatch<{ ok: boolean; notifiedCount?: number }>(`/api/announcements/${encodeURIComponent(id)}`, payload);
        await annDraft.clearServerDraft();
        notify(
          res.notifiedCount
            ? `Perubahan pengumuman disimpan & notifikasi dikirim ke ${res.notifiedCount} pengguna.`
            : 'Perubahan pengumuman berhasil disimpan.',
          'success'
        );
        setDirty(false);
        navigate(`/pengumuman/detail/${encodeURIComponent(id)}`);
      } else {
        const res = await apiPost<{ ok: boolean; id?: string; notifiedCount?: number }>('/api/announcements', payload);
        await annDraft.clearServerDraft();
        notify(
          form.status === 'terjadwal'
            ? 'Pengumuman dijadwalkan untuk terbit otomatis sesuai waktu WIB.'
            : form.status === 'draft'
            ? 'Pengumuman disimpan sebagai draft.'
            : res.notifiedCount
            ? `Pengumuman diterbitkan & notifikasi dikirim ke ${res.notifiedCount} pengguna.`
            : 'Pengumuman diterbitkan.',
          'success'
        );
        setDirty(false);
        setForm(emptyForm);
        navigate('/pengumuman');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan pengumuman.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const togglePublic = async (annId: string, currentlyPublic: boolean) => {
    try {
      await apiPatch(`/api/announcements/${annId}`, { isPublic: !currentlyPublic });
      notify(
        !currentlyPublic ? 'Pengumuman ditampilkan di Website Publik DPBI.' : 'Pengumuman ditarik ke lingkup internal saja.',
        'success'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah visibilitas publik.', 'error');
    }
  };

  const openHistoryModal = async (annId: string, title: string) => {
    setHistoryModalItem({ id: annId, title });
    try {
      const res = await apiGet<{ history: AnnouncementHistoryRow[] }>(`/api/announcements/${encodeURIComponent(annId)}/history`);
      setHistoryRows(res.history || []);
    } catch {
      setHistoryRows([]);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmTarget) return;
    setSaving(true);
    try {
      if (confirmTarget.type === 'delete') {
        await apiDelete(`/api/announcements/${encodeURIComponent(confirmTarget.id)}`);
        notify('Pengumuman berhasil dihapus.', 'success');
        setConfirmTarget(null);
        if (mode === 'detail' || mode === 'edit') {
          navigate('/pengumuman');
        } else {
          load();
        }
      } else {
        await apiPatch(`/api/announcements/${encodeURIComponent(confirmTarget.id)}`, { status: 'arsip', isPublic: false });
        notify('Pengumuman diarsipkan.', 'success');
        setConfirmTarget(null);
        load();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses tindakan pengumuman.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;

  if (mode === 'detail') {
    if (!detailItem) {
      return (
        <EmptyState
          title="Pengumuman tidak ditemukan"
          description="Data pengumuman tidak tersedia atau Anda tidak memiliki akses."
          actionLabel="Kembali ke Pusat Pengumuman"
          onAction={() => navigate('/pengumuman')}
        />
      );
    }
    const prio = String(detailItem.priority || 'normal');
    const isPub = Boolean(detailItem.is_public);
    const annStatus = String(detailItem.status || 'terbit');
    let targetRoles: string[] = [];
    try {
      if (detailItem.role_targets_json) targetRoles = JSON.parse(String(detailItem.role_targets_json));
    } catch {
      targetRoles = [];
    }
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Pusat Pengumuman', onClick: () => navigate('/pengumuman') },
            { label: 'Detail Pengumuman' },
          ]}
          title={String(detailItem.title)}
          description={`Kategori ${String(detailItem.category || 'Umum')} · Lingkup ${String(detailItem.scope || 'nasional').toUpperCase()}`}
          onBack={() => navigate('/pengumuman')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {can('pengumuman', 'edit') && (
                <button
                  type="button"
                  onClick={() => navigate(`/pengumuman/${encodeURIComponent(String(detailItem.id))}/ubah`)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Ubah
                </button>
              )}
              {annStatus !== 'arsip' && can('pengumuman', 'edit') && (
                <button
                  type="button"
                  onClick={() => setConfirmTarget({ type: 'archive', id: String(detailItem.id), title: String(detailItem.title) })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs font-semibold"
                >
                  <Archive className="w-3.5 h-3.5" /> Arsipkan
                </button>
              )}
              {canDeleteAnn && (
                <button
                  type="button"
                  onClick={() => setConfirmTarget({ type: 'delete', id: String(detailItem.id), title: String(detailItem.title) })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-600 text-xs font-semibold"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Hapus
                </button>
              )}
            </div>
          }
        />

        <GlassCard className="p-6 space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <StatusIndicator status={annStatus} />
            <span className="px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-semibold">
              {String(detailItem.category || 'Umum')}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-md font-semibold ${
                prio === 'darurat'
                  ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                  : prio === 'penting'
                  ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                  : 'bg-sky-50 dark:bg-sky-950/40 text-[#0284C7]'
              }`}
            >
              Prioritas {prio}
            </span>
            {Boolean(detailItem.province_code) && (
              <span className="px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">
                Wilayah: {PROVINCE_BY_CODE.get(String(detailItem.province_code))?.name || String(detailItem.province_code)}
              </span>
            )}
            {isPub && (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                <Globe className="w-3.5 h-3.5" /> Tampil di Portal Publik
              </span>
            )}
          </div>

          {Boolean(detailItem.image_url) && (
            <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 max-h-96 bg-slate-100 dark:bg-slate-900">
              <img
                src={String(detailItem.image_url)}
                alt={String(detailItem.title)}
                className="w-full max-h-96 object-cover"
              />
            </div>
          )}

          <div className="prose prose-sm dark:prose-invert max-w-none whitespace-pre-line text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
            {String(detailItem.body)}
          </div>

          {Boolean(detailItem.attachment_file_id) && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs">
                <FileText className="w-5 h-5 text-[#0284C7]" />
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {String(detailItem.attachment_file_name || 'Lampiran Pengumuman')}
                  </p>
                  <p className="text-slate-500">Dokumen lampiran resmi pengumuman</p>
                </div>
              </div>
              <a
                href={`/api/files/${encodeURIComponent(String(detailItem.attachment_file_id))}/download`}
                download={String(detailItem.attachment_file_name || 'lampiran')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" /> Unduh Lampiran
              </a>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500">
            <div>
              <p>Penerbit: <strong className="text-slate-800 dark:text-slate-200">{String(detailItem.author_name)}</strong></p>
              <p>Tanggal Terbit: {formatTanggalIndonesia(String(detailItem.published_at), true)}</p>
              {Boolean(detailItem.scheduled_at) && <p>Jadwal Tayang: {formatTanggalIndonesia(String(detailItem.scheduled_at), true)}</p>}
            </div>
            <div>
              <p>
                Target Role:{' '}
                {targetRoles.length > 0
                  ? targetRoles.map((r) => ROLE_LABELS[r as RoleCode] || r).join(', ')
                  : 'Semua Peran Aktif'}
              </p>
              {isPub && annStatus === 'terbit' && (
                <button
                  type="button"
                  onClick={() => navigate(`/pengumuman/${encodeURIComponent(String(detailItem.slug || detailItem.id))}`)}
                  className="mt-1 inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Lihat Versi Portal Publik
                </button>
              )}
            </div>
          </div>
        </GlassCard>

        <GlassCard className="p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <History className="w-4 h-4 text-[#0284C7]" /> Riwayat Perubahan &amp; Publikasi
          </h2>
          {historyRows.length === 0 ? (
            <p className="text-xs text-slate-500">Belum ada catatan riwayat perubahan.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {historyRows.map((h) => (
                <div key={h.id} className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {h.action.replace(/_/g, ' ')} · Status: {h.status_after}
                    </p>
                    <p className="text-slate-500">
                      Oleh {h.actor_name}{h.note ? ` — ${h.note}` : ''}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">{formatTanggalIndonesia(h.created_at, true)}</span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <ConfirmDialog
          open={Boolean(confirmTarget)}
          title={confirmTarget?.type === 'delete' ? `Hapus "${confirmTarget?.title}"?` : `Arsipkan "${confirmTarget?.title}"?`}
          message={
            confirmTarget?.type === 'delete'
              ? 'Pengumuman beserta riwayatnya akan dihapus permanen.'
              : 'Pengumuman akan ditarik ke arsip dan tidak tampil lagi di portal publik.'
          }
          danger={confirmTarget?.type === 'delete'}
          loading={saving}
          confirmLabel={confirmTarget?.type === 'delete' ? 'Ya, Hapus' : 'Ya, Arsipkan'}
          onCancel={() => setConfirmTarget(null)}
          onConfirm={handleConfirmAction}
        />
      </div>
    );
  }

  if (mode === 'create' || mode === 'edit') {
    const cancelDest = mode === 'edit' && id ? `/pengumuman/detail/${encodeURIComponent(id)}` : '/pengumuman';
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Pusat Pengumuman', onClick: () => guardAnnLeave(() => navigate('/pengumuman')) },
            { label: mode === 'edit' ? 'Ubah Pengumuman' : 'Buat Pengumuman Baru' },
          ]}
          title={mode === 'edit' ? 'Ubah Pengumuman Resmi' : 'Terbitkan Pengumuman Baru'}
          description="Atur kategori, lingkup distribusi, lampiran/sampul gambar, target role notifikasi, dan jadwal tayang WIB."
          onBack={() => guardAnnLeave(() => navigate(cancelDest))}
          hasUnsavedChanges={dirty}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <AutosaveBadge status={annDraft.status} lastSavedAt={annDraft.lastSavedAt} />
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
              >
                <Eye className="w-3.5 h-3.5" /> Pratinjau
              </button>
            </div>
          }
        />
        <DraftRecoveryAndConflictBanner
          serverDraft={annDraft.serverDraft}
          conflictInfo={annDraft.conflictInfo}
          onRecover={annDraft.recoverServerDraft}
          onDismiss={annDraft.dismissServerDraft}
          onReloadLatest={annDraft.reloadLatestAfterConflict}
          onForceOverwrite={annDraft.forceSaveDraft}
        />
        <InlineLeaveGuardBanner
          open={annLeaveOpen}
          onContinueEditing={cancelAnnLeave}
          onDiscard={() => {
            setDirty(false);
            confirmAnnLeave();
          }}
        />
        <GlassCard className="p-5 sm:p-6">
          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block font-semibold mb-1">Judul Pengumuman *</label>
                <input
                  required
                  value={form.title}
                  onChange={(e) => updateAnnForm({ title: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Kategori</label>
                <select
                  value={form.category}
                  onChange={(e) => updateAnnForm({ category: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  {ANNOUNCEMENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Lingkup</label>
                <select
                  value={isKorwil ? 'wilayah' : form.scope}
                  disabled={isKorwil}
                  onChange={(e) => updateAnnForm({ scope: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-65"
                >
                  {!isKorwil && <option value="nasional">Nasional</option>}
                  <option value="wilayah">Wilayah</option>
                  {!isKorwil && <option value="angkatan">Angkatan</option>}
                </select>
                {isKorwil && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Lingkup pengumuman Korwil otomatis terkunci ke wilayah provinsi tugas Anda.
                  </p>
                )}
              </div>
              <div>
                <label className="block font-semibold mb-1">Prioritas</label>
                <select
                  value={form.priority}
                  onChange={(e) => updateAnnForm({ priority: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="normal">Normal</option>
                  <option value="penting">Penting</option>
                  <option value="darurat">Darurat</option>
                </select>
              </div>
            </div>

            {(form.scope === 'wilayah' || isKorwil) && (
              <div>
                <label className="block font-semibold mb-1">Provinsi Target</label>
                <select
                  value={isKorwil ? (user?.provinceCode || form.provinceCode) : form.provinceCode}
                  disabled={isKorwil}
                  onChange={(e) => updateAnnForm({ provinceCode: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-65"
                >
                  {!isKorwil && <option value="">Seluruh Provinsi</option>}
                  {INDONESIA_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>{p.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <span className="block font-semibold mb-1.5">Target Role Notifikasi (Kosongkan untuk semua role sesuai lingkup)</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {TARGETABLE_ROLES.map((r) => (
                  <label key={r} className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={form.roleTargets.includes(r)}
                      onChange={(e) => {
                        setDirty(true);
                        setForm((prev) => ({
                          ...prev,
                          roleTargets: e.target.checked
                            ? [...prev.roleTargets, r]
                            : prev.roleTargets.filter((x) => x !== r),
                        }));
                      }}
                    />
                    <span>{ROLE_LABELS[r]}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Isi Pengumuman *</label>
              <textarea
                rows={6}
                required
                value={form.body}
                onChange={(e) => updateAnnForm({ body: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>

            {/* Cover Image & Document Attachment */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/70 dark:bg-slate-900/40">
              <div className="space-y-2">
                <label className="block font-semibold flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-[#0284C7]" /> Gambar Sampul (Opsional · PNG/JPG/WebP)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer hover:border-[#0284C7]">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingKind === 'image' ? 'Mengunggah...' : 'Pilih Gambar'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      disabled={uploadingKind !== null}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadAsset('image', f);
                      }}
                    />
                  </label>
                  {form.imageUrl && (
                    <button
                      type="button"
                      onClick={() => updateAnnForm({ imageFileId: '', imageUrl: '' })}
                      className="text-rose-600 font-semibold hover:underline"
                    >
                      Hapus Sampul
                    </button>
                  )}
                </div>
                {form.imageUrl && (
                  <img src={form.imageUrl} alt="Sampul Pengumuman" className="h-24 w-44 object-cover rounded-lg border border-slate-200" />
                )}
              </div>

              <div className="space-y-2">
                <label className="block font-semibold flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-[#0284C7]" /> Lampiran Dokumen (Opsional · PDF/DOCX/Gambar)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer hover:border-[#0284C7]">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingKind === 'attachment' ? 'Mengunggah...' : 'Pilih Lampiran'}</span>
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,image/png,image/jpeg,image/webp"
                      className="hidden"
                      disabled={uploadingKind !== null}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadAsset('attachment', f);
                      }}
                    />
                  </label>
                  {form.attachmentFileId && (
                    <button
                      type="button"
                      onClick={() => updateAnnForm({ attachmentFileId: '', attachmentFileName: '' })}
                      className="text-rose-600 font-semibold hover:underline"
                    >
                      Hapus Lampiran
                    </button>
                  )}
                </div>
                {form.attachmentFileName && (
                  <p className="text-slate-700 dark:text-slate-200 font-medium truncate">
                    Terlampir: {form.attachmentFileName}
                  </p>
                )}
              </div>
            </div>

            <label className="flex items-center gap-2 pt-1 cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.sendEmail}
                onChange={(e) => updateAnnForm({ sendEmail: e.target.checked })}
              />
              <span>Kirim notifikasi email ke target penerima aktif</span>
            </label>

            {canPublishPublic && (
              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={form.isPublic}
                    onChange={(e) => updateAnnForm({ isPublic: e.target.checked })}
                  />
                  <span>Tampilkan di Pengumuman Publik Website (tanpa data internal/PII)</span>
                </label>
                {form.isPublic && (
                  <div>
                    <label className="block font-semibold mb-1">Slug URL Publik (Opsional — otomatis dari judul jika kosong)</label>
                    <input
                      value={form.slug}
                      onChange={(e) => updateAnnForm({ slug: e.target.value })}
                      placeholder="contoh: pengumuman-resmi-penerimaan-2026"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
              <div>
                <label className="block font-semibold mb-1">Mode Publikasi</label>
                <select
                  value={form.status}
                  onChange={(e) => updateAnnForm({ status: e.target.value as typeof emptyForm.status })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="terbit">Terbitkan Langsung</option>
                  <option value="terjadwal">Jadwalkan Publikasi</option>
                  <option value="draft">Simpan sebagai Draft</option>
                  {mode === 'edit' && <option value="arsip">Arsipkan</option>}
                </select>
              </div>
              {form.status === 'terjadwal' && (
                <div>
                  <label className="block font-semibold mb-1">Tanggal &amp; Jam Tayang *</label>
                  <input
                    type="datetime-local"
                    required
                    value={form.scheduledAtLocal}
                    onChange={(e) => updateAnnForm({ scheduledAtLocal: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold mb-1">Berlaku Hingga (Kedaluwarsa Opsional)</label>
                <input
                  type="datetime-local"
                  value={form.expiresAtLocal}
                  onChange={(e) => updateAnnForm({ expiresAtLocal: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
            <div className="space-y-2.5 pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={form.isPinned}
                  onChange={(e) => updateAnnForm({ isPinned: e.target.checked })}
                />
                <span className="inline-flex items-center gap-1 font-medium">
                  <Pin className="w-3.5 h-3.5 text-[#0284C7]" /> Sematkan di Urutan Teratas (Pin Pengumuman)
                </span>
              </label>
              {form.isPinned && (
                <div className="max-w-xs pl-6">
                  <label className="block font-semibold mb-1 text-[11px]">Batas Waktu Sematan (Opsional — lepas otomatis saat berakhir)</label>
                  <input
                    type="datetime-local"
                    value={form.pinExpiresAtLocal}
                    onChange={(e) => updateAnnForm({ pinExpiresAtLocal: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              )}
            </div>
            <FormActionFooter
              hasUnsavedChanges={dirty}
              loading={saving}
              onCancel={() => guardAnnLeave(() => navigate(cancelDest))}
              submitLabel={
                mode === 'edit'
                  ? 'Simpan Perubahan'
                  : form.status === 'terjadwal'
                  ? 'Jadwalkan Pengumuman'
                  : form.status === 'draft'
                  ? 'Simpan Draft'
                  : 'Terbitkan Pengumuman'
              }
            />
          </form>
        </GlassCard>

        <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} title="Pratinjau Pengumuman" maxWidth="max-w-2xl">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">{form.category}</span>
              <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/40 text-[#0284C7] font-semibold">
                {form.scope.toUpperCase()} · Prioritas {form.priority}
              </span>
            </div>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {form.title || '(Judul belum diisi)'}
            </h3>
            {form.imageUrl && (
              <img src={form.imageUrl} alt={form.title || 'Pratinjau'} className="w-full max-h-64 object-cover rounded-xl border border-slate-200" />
            )}
            <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
              {form.body || '(Isi pengumuman belum diisi)'}
            </p>
            {form.attachmentFileName && (
              <p className="text-xs text-slate-500">Lampiran: {form.attachmentFileName}</p>
            )}
          </div>
        </Modal>
      </div>
    );
  }

  const q = searchQuery.trim().toLowerCase();
  const filtered = items
    .filter((a) => {
      if (scopeTab !== 'semua' && String(a.scope) !== scopeTab) return false;
      if (canManage && statusTab !== 'semua' && String(a.status || 'terbit') !== statusTab) return false;
      if (categoryFilter !== 'semua' && String(a.category || 'Umum') !== categoryFilter) return false;
      if (priorityFilter !== 'semua' && String(a.priority || 'normal') !== priorityFilter) return false;
      if (q) {
        const hay = `${String(a.title || '')} ${String(a.body || '')} ${String(a.author_name || '')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned)));
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Pusat Pengumuman</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Informasi resmi berjenjang: Nasional, Wilayah Provinsi, dan Angkatan dengan distribusi notifikasi tertarget.
          </p>
        </div>
        {can('pengumuman', 'create') && (
          <button
            type="button"
            onClick={() => navigate('/pengumuman/baru')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" /> Buat Pengumuman
          </button>
        )}
      </div>

      {/* Filters & Search */}
      <GlassCard className="p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="md:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari judul, isi, atau penerbit pengumuman..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2"
            />
          </div>
          <select
            aria-label="Filter kategori pengumuman"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
          >
            <option value="semua">Semua Kategori</option>
            {ANNOUNCEMENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select
            aria-label="Filter prioritas pengumuman"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
          >
            <option value="semua">Semua Prioritas</option>
            <option value="normal">Normal</option>
            <option value="penting">Penting</option>
            <option value="darurat">Darurat</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1 flex-wrap">
            {[
              ['semua', `Semua (${items.length})`],
              ['nasional', 'Nasional'],
              ['wilayah', 'Wilayah'],
              ['angkatan', 'Angkatan'],
            ].map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setScopeTab(k as typeof scopeTab)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  scopeTab === k ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {canManage && (
            <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1 flex-wrap">
              {[
                ['semua', 'Semua Status'],
                ['terbit', 'Terbit'],
                ['terjadwal', 'Terjadwal'],
                ['draft', 'Draft'],
                ['arsip', 'Arsip'],
              ].map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setStatusTab(k as typeof statusTab)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    statusTab === k ? 'bg-white dark:bg-slate-900 shadow-xs text-[#0284C7]' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}
        </div>
      </GlassCard>

      {filtered.length === 0 ? (
        <EmptyState
          title="Belum ada pengumuman yang sesuai filter"
          description="Pengumuman nasional, wilayah, atau angkatan yang baru diterbitkan akan langsung tampil di sini."
        />
      ) : (
        <div className="space-y-4">
          {pagedItems.map((a) => {
            const annId = String(a.id);
            const prio = String(a.priority || 'normal');
            const isPub = Boolean(a.is_public);
            const isPinned = Boolean(a.is_pinned);
            const isExpired = Boolean(a.is_expired || (a.expires_at && String(a.expires_at) <= new Date().toISOString()));
            const annStatus = String(a.status || 'terbit');
            const schedAt = a.scheduled_at ? String(a.scheduled_at) : null;
            return (
              <GlassCard key={annId} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span
                    className={`inline-flex items-center flex-wrap gap-1.5 font-semibold ${
                      prio === 'darurat'
                        ? 'text-rose-600 dark:text-rose-400'
                        : prio === 'penting'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-[#0284C7]'
                    }`}
                  >
                    <Megaphone className="w-3.5 h-3.5" />
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                      {String(a.category || 'Umum')}
                    </span>
                    {isPinned && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-[#0284C7]">
                        <Pin className="w-3 h-3" /> Disematkan
                        {Boolean(a.pin_expires_at) && ` (s.d. ${formatTanggalIndonesia(String(a.pin_expires_at), true)})`}
                      </span>
                    )}
                    {isExpired && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                        Kedaluwarsa
                      </span>
                    )}
                    <span>· {String(a.scope).toUpperCase()} · Prioritas {prio}</span>
                    {isPub && (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                        · <Globe className="w-3 h-3" /> Portal Publik
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    <StatusIndicator status={annStatus} />
                    <span className="tabular-nums">
                      {annStatus === 'terjadwal' && schedAt
                        ? `Jadwal: ${formatTanggalIndonesia(schedAt, true)}`
                        : formatTanggalIndonesia(String(a.published_at), true)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-4">
                  {Boolean(a.image_url) && (
                    <img
                      src={String(a.image_url)}
                      alt={String(a.title)}
                      className="w-full sm:w-36 h-24 object-cover rounded-xl border border-slate-200 dark:border-slate-800 shrink-0"
                    />
                  )}
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <button
                      type="button"
                      onClick={() => navigate(`/pengumuman/detail/${encodeURIComponent(annId)}`)}
                      className="text-left text-base font-bold text-slate-900 dark:text-white hover:text-[#0284C7] transition-colors"
                    >
                      {String(a.title)}
                    </button>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">{String(a.body)}</p>
                    {Boolean(a.attachment_file_id) && (
                      <a
                        href={`/api/files/${encodeURIComponent(String(a.attachment_file_id))}/download`}
                        download={String(a.attachment_file_name || 'lampiran')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline"
                      >
                        <Download className="w-3.5 h-3.5" /> {String(a.attachment_file_name || 'Unduh Lampiran')}
                      </a>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-xs">
                  <p className="text-slate-400">Diterbitkan oleh: {String(a.author_name)}</p>
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => navigate(`/pengumuman/detail/${encodeURIComponent(annId)}`)}
                      className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline"
                    >
                      <Eye className="w-3.5 h-3.5" /> Detail
                    </button>
                    {can('pengumuman', 'edit') && (
                      <button
                        type="button"
                        onClick={() => navigate(`/pengumuman/${encodeURIComponent(annId)}/ubah`)}
                        className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 font-semibold hover:underline"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Ubah
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openHistoryModal(annId, String(a.title))}
                      className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    >
                      <History className="w-3.5 h-3.5" /> Riwayat
                    </button>
                    {isPub && annStatus === 'terbit' && (
                      <>
                        <button
                          type="button"
                          onClick={() => navigate(`/pengumuman/${encodeURIComponent(String(a.slug || annId))}`)}
                          className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold hover:underline"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Halaman Publik
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const url = `${window.location.origin}/pengumuman/${encodeURIComponent(String(a.slug || annId))}`;
                            try {
                              await navigator.clipboard?.writeText(url);
                              notify('Tautan pengumuman publik disalin.', 'success');
                            } catch {
                              notify(url, 'info');
                            }
                          }}
                          className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-semibold hover:underline"
                        >
                          <Copy className="w-3.5 h-3.5" /> Salin Link
                        </button>
                      </>
                    )}
                    {annStatus !== 'terbit' && annStatus !== 'arsip' && can('pengumuman', 'edit') && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiPatch(`/api/announcements/${annId}`, { status: 'terbit' });
                            notify('Pengumuman diterbitkan sekarang.', 'success');
                            load();
                          } catch (err) {
                            notify(err instanceof Error ? err.message : 'Gagal menerbitkan pengumuman.', 'error');
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold"
                      >
                        Terbitkan
                      </button>
                    )}
                    {canPublishPublic && can('pengumuman', 'edit') && (
                      <button
                        type="button"
                        onClick={() => togglePublic(annId, isPub)}
                        className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        {isPub ? 'Tarik dari Publik' : 'Tampilkan Publik'}
                      </button>
                    )}
                    {annStatus !== 'arsip' && can('pengumuman', 'edit') && (
                      <button
                        type="button"
                        onClick={() => setConfirmTarget({ type: 'archive', id: annId, title: String(a.title) })}
                        className="inline-flex items-center gap-1 text-amber-600 hover:underline"
                      >
                        <Archive className="w-3.5 h-3.5" /> Arsip
                      </button>
                    )}
                    {canDeleteAnn && (
                      <button
                        type="button"
                        onClick={() => setConfirmTarget({ type: 'delete', id: annId, title: String(a.title) })}
                        className="inline-flex items-center gap-1 text-rose-600 hover:underline"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Hapus
                      </button>
                    )}
                  </div>
                </div>
              </GlassCard>
            );
          })}
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs">
              <p className="text-slate-500 tabular-nums">
                Halaman {currentPage} dari {totalPages} ({filtered.length} pengumuman)
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 font-semibold"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Sebelumnya
                </button>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 font-semibold"
                >
                  Berikutnya <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <Modal
        open={Boolean(historyModalItem)}
        onClose={() => setHistoryModalItem(null)}
        title={`Riwayat Pengumuman: ${historyModalItem?.title || ''}`}
      >
        {historyRows.length === 0 ? (
          <p className="text-xs text-slate-500">Belum ada riwayat perubahan yang tercatat.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {historyRows.map((h) => (
              <div key={h.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">{h.action.replace(/_/g, ' ')} → {h.status_after}</p>
                  <p className="text-slate-500">Oleh {h.actor_name}{h.note ? ` · ${h.note}` : ''}</p>
                </div>
                <span className="font-mono text-[11px] text-slate-400">{formatTanggalIndonesia(h.created_at, true)}</span>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        title={confirmTarget?.type === 'delete' ? `Hapus "${confirmTarget?.title}"?` : `Arsipkan "${confirmTarget?.title}"?`}
        message={
          confirmTarget?.type === 'delete'
            ? 'Pengumuman dan riwayatnya akan dihapus permanen.'
            : 'Pengumuman akan masuk ke status arsip dan disembunyikan dari daftar aktif maupun publik.'
        }
        danger={confirmTarget?.type === 'delete'}
        loading={saving}
        confirmLabel={confirmTarget?.type === 'delete' ? 'Ya, Hapus' : 'Ya, Arsipkan'}
        onCancel={() => setConfirmTarget(null)}
        onConfirm={handleConfirmAction}
      />
    </div>
  );
}

interface UnifiedEvent {
  id: string;
  title: string;
  category: string;
  startAt: string;
  endAt?: string | null;
  location: string;
  description: string;
  visibility?: 'internal' | 'publik';
  status?: string;
  provinceCode?: string | null;
  picName?: string | null;
  organizer?: string | null;
  targetParticipants?: string | null;
  reminderMinutes?: number;
  sourceType?: string | null;
  sourceId?: string | null;
  cancelledReason?: string | null;
  isDeadline?: boolean;
  isExpiry?: boolean;
}

const CALENDAR_CATEGORIES = ['Rapat Nasional', 'Pembekalan', 'Kegiatan Wilayah', 'Kegiatan Proposal', 'Tenggat Laporan', 'Evaluasi'];

export function CalendarPage({ mode = 'list' }: { mode?: 'list' | 'create' }) {
  const { can, notify, navigate } = useAuth();
  const [events, setEvents] = useState<UnifiedEvent[]>([]);
  const [viewMode, setViewMode] = useState<'bulanan' | 'mingguan' | 'harian' | 'agenda'>('bulanan');
  const [visibilityFilter, setVisibilityFilter] = useState<'' | 'internal' | 'publik'>('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [provinceFilter, setProvinceFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [picFilter, setPicFilter] = useState('');
  const [includeExpiries, setIncludeExpiries] = useState(true);
  const [sourceFilter, setSourceFilter] = useState<'semua' | 'calendar_events' | 'editorial' | 'proposals' | 'tasks' | 'expiries'>('semua');
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [selectedEvent, setSelectedEvent] = useState<UnifiedEvent | null>(null);
  const [editingEvent, setEditingEvent] = useState(false);
  const [editForm, setEditForm] = useState({
    title: '',
    category: 'Rapat Nasional',
    startAt: '',
    endAt: '',
    location: '',
    description: '',
    provinceCode: '',
    picName: '',
    organizer: '',
    targetParticipants: '',
    reminderMinutes: 60,
    status: 'terjadwal',
    cancelledReason: '',
    visibility: 'internal' as 'internal' | 'publik',
  });
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const {
    confirmLeaveOpen: calLeaveOpen,
    guardAction: guardCalLeave,
    confirmLeave: confirmCalLeave,
    cancelLeave: cancelCalLeave,
  } = useUnsavedChangesGuard(mode === 'create' && dirty);
  const [form, setForm] = useState({
    title: '',
    category: 'Rapat Nasional',
    startAt: '2026-12-01T19:00',
    endAt: '',
    location: 'Daring Nasional',
    description: '',
    provinceCode: '',
    picName: '',
    organizer: 'Pengurus Nasional DPBI',
    targetParticipants: '',
    reminderMinutes: 60,
    visibility: 'internal' as 'internal' | 'publik',
  });
  const updateCalForm = (patch: Partial<typeof form>) => {
    setDirty(true);
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (visibilityFilter) qs.set('visibility', visibilityFilter);
      if (categoryFilter) qs.set('category', categoryFilter);
      if (provinceFilter) qs.set('provinceCode', provinceFilter);
      if (statusFilter) qs.set('status', statusFilter);
      if (picFilter.trim()) qs.set('pic', picFilter.trim());
      if (includeExpiries) qs.set('includeExpiries', '1');
      const queryStr = qs.toString() ? `?${qs.toString()}` : '';
      const [evRes, taskRes] = await Promise.all([
        apiGet<{
          events: Record<string, unknown>[];
          expiryItems?: Record<string, unknown>[];
          unifiedItems?: (UnifiedEvent & { source?: string })[];
        }>(`/api/calendar${queryStr}`),
        can('tugas', 'view') ? apiGet<{ tasks: TaskRecord[] }>('/api/tasks').catch(() => ({ tasks: [] })) : Promise.resolve({ tasks: [] }),
      ]);
      const orgEvents: UnifiedEvent[] = (
        evRes.unifiedItems && evRes.unifiedItems.length > 0
          ? evRes.unifiedItems.map((u) => ({
              id: String(u.id),
              title: String(u.title),
              category: String(u.category || 'Agenda Organisasi'),
              startAt: String(u.startAt),
              endAt: u.endAt ? String(u.endAt) : undefined,
              location: String(u.location || 'Daring / Nasional'),
              description: String(u.description || ''),
              visibility: u.visibility === 'publik' ? 'publik' : 'internal',
              status: String(u.status || 'terjadwal'),
              provinceCode: u.provinceCode ? String(u.provinceCode) : null,
              picName: u.picName ? String(u.picName) : null,
              organizer: u.organizer ? String(u.organizer) : null,
              targetParticipants: u.targetParticipants ? String(u.targetParticipants) : null,
              reminderMinutes: typeof u.reminderMinutes === 'number' ? u.reminderMinutes : 60,
              sourceType: u.source || u.sourceType || 'calendar_events',
              sourceId: u.sourceId ? String(u.sourceId) : null,
              cancelledReason: u.cancelledReason ? String(u.cancelledReason) : null,
              isDeadline: u.source === 'tasks',
              isExpiry: u.source === 'expiries',
            }))
          : evRes.events.map((ev) => ({
              id: String(ev.id),
              title: String(ev.title),
              category: String(ev.category),
              startAt: String(ev.start_at),
              endAt: ev.end_at ? String(ev.end_at) : undefined,
              location: String(ev.location || 'Daring / Nasional'),
              description: String(ev.description || ''),
              visibility: ev.visibility === 'publik' ? 'publik' : 'internal',
              status: String(ev.status || 'terjadwal'),
              provinceCode: ev.province_code ? String(ev.province_code) : null,
              picName: ev.pic_name ? String(ev.pic_name) : null,
              organizer: ev.organizer ? String(ev.organizer) : null,
              targetParticipants: ev.target_participants ? String(ev.target_participants) : null,
              reminderMinutes: typeof ev.reminder_minutes === 'number' ? ev.reminder_minutes : 60,
              sourceType: ev.source_type ? String(ev.source_type) : 'calendar_events',
              sourceId: ev.source_id ? String(ev.source_id) : null,
              cancelledReason: ev.cancelled_reason ? String(ev.cancelled_reason) : null,
            }))
      );
      const existingIds = new Set(orgEvents.map((e) => e.id));
      const expiryEvents: UnifiedEvent[] = (evRes.expiryItems || [])
        .filter((ex) => !existingIds.has(String(ex.id)))
        .map((ex) => ({
          id: String(ex.id),
          title: String(ex.title),
          category: String(ex.category || 'Pengingat Masa Berlaku'),
          startAt: String(ex.start_at),
          location: String(ex.location || 'Portal Mitra SATU DPBI'),
          description: String(ex.status || 'pengingat_kadaluwarsa').replace(/_/g, ' '),
          visibility: 'internal',
          status: String(ex.status || 'pengingat_kadaluwarsa'),
          sourceType: 'expiries',
          isExpiry: true,
        }));
      const taskDeadlines: UnifiedEvent[] =
        statusFilter && statusFilter !== 'terjadwal'
          ? []
          : taskRes.tasks
              .filter((t) => t.status !== 'selesai' && t.status !== 'diarsipkan' && t.status !== 'dibatalkan' && !existingIds.has(`task-${t.id}`))
              .map((t) => ({
                id: `task-${t.id}`,
                title: `Tenggat: ${t.title}`,
                category: 'Tenggat Tugas',
                startAt: `${t.deadline.slice(0, 10)}T23:59:00`,
                location: t.provinceName || 'Nasional',
                description: `${t.referenceNumber} · Penanggung jawab: ${t.assigneeName}`,
                picName: t.assigneeName,
                visibility: 'internal',
                sourceType: 'tasks',
                isDeadline: true,
              }));
      const combined = [...orgEvents, ...expiryEvents, ...taskDeadlines]
        .filter((item) => sourceFilter === 'semua' || (item.sourceType || 'calendar_events') === sourceFilter)
        .sort((a, b) => a.startAt.localeCompare(b.startAt));
      setEvents(combined);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat kalender.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [visibilityFilter, categoryFilter, provinceFilter, statusFilter, picFilter, includeExpiries, sourceFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/calendar', {
        ...form,
        endAt: form.endAt || undefined,
        provinceCode: form.provinceCode || null,
      });
      notify('Agenda kalender ditambahkan.', 'success');
      setDirty(false);
      navigate('/kalender');
      void load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambahkan agenda.', 'error');
    }
  };

  const startEditEvent = (ev: UnifiedEvent) => {
    setEditForm({
      title: ev.title,
      category: ev.category,
      startAt: ev.startAt.slice(0, 16),
      endAt: ev.endAt ? ev.endAt.slice(0, 16) : '',
      location: ev.location,
      description: ev.description,
      provinceCode: ev.provinceCode || '',
      picName: ev.picName || '',
      organizer: ev.organizer || '',
      targetParticipants: ev.targetParticipants || '',
      reminderMinutes: ev.reminderMinutes ?? 60,
      status: ev.status || 'terjadwal',
      cancelledReason: ev.cancelledReason || '',
      visibility: ev.visibility === 'publik' ? 'publik' : 'internal',
    });
    setEditingEvent(true);
  };

  const handleUpdateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEvent) return;
    try {
      await apiPatch(`/api/calendar/${selectedEvent.id}`, {
        ...editForm,
        endAt: editForm.endAt || undefined,
        provinceCode: editForm.provinceCode || null,
      });
      notify('Agenda kalender diperbarui.', 'success');
      setEditingEvent(false);
      setSelectedEvent(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui agenda.', 'error');
    }
  };

  const handleDeleteEvent = async (evId: string) => {
    try {
      await apiDelete(`/api/calendar/${evId}`);
      notify('Agenda kalender dihapus.', 'success');
      setSelectedEvent(null);
      setEditingEvent(false);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus agenda.', 'error');
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;

  // Build month grid starting Monday
  const year = cursorDate.getFullYear();
  const month = cursorDate.getMonth();
  const firstDay = new Date(year, month, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthTitle = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(firstDay);

  const monthCells: (Date | null)[] = [];
  for (let i = 0; i < startOffset; i++) monthCells.push(null);
  for (let d = 1; d <= daysInMonth; d++) monthCells.push(new Date(year, month, d));
  while (monthCells.length % 7 !== 0) monthCells.push(null);

  // Build 7-day strip for current week around cursorDate
  const weekOffset = (cursorDate.getDay() + 6) % 7;
  const weekStart = new Date(cursorDate);
  weekStart.setDate(cursorDate.getDate() - weekOffset);
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const dt = new Date(weekStart);
    dt.setDate(weekStart.getDate() + i);
    return dt;
  });

  const toDateKey = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

  if (mode === 'create') {
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Kalender Organisasi', onClick: () => guardCalLeave(() => navigate('/kalender')) },
            { label: 'Tambah Agenda Baru' },
          ]}
          title="Tambah Agenda Kalender Organisasi"
          description="Jadwalkan rapat nasional, pembekalan, kegiatan wilayah, atau tenggat pelaporan resmi."
          onBack={() => guardCalLeave(() => navigate('/kalender'))}
          hasUnsavedChanges={dirty}
        />
        <InlineLeaveGuardBanner
          open={calLeaveOpen}
          onContinueEditing={cancelCalLeave}
          onDiscard={() => {
            setDirty(false);
            confirmCalLeave();
          }}
        />
        <GlassCard className="p-5 sm:p-6">
          <form onSubmit={handleCreate} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">Judul Agenda *</label>
              <input
                required
                value={form.title}
                onChange={(e) => updateCalForm({ title: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Kategori</label>
                <select
                  value={form.category}
                  onChange={(e) => updateCalForm({ category: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="Rapat Nasional">Rapat Nasional</option>
                  <option value="Pembekalan">Pembekalan</option>
                  <option value="Kegiatan Wilayah">Kegiatan Wilayah</option>
                  <option value="Tenggat Laporan">Tenggat Laporan</option>
                  <option value="Evaluasi">Evaluasi</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Visibilitas Kalender</label>
                <select
                  value={form.visibility}
                  onChange={(e) => updateCalForm({ visibility: e.target.value as 'internal' | 'publik' })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="internal">Internal Pengurus &amp; Duta</option>
                  <option value="publik">Publik (Tampil di Portal Terbuka)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Waktu Mulai</label>
                <input
                  type="datetime-local"
                  required
                  value={form.startAt}
                  onChange={(e) => updateCalForm({ startAt: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Lokasi / Platform</label>
                <input
                  value={form.location}
                  onChange={(e) => updateCalForm({ location: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Wilayah Provinsi (Opsional)</label>
                <select
                  value={form.provinceCode}
                  onChange={(e) => updateCalForm({ provinceCode: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">Nasional</option>
                  {INDONESIA_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Penanggung Jawab (PIC)</label>
                <input
                  value={form.picName}
                  onChange={(e) => updateCalForm({ picName: e.target.value })}
                  placeholder="Nama PIC / Koordinator"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Penyelenggara &amp; Sasaran Peserta</label>
                <input
                  value={form.organizer}
                  onChange={(e) => updateCalForm({ organizer: e.target.value })}
                  placeholder="Penyelenggara kegiatan"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Keterangan</label>
              <textarea
                rows={3}
                value={form.description}
                onChange={(e) => updateCalForm({ description: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <FormActionFooter
              hasUnsavedChanges={dirty}
              onCancel={() => guardCalLeave(() => navigate('/kalender'))}
              submitLabel="Simpan Agenda Kalender"
            />
          </form>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Kalender Organisasi Terpadu</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Agenda organisasi internal/publik, pengingat masa berlaku kemitraan, dan tenggat tugas aktif.
          </p>
        </div>
        {can('kalender', 'create') && (
          <button
            type="button"
            onClick={() => navigate('/kalender/baru')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" /> Tambah Agenda
          </button>
        )}
      </div>

      {/* Controls */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
              {[
                ['bulanan', 'Bulanan'],
                ['mingguan', 'Mingguan'],
                ['harian', 'Harian'],
                ['agenda', 'Daftar Agenda'],
              ].map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setViewMode(k as typeof viewMode)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                    viewMode === k ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer px-2">
              <input
                type="checkbox"
                checked={includeExpiries}
                onChange={(e) => setIncludeExpiries(e.target.checked)}
              />
              <span>Sertakan Pengingat Kemitraan</span>
            </label>
          </div>

          {viewMode !== 'agenda' && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  setCursorDate((prev) =>
                    viewMode === 'bulanan'
                      ? new Date(prev.getFullYear(), prev.getMonth() - 1, 1)
                      : viewMode === 'mingguan'
                      ? new Date(prev.getTime() - 7 * 86400000)
                      : new Date(prev.getTime() - 86400000)
                  )
                }
                aria-label="Periode sebelumnya"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-semibold min-w-[160px] text-center capitalize text-slate-900 dark:text-white">
                {viewMode === 'harian'
                  ? new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(cursorDate)
                  : monthTitle}
              </span>
              <button
                type="button"
                onClick={() =>
                  setCursorDate((prev) =>
                    viewMode === 'bulanan'
                      ? new Date(prev.getFullYear(), prev.getMonth() + 1, 1)
                      : viewMode === 'mingguan'
                      ? new Date(prev.getTime() + 7 * 86400000)
                      : new Date(prev.getTime() + 86400000)
                  )
                }
                aria-label="Periode berikutnya"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Multi-Filter Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
          <select
            aria-label="Filter visibilitas kalender"
            value={visibilityFilter}
            onChange={(e) => setVisibilityFilter(e.target.value as '' | 'internal' | 'publik')}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-medium"
          >
            <option value="">Semua Visibilitas</option>
            <option value="internal">Internal Organisasi</option>
            <option value="publik">Publik Portal</option>
          </select>
          <select
            aria-label="Filter kategori kalender"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-medium"
          >
            <option value="">Semua Kategori</option>
            {CALENDAR_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter wilayah provinsi kalender"
            value={provinceFilter}
            onChange={(e) => setProvinceFilter(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-medium"
          >
            <option value="">Semua Wilayah</option>
            {INDONESIA_PROVINCES.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter status agenda"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-medium"
          >
            <option value="">Semua Status</option>
            <option value="terjadwal">Terjadwal</option>
            <option value="selesai">Selesai</option>
            <option value="dibatalkan">Dibatalkan</option>
          </select>
          <input
            type="search"
            aria-label="Filter penanggung jawab PIC"
            value={picFilter}
            onChange={(e) => setPicFilter(e.target.value)}
            placeholder="Cari PIC / Penanggung jawab..."
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5"
          />
        </div>

        {/* Source Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {[
            ['semua', 'Semua Sumber'],
            ['calendar_events', 'Agenda Organisasi'],
            ['editorial', 'Jadwal Editorial'],
            ['proposals', 'Kegiatan Proposal'],
            ['tasks', 'Tenggat Tugas'],
            ['expiries', 'Masa Berlaku Mitra'],
          ].map(([srcKey, srcLabel]) => (
            <button
              key={srcKey}
              type="button"
              onClick={() => setSourceFilter(srcKey as typeof sourceFilter)}
              className={`px-3 py-1 rounded-lg border font-semibold transition-colors ${
                sourceFilter === srcKey
                  ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/50 text-[#0284C7]'
                  : 'border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-slate-300 hover:border-[#0284C7]'
              }`}
            >
              {srcLabel}
            </button>
          ))}
        </div>
      </div>

      {viewMode === 'bulanan' && (
        <GlassCard className="p-4 overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-slate-500 pb-2 border-b border-slate-200 dark:border-slate-800">
              {['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 mt-2 rounded-xl overflow-hidden">
              {monthCells.map((cell, idx) => {
                if (!cell) return <div key={`empty-${idx}`} className="min-h-[84px] bg-slate-50/70 dark:bg-slate-900/40" />;
                const key = toDateKey(cell);
                const dayEvents = events.filter((e) => e.startAt.slice(0, 10) === key);
                const isToday = key === toDateKey(new Date());
                return (
                  <div
                    key={key}
                    className={`min-h-[84px] p-1.5 bg-white dark:bg-slate-900 space-y-1 ${
                      isToday ? 'ring-1 ring-inset ring-[#0284C7]' : ''
                    }`}
                  >
                    <p
                      className={`text-[11px] font-mono tabular-nums font-semibold ${
                        isToday ? 'text-[#0284C7]' : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {cell.getDate()}
                    </p>
                    <div className="space-y-1">
                      {dayEvents.slice(0, 2).map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => {
                            setSelectedEvent(ev);
                            setEditingEvent(false);
                          }}
                          className={`w-full text-left px-1.5 py-0.5 rounded text-[10px] font-medium truncate ${
                            ev.isDeadline || ev.isExpiry
                              ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                              : ev.visibility === 'publik'
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                              : 'bg-sky-50 dark:bg-sky-950/50 text-[#0284C7]'
                          }`}
                        >
                          {ev.title}
                        </button>
                      ))}
                      {dayEvents.length > 2 && (
                        <p className="text-[10px] text-slate-400 px-1">+{dayEvents.length - 2} lainnya</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </GlassCard>
      )}

      {viewMode === 'mingguan' && (
        <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
          {weekDays.map((day) => {
            const key = toDateKey(day);
            const dayEvents = events.filter((e) => e.startAt.slice(0, 10) === key);
            return (
              <GlassCard key={key} className="p-3.5 space-y-2 text-xs">
                <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
                  <p className="text-[11px] text-slate-500">
                    {new Intl.DateTimeFormat('id-ID', { weekday: 'short' }).format(day)}
                  </p>
                  <p className="font-mono font-bold text-sm tabular-nums text-slate-900 dark:text-white">
                    {day.getDate()} {new Intl.DateTimeFormat('id-ID', { month: 'short' }).format(day)}
                  </p>
                </div>
                {dayEvents.length === 0 ? (
                  <p className="text-[11px] text-slate-400">Tidak ada agenda</p>
                ) : (
                  <div className="space-y-1.5">
                    {dayEvents.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => {
                          setSelectedEvent(ev);
                          setEditingEvent(false);
                        }}
                        className="w-full text-left p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 hover:border-[#0284C7] border border-transparent"
                      >
                        <p className="font-semibold text-slate-900 dark:text-white line-clamp-2">{ev.title}</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">{ev.category}</p>
                      </button>
                    ))}
                  </div>
                )}
              </GlassCard>
            );
          })}
        </div>
      )}

      {viewMode === 'harian' && (() => {
        const dayKey = toDateKey(cursorDate);
        const dayEvents = events.filter((e) => e.startAt.slice(0, 10) === dayKey);
        const hours = Array.from({ length: 17 }, (_, i) => i + 6); // 06:00 - 22:00 WIB
        return (
          <GlassCard className="p-4 sm:p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <p className="font-bold text-slate-900 dark:text-white">
                Jadwal Harian WIB ({dayEvents.length} agenda pada {formatTanggalIndonesia(dayKey)})
              </p>
              <button
                type="button"
                onClick={() => setCursorDate(new Date())}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
              >
                Hari Ini
              </button>
            </div>
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
              {hours.map((hr) => {
                const hrStr = String(hr).padStart(2, '0');
                const slotEvents = dayEvents.filter((ev) => {
                  const timePart = ev.startAt.slice(11, 13);
                  if (hr === 6 && Number(timePart || '08') < 6) return true;
                  if (hr === 22 && Number(timePart || '08') >= 22) return true;
                  return timePart === hrStr;
                });
                return (
                  <div key={hr} className="py-2 grid grid-cols-12 gap-3 items-start">
                    <div className="col-span-3 sm:col-span-2 font-mono text-[11px] font-semibold text-slate-500 pt-1">
                      {hrStr}:00 WIB
                    </div>
                    <div className="col-span-9 sm:col-span-10 space-y-1.5 min-h-[28px]">
                      {slotEvents.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => {
                            setSelectedEvent(ev);
                            setEditingEvent(false);
                          }}
                          className="w-full text-left p-2.5 rounded-xl bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 hover:border-[#0284C7] flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <p className="font-bold text-slate-900 dark:text-white">{ev.title}</p>
                            <p className="text-[11px] text-slate-500">
                              {ev.category} · {ev.location}
                              {ev.picName ? ` · PIC: ${ev.picName}` : ''}
                            </p>
                          </div>
                          <StatusIndicator status={ev.status || 'terjadwal'} />
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </GlassCard>
        );
      })()}

      {viewMode === 'agenda' && (
        <GlassCard className="p-5 divide-y divide-slate-200/70 dark:divide-slate-800">
          {events.length === 0 ? (
            <EmptyState title="Belum ada agenda" description="Agenda organisasi dan tenggat tugas akan tampil di sini." />
          ) : (
            events.map((ev) => (
              <div
                key={ev.id}
                onClick={() => {
                  setSelectedEvent(ev);
                  setEditingEvent(false);
                }}
                className="py-3.5 flex flex-wrap items-center justify-between gap-4 text-xs cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/30 rounded-lg px-2"
              >
                <div className="flex items-start gap-3">
                  {ev.isDeadline || ev.isExpiry ? (
                    <Clock className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                  ) : (
                    <CalendarIcon className="w-4 h-4 text-[#0284C7] mt-0.5 shrink-0" />
                  )}
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">{ev.title}</p>
                    <p className="text-slate-500 mt-0.5">{ev.description}</p>
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    {formatTanggalIndonesia(ev.startAt, !ev.isDeadline && !ev.isExpiry)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {ev.category} · {ev.location} · {ev.visibility === 'publik' ? 'Publik' : 'Internal'}
                  </p>
                </div>
              </div>
            ))
          )}
        </GlassCard>
      )}

      {selectedEvent && (
        <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-[#0284C7]">
                {selectedEvent.category} · {selectedEvent.visibility === 'publik' ? 'Agenda Publik' : 'Agenda Internal'}
              </p>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">{selectedEvent.title}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!selectedEvent.isDeadline && !selectedEvent.isExpiry && can('kalender', 'create') && (
                <>
                  <button
                    type="button"
                    onClick={() => startEditEvent(selectedEvent)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteEvent(selectedEvent.id)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Hapus
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedEvent(null);
                  setEditingEvent(false);
                }}
                className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Tutup
              </button>
            </div>
          </div>

          {editingEvent ? (
            <form onSubmit={handleUpdateEvent} className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Judul Agenda</label>
                  <input
                    required
                    value={editForm.title}
                    onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Visibilitas</label>
                  <select
                    value={editForm.visibility}
                    onChange={(e) => setEditForm({ ...editForm, visibility: e.target.value as 'internal' | 'publik' })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="internal">Internal Organisasi</option>
                    <option value="publik">Publik Portal</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Waktu Mulai</label>
                  <input
                    type="datetime-local"
                    required
                    value={editForm.startAt}
                    onChange={(e) => setEditForm({ ...editForm, startAt: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Lokasi / Platform</label>
                  <input
                    value={editForm.location}
                    onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Status Agenda</label>
                  <select
                    value={editForm.status}
                    onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="terjadwal">Terjadwal</option>
                    <option value="selesai">Selesai</option>
                    <option value="dibatalkan">Dibatalkan</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Penanggung Jawab (PIC)</label>
                  <input
                    value={editForm.picName}
                    onChange={(e) => setEditForm({ ...editForm, picName: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Wilayah Provinsi</label>
                  <select
                    value={editForm.provinceCode}
                    onChange={(e) => setEditForm({ ...editForm, provinceCode: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="">Nasional</option>
                    {INDONESIA_PROVINCES.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {editForm.status === 'dibatalkan' && (
                <div>
                  <label className="block font-semibold mb-1">Alasan Pembatalan</label>
                  <input
                    value={editForm.cancelledReason}
                    onChange={(e) => setEditForm({ ...editForm, cancelledReason: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold mb-1">Keterangan</label>
                <textarea
                  rows={2}
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div className="flex gap-2">
                <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                  Simpan Perubahan Agenda
                </button>
                <button
                  type="button"
                  onClick={() => setEditingEvent(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Batal
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <StatusIndicator status={selectedEvent.status || 'terjadwal'} />
                {selectedEvent.provinceCode && (
                  <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold">
                    {PROVINCE_BY_CODE.get(selectedEvent.provinceCode)?.name || selectedEvent.provinceCode}
                  </span>
                )}
              </div>
              <p className="tabular-nums"><strong>Waktu:</strong> {formatTanggalIndonesia(selectedEvent.startAt, !selectedEvent.isDeadline && !selectedEvent.isExpiry)}</p>
              <p><strong>Lokasi / Wilayah:</strong> {selectedEvent.location}</p>
              {selectedEvent.picName && <p><strong>Penanggung Jawab (PIC):</strong> {selectedEvent.picName}</p>}
              {selectedEvent.organizer && <p><strong>Penyelenggara:</strong> {selectedEvent.organizer}</p>}
              {selectedEvent.cancelledReason && (
                <p className="text-rose-700 dark:text-rose-300"><strong>Alasan Dibatalkan:</strong> {selectedEvent.cancelledReason}</p>
              )}
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{selectedEvent.description || 'Tidak ada catatan.'}</p>
              <div className="flex flex-wrap gap-2 pt-1">
                {selectedEvent.isDeadline && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEvent(null);
                      navigate('/tugas');
                    }}
                    className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
                  >
                    Buka Halaman Tugas
                  </button>
                )}
                {selectedEvent.sourceType === 'proposal' && selectedEvent.sourceId && (
                  <button
                    type="button"
                    onClick={() => {
                      const pid = selectedEvent.sourceId;
                      setSelectedEvent(null);
                      navigate(`/proposal/${pid}`);
                    }}
                    className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
                  >
                    Buka Proposal Kegiatan
                  </button>
                )}
              </div>
            </>
          )}
        </GlassCard>
      )}
    </div>
  );
}

export function NotificationsPage() {
  const { navigate, notify } = useAuth();
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [tab, setTab] = useState<'semua' | 'belum_dibaca' | 'pribadi'>('semua');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    apiGet<{ notifications: NotificationRecord[] }>('/api/notifications')
      .then((res) => setItems(res.notifications))
      .catch((err) => notify(err instanceof Error ? err.message : 'Gagal memuat notifikasi.', 'error'))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
  }, []);

  const markRead = async (id: string, path: string) => {
    await apiPost(`/api/notifications/${id}/read`);
    navigate(path);
  };

  const markAll = async () => {
    await apiPost('/api/notifications/read-all');
    notify('Semua notifikasi ditandai sudah dibaca.', 'success');
    load();
  };

  if (loading) return <LoadingSkeleton rows={4} />;

  const filtered = items.filter((n) => {
    if (tab === 'belum_dibaca') return !n.isRead;
    if (tab === 'pribadi') return ['tugas', 'proposal', 'lkl', 'akun'].includes(n.category);
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Pusat Notifikasi</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Pemberitahuan pribadi terkait tugas, keputusan proposal, pemeriksaan LKL, dan tenggat organisasi.
          </p>
        </div>
        <button
          type="button"
          onClick={markAll}
          className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
        >
          Tandai Semua Dibaca
        </button>
      </div>

      <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
        {[
          ['semua', `Semua (${items.length})`],
          ['belum_dibaca', `Belum Dibaca (${items.filter((n) => !n.isRead).length})`],
          ['pribadi', 'Tugas & Pengajuan Pribadi'],
        ].map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k as typeof tab)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
              tab === k ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      <GlassCard className="p-5 divide-y divide-slate-200/70 dark:divide-slate-800">
        {filtered.length === 0 ? (
          <EmptyState
            variant="notification"
            title="Tidak ada notifikasi"
            description="Semua pemberitahuan pada kategori ini telah ditindaklanjuti."
          />
        ) : (
          filtered.map((n) => (
            <div key={n.id} className="py-3.5 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex items-start gap-3">
                <Bell className={`w-4 h-4 mt-0.5 shrink-0 ${n.isRead ? 'text-slate-400' : 'text-[#0284C7]'}`} />
                <div>
                  <p className={`font-semibold ${n.isRead ? 'text-slate-600 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                    {n.title}
                  </p>
                  <p className="text-slate-500 mt-0.5">{n.message}</p>
                  <p className="text-[10px] text-slate-400 mt-1 tabular-nums">
                    Kategori {n.category} · {formatTanggalIndonesia(n.createdAt, true)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => markRead(n.id, n.targetPath)}
                className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-[#0284C7] hover:text-white font-semibold shrink-0 transition-colors"
              >
                Buka Halaman
              </button>
            </div>
          ))
        )}
      </GlassCard>
    </div>
  );
}
