import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Edit3,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  Link2,
  Monitor,
  Plus,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiUploadBannerImage,
} from '../lib/api';
import {
  computeEffectiveBannerStatus,
  resolveBannerHref,
  sanitizeBannerImageUrl,
  sanitizeBannerLink,
  type BannerLinkType,
  type BannerStatus,
  type PublicBannerRecord,
} from '../lib/banners';
import { formatTanggalIndonesia } from '../lib/rbac';
import { useAuth } from '../context/AuthContext';
import { ConfirmDialog, EmptyState, GlassCard, LoadingSkeleton } from './ui/Primitives';
import { FormActionFooter } from './ui/PageScaffold';

interface BannerFormState {
  internalTitle: string;
  altText: string;
  desktopImageUrl: string;
  mobileImageUrl: string;
  linkType: BannerLinkType;
  linkTarget: string;
  status: BannerStatus;
  sortOrder: number;
  startsAtLocal: string;
  endsAtLocal: string;
  objectFit: 'cover' | 'contain';
  objectPosition: 'center' | 'top' | 'bottom';
  transitionStyle: 'slide' | 'fade';
  intervalMs: number;
  fallbackUrl: string;
}

const EMPTY_FORM: BannerFormState = {
  internalTitle: '',
  altText: '',
  desktopImageUrl: '/assets/banners/banner-satu-dpbi-default.svg',
  mobileImageUrl: '',
  linkType: 'internal',
  linkTarget: '/program',
  status: 'draft',
  sortOrder: 10,
  startsAtLocal: '',
  endsAtLocal: '',
  objectFit: 'cover',
  objectPosition: 'center',
  transitionStyle: 'slide',
  intervalMs: 5500,
  fallbackUrl: '',
};

const QUICK_LINK_PRESETS: { label: string; type: BannerLinkType; target: string }[] = [
  { label: 'Program Unggulan', type: 'internal', target: '/program' },
  { label: '38 Provinsi', type: 'internal', target: '/wilayah' },
  { label: 'Tentang DPBI', type: 'internal', target: '/tentang' },
  { label: 'Pusat Bantuan', type: 'internal', target: '/bantuan' },
  { label: 'Behind The Culture', type: 'program', target: '/program/behind-the-culture' },
];

const STATUS_DISPLAY: Record<BannerStatus, { label: string; dot: string; text: string }> = {
  aktif: { label: 'Aktif Tayang', dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-300' },
  terjadwal: { label: 'Terjadwal', dot: 'bg-sky-500', text: 'text-sky-700 dark:text-sky-300' },
  draft: { label: 'Draft', dot: 'bg-slate-400', text: 'text-slate-600 dark:text-slate-300' },
  kedaluwarsa: { label: 'Kedaluwarsa', dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300' },
  nonaktif: { label: 'Nonaktif', dot: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-300' },
};

function isoToDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function datetimeLocalToIso(localVal: string): string | null {
  const clean = localVal.trim();
  if (!clean) return null;
  const d = new Date(clean);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function readImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dims = { width: img.naturalWidth, height: img.naturalHeight };
      URL.revokeObjectURL(objectUrl);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = objectUrl;
  });
}

async function compressBannerImageIfNeeded(file: File, target: 'desktop' | 'mobile'): Promise<File> {
  if (file.size <= 400 * 1024) return file;
  const maxWidth = target === 'desktop' ? 1920 : 1080;
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          if (blob && blob.size > 0 && blob.size < file.size) {
            const base = file.name.replace(/\.[^.]+$/, '');
            resolve(new File([blob], `${base}.webp`, { type: 'image/webp' }));
          } else {
            resolve(file);
          }
        },
        'image/webp',
        0.86
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

export function BannerManager() {
  const { notify } = useAuth();
  const [banners, setBanners] = useState<PublicBannerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<BannerFormState>(EMPTY_FORM);
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');
  const [uploadingField, setUploadingField] = useState<'desktop' | 'mobile' | null>(null);
  const [dimensionWarning, setDimensionWarning] = useState<string | null>(null);
  const [imageMeta, setImageMeta] = useState<{
    desktopSizeBytes?: number;
    desktopWidth?: number;
    desktopHeight?: number;
    mobileSizeBytes?: number;
    mobileWidth?: number;
    mobileHeight?: number;
  }>({});
  const [previewBroken, setPreviewBroken] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PublicBannerRecord | null>(null);

  const loadBanners = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<{ banners: PublicBannerRecord[] }>('/api/banners');
      setBanners(res.banners || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat daftar banner promosi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadBanners();
  }, [loadBanners]);

  const activeCount = useMemo(
    () => banners.filter((b) => computeEffectiveBannerStatus(b) === 'aktif').length,
    [banners]
  );

  const linkValidation = useMemo(
    () => sanitizeBannerLink(form.linkType, form.linkTarget),
    [form.linkType, form.linkTarget]
  );

  const imageValidation = useMemo(
    () => sanitizeBannerImageUrl(form.desktopImageUrl),
    [form.desktopImageUrl]
  );

  const openCreateModal = () => {
    setEditingId(null);
    setDimensionWarning(null);
    setImageMeta({});
    setPreviewBroken(false);
    setPreviewMode('desktop');
    setForm({
      ...EMPTY_FORM,
      sortOrder: (banners.length + 1) * 10,
    });
    setModalOpen(true);
  };

  const openEditModal = (banner: PublicBannerRecord) => {
    setEditingId(banner.id);
    setDimensionWarning(null);
    setImageMeta({});
    setPreviewBroken(false);
    setPreviewMode('desktop');
    setForm({
      internalTitle: banner.internalTitle,
      altText: banner.altText,
      desktopImageUrl: banner.desktopImageUrl,
      mobileImageUrl: banner.mobileImageUrl || '',
      linkType: banner.linkType || 'none',
      linkTarget: banner.linkTarget || '',
      status: banner.status === 'kedaluwarsa' ? 'aktif' : banner.status,
      sortOrder: banner.sortOrder ?? 10,
      startsAtLocal: isoToDatetimeLocal(banner.startsAt),
      endsAtLocal: isoToDatetimeLocal(banner.endsAt),
      objectFit: banner.objectFit === 'contain' ? 'contain' : 'cover',
      objectPosition:
        banner.objectPosition === 'top' || banner.objectPosition === 'bottom' ? banner.objectPosition : 'center',
      transitionStyle: banner.transitionStyle === 'fade' ? 'fade' : 'slide',
      intervalMs: banner.intervalMs ?? 5500,
      fallbackUrl: banner.fallbackUrl || '',
    });
    setModalOpen(true);
  };

  const handleImageUpload = async (file: File | undefined, target: 'desktop' | 'mobile') => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      notify('Format gambar harus PNG, JPG/JPEG, atau WebP.', 'error');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      notify('Ukuran berkas gambar maksimal 5 MB.', 'error');
      return;
    }

    const dims = await readImageDimensions(file);
    setImageMeta((prev) => ({
      ...prev,
      ...(target === 'desktop'
        ? { desktopSizeBytes: file.size, desktopWidth: dims?.width, desktopHeight: dims?.height }
        : { mobileSizeBytes: file.size, mobileWidth: dims?.width, mobileHeight: dims?.height }),
    }));
    if (target === 'desktop' && dims && dims.height > 0) {
      const ratio = dims.width / dims.height;
      if (Math.abs(ratio - 4) > 0.65) {
        setDimensionWarning(
          `Rasio gambar ${dims.width}×${dims.height} px (${ratio.toFixed(2)}:1). Disarankan 1920×480 px (rasio 4:1) agar tidak terpotong di header.`
        );
      } else {
        setDimensionWarning(null);
      }
    }

    setUploadingField(target);
    try {
      const compressedFile = await compressBannerImageIfNeeded(file, target);
      const uploaded = await apiUploadBannerImage(compressedFile);
      setPreviewBroken(false);
      setForm((prev) => ({
        ...prev,
        ...(target === 'desktop'
          ? { desktopImageUrl: uploaded.url }
          : { mobileImageUrl: uploaded.url }),
      }));
      notify(
        `Gambar ${target === 'desktop' ? 'desktop (4:1)' : 'mobile'} berhasil diunggah dan siap disimpan.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah gambar banner.', 'error');
    } finally {
      setUploadingField(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imageValidation.valid) {
      notify(imageValidation.reason || 'Gambar banner desktop belum valid.', 'error');
      return;
    }
    if (!linkValidation.valid) {
      notify(linkValidation.reason || 'Tautan tujuan banner belum valid.', 'error');
      return;
    }

    const startsAt = datetimeLocalToIso(form.startsAtLocal);
    const endsAt = datetimeLocalToIso(form.endsAtLocal);
    if (startsAt && endsAt && Date.parse(startsAt) > Date.parse(endsAt)) {
      notify('Waktu selesai tayang harus setelah waktu mulai tayang.', 'error');
      return;
    }

    const payload = {
      internalTitle: form.internalTitle.trim(),
      altText: form.altText.trim(),
      desktopImageUrl: form.desktopImageUrl.trim(),
      mobileImageUrl: form.mobileImageUrl.trim() ? form.mobileImageUrl.trim() : null,
      linkType: form.linkType,
      linkTarget: form.linkType === 'none' ? null : form.linkTarget.trim(),
      status: form.status === 'terjadwal' ? 'aktif' : form.status,
      sortOrder: Number(form.sortOrder) || 10,
      startsAt,
      endsAt,
      objectFit: form.objectFit,
      objectPosition: form.objectPosition,
      transitionStyle: form.transitionStyle,
      intervalMs: Math.max(2000, Math.min(20000, Number(form.intervalMs) || 5500)),
      fallbackUrl: form.fallbackUrl.trim() ? form.fallbackUrl.trim() : null,
    };

    setSaving(true);
    try {
      if (editingId) {
        await apiPatch(`/api/banners/${editingId}`, payload);
        notify(`Banner "${payload.internalTitle}" diperbarui.`, 'success');
      } else {
        await apiPost('/api/banners', payload);
        notify(`Banner baru "${payload.internalTitle}" berhasil dibuat.`, 'success');
      }
      setModalOpen(false);
      await loadBanners();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan banner.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickToggleStatus = async (banner: PublicBannerRecord) => {
    const effective = computeEffectiveBannerStatus(banner);
    const nextStatus: BannerStatus = effective === 'aktif' || effective === 'terjadwal' ? 'nonaktif' : 'aktif';
    setTogglingId(banner.id);
    try {
      await apiPatch(`/api/banners/${banner.id}`, { status: nextStatus });
      notify(
        nextStatus === 'aktif'
          ? `Banner "${banner.internalTitle}" diaktifkan di halaman publik.`
          : `Banner "${banner.internalTitle}" dinonaktifkan.`,
        'info'
      );
      await loadBanners();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah status banner.', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    try {
      await apiDelete(`/api/banners/${target.id}`);
      notify(`Banner "${target.internalTitle}" berhasil dihapus.`, 'success');
      await loadBanners();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus banner.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <GlassCard className="p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-[#0284C7]" /> Banner Promosi &amp; Informasi Header (1920×480 / 4:1)
            </h2>
            <p className="text-slate-500 mt-0.5 max-w-2xl">
              Kelola spanduk visual pada bagian paling atas Beranda Publik (/). Gunakan ukuran ideal{' '}
              <span className="font-semibold text-slate-700 dark:text-slate-300 tabular-nums">1920×480 px (rasio 4:1)</span>{' '}
              berformat PNG, JPG, atau WebP (maks. 5 MB). Mendukung 1 banner statis maupun multi-banner carousel otomatis sesuai Urutan Tampil. Saat ini{' '}
              <span className="font-semibold text-[#0284C7] tabular-nums">{activeCount} banner aktif</span>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/"
              className="motion-cta inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
            >
              <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> Lihat di Beranda
            </a>
            <button
              type="button"
              onClick={openCreateModal}
              className="motion-cta inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold"
            >
              <Plus className="w-4 h-4" /> Tambah Banner 4:1
            </button>
          </div>
        </div>

        {loading ? (
          <LoadingSkeleton rows={3} />
        ) : banners.length === 0 ? (
          <EmptyState
            title="Belum ada banner promosi header"
            description="Tambahkan banner ukuran 1920×480 px (4:1) untuk menampilkan pengumuman program, rekrutmen wilayah, atau kegiatan nasional di atas halaman publik."
            actionLabel="Buat Banner Pertama"
            onAction={openCreateModal}
          />
        ) : (
          <div className="space-y-3">
            {banners.map((banner) => {
              const effectiveStatus = computeEffectiveBannerStatus(banner);
              const badge = STATUS_DISPLAY[effectiveStatus] || STATUS_DISPLAY.draft;
              const resolvedLink = resolveBannerHref(banner.linkType, banner.linkTarget);
              const isPublishedToggleOn = effectiveStatus === 'aktif' || effectiveStatus === 'terjadwal';
              return (
                <div
                  key={banner.id}
                  className="motion-card rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center gap-4"
                >
                  <div className="w-full lg:w-72 shrink-0 aspect-[4/1] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950">
                    <img
                      src={banner.desktopImageUrl}
                      alt={banner.altText}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] tabular-nums">
                        <span className={`w-2 h-2 rounded-full ${badge.dot}`} aria-hidden="true" />
                        <span className={badge.text}>{badge.label}</span>
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                        Urutan #{banner.sortOrder}
                      </span>
                      {banner.mobileImageUrl && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-[11px] text-[#0284C7] font-medium">Gambar Mobile Tersedia</span>
                        </>
                      )}
                    </div>

                    <p className="font-bold text-sm text-slate-900 dark:text-white truncate">
                      {banner.internalTitle}
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 line-clamp-1">{banner.altText}</p>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 pt-0.5 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Link2 className="w-3 h-3 text-[#0284C7]" />
                        {resolvedLink ? resolvedLink.href : 'Tanpa tautan'}
                      </span>
                      {(banner.startsAt || banner.endsAt) && (
                        <span className="inline-flex items-center gap-1">
                          <CalendarClock className="w-3 h-3 text-slate-400" />
                          {banner.startsAt ? formatTanggalIndonesia(banner.startsAt, true) : 'Langsung'} —{' '}
                          {banner.endsAt ? formatTanggalIndonesia(banner.endsAt, true) : 'Tanpa batas'}
                        </span>
                      )}
                      {banner.updatedBy && <span>Pembaruan: {banner.updatedBy}</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={togglingId === banner.id}
                      onClick={() => handleQuickToggleStatus(banner)}
                      className={`motion-cta px-3 py-1.5 rounded-xl border font-semibold transition-colors disabled:opacity-50 ${
                        isPublishedToggleOn
                          ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#0284C7]'
                      }`}
                    >
                      {togglingId === banner.id
                        ? 'Memproses...'
                        : isPublishedToggleOn
                        ? 'Nonaktifkan'
                        : 'Tayangkan'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(banner)}
                      aria-label={`Ubah banner ${banner.internalTitle}`}
                      className="motion-cta inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Ubah
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(banner)}
                      aria-label={`Hapus banner ${banner.internalTitle}`}
                      className="motion-cta inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Hapus
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>

      {modalOpen && (
        <GlassCard className="p-5 sm:p-6 space-y-4 border-2 border-[#0284C7]/40">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {editingId ? 'Ubah Banner Promosi Header (4:1)' : 'Tambah Banner Promosi Header (1920×480 px)'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Gunakan visual kontras tinggi dengan teks ringkas agar terbaca jelas di desktop maupun ponsel.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7]"
            >
              Tutup Editor
            </button>
          </div>
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* Live Preview */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#0284C7]" /> Pratinjau Langsung Banner
              </span>
              <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewMode('desktop')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold ${
                    previewMode === 'desktop'
                      ? 'bg-[#0284C7] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Monitor className="w-3 h-3" /> Desktop (4:1)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('mobile')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold ${
                    previewMode === 'mobile'
                      ? 'bg-[#0284C7] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Smartphone className="w-3 h-3" /> Mobile
                </button>
              </div>
            </div>
            <div
              className={`mx-auto rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-sky-50 dark:bg-slate-950 ${
                previewMode === 'mobile' ? 'max-w-[360px] aspect-[16/6]' : 'w-full aspect-[4/1]'
              }`}
            >
              {previewBroken ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-1 p-3 text-center text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30">
                  <p className="font-semibold">Gambar pratinjau gagal dimuat</p>
                  <p className="text-[11px] opacity-85">Periksa kembali URL gambar atau unggah ulang berkas yang valid.</p>
                </div>
              ) : (
                <img
                  src={
                    previewMode === 'mobile' && form.mobileImageUrl.trim()
                      ? form.mobileImageUrl.trim()
                      : form.desktopImageUrl.trim() || '/assets/banners/banner-satu-dpbi-default.svg'
                  }
                  alt={form.altText || 'Pratinjau Banner Header'}
                  referrerPolicy="no-referrer"
                  onLoad={(e) => {
                    setPreviewBroken(false);
                    const img = e.currentTarget;
                    if (img.naturalWidth && img.naturalHeight) {
                      setImageMeta((prev) => ({
                        ...prev,
                        ...(previewMode === 'mobile' && form.mobileImageUrl.trim()
                          ? { mobileWidth: img.naturalWidth, mobileHeight: img.naturalHeight }
                          : { desktopWidth: img.naturalWidth, desktopHeight: img.naturalHeight }),
                      }));
                    }
                  }}
                  onError={(e) => {
                    const fb = form.fallbackUrl.trim();
                    if (fb && e.currentTarget.getAttribute('src') !== fb) {
                      e.currentTarget.src = fb;
                      return;
                    }
                    setPreviewBroken(true);
                  }}
                  className={`w-full h-full ${form.objectFit === 'contain' ? 'object-contain' : 'object-cover'} ${
                    form.objectPosition === 'top'
                      ? 'object-top'
                      : form.objectPosition === 'bottom'
                      ? 'object-bottom'
                      : 'object-center'
                  }`}
                />
              )}
            </div>
            {(imageMeta.desktopWidth || imageMeta.mobileWidth || imageMeta.desktopSizeBytes) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {imageMeta.desktopWidth && imageMeta.desktopHeight && (
                  <span>
                    Desktop: {imageMeta.desktopWidth}×{imageMeta.desktopHeight} px (rasio {(imageMeta.desktopWidth / imageMeta.desktopHeight).toFixed(2)}:1)
                  </span>
                )}
                {imageMeta.desktopSizeBytes && (
                  <span>Berkas Desktop: {(imageMeta.desktopSizeBytes / 1024).toFixed(1)} KB</span>
                )}
                {imageMeta.mobileWidth && imageMeta.mobileHeight && (
                  <span>
                    Mobile: {imageMeta.mobileWidth}×{imageMeta.mobileHeight} px
                  </span>
                )}
                {imageMeta.mobileSizeBytes && (
                  <span>Berkas Mobile: {(imageMeta.mobileSizeBytes / 1024).toFixed(1)} KB</span>
                )}
              </div>
            )}
            {dimensionWarning && (
              <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                {dimensionWarning}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Judul Internal Banner *</label>
              <input
                required
                maxLength={140}
                value={form.internalTitle}
                onChange={(e) => setForm({ ...form, internalTitle: e.target.value })}
                placeholder="Mis. Seleksi Duta Nasional 2026"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Teks Alternatif (Alt Text Aksesibilitas) *</label>
              <input
                required
                maxLength={220}
                value={form.altText}
                onChange={(e) => setForm({ ...form, altText: e.target.value })}
                placeholder="Deskripsi singkat isi visual banner"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
          </div>

          {/* Desktop 4:1 image upload & URL */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">Gambar Utama Desktop (Rasio Ideal 4:1 / 1920×480 px) *</p>
                <p className="text-[11px] text-slate-500">Unggah file PNG/JPG/WebP (maks 5 MB) atau gunakan aset preset.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      desktopImageUrl: '/assets/banners/banner-satu-dpbi-default.svg',
                    }))
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                >
                  Pakai Template 4:1
                </button>
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold">
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingField === 'desktop' ? 'Mengunggah...' : 'Unggah Gambar'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={uploadingField !== null}
                    onChange={(e) => {
                      handleImageUpload(e.target.files?.[0], 'desktop');
                      e.currentTarget.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
            <input
              required
              value={form.desktopImageUrl}
              onChange={(e) => setForm({ ...form, desktopImageUrl: e.target.value })}
              placeholder="/api/public/banners/assets/... atau https://..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-[11px]"
            />
            {!imageValidation.valid && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">{imageValidation.reason}</p>
            )}
          </div>

          {/* Optional Mobile Banner */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">Gambar Khusus Mobile (Opsional)</p>
                <p className="text-[11px] text-slate-500">Jika kosong, tampilan ponsel otomatis menyesuaikan gambar desktop 4:1 secara responsif.</p>
              </div>
              <div className="flex items-center gap-2">
                {form.mobileImageUrl && (
                  <button
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, mobileImageUrl: '' }))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold"
                  >
                    Hapus Gambar Mobile
                  </button>
                )}
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold">
                  <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                  {uploadingField === 'mobile' ? 'Mengunggah...' : 'Unggah Mobile'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={uploadingField !== null}
                    onChange={(e) => {
                      handleImageUpload(e.target.files?.[0], 'mobile');
                      e.currentTarget.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
            <input
              value={form.mobileImageUrl}
              onChange={(e) => setForm({ ...form, mobileImageUrl: e.target.value })}
              placeholder="Opsional — kosongkan untuk menggunakan versi desktop"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-[11px]"
            />
          </div>

          {/* Link Destination */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Tipe Tautan Klik</label>
                <select
                  value={form.linkType}
                  onChange={(e) => {
                    const nextType = e.target.value as BannerLinkType;
                    setForm((prev) => ({
                      ...prev,
                      linkType: nextType,
                      linkTarget: nextType === 'none' ? '' : prev.linkTarget || (nextType === 'program' ? '/program/behind-the-culture' : nextType === 'internal' ? '/program' : 'https://'),
                    }));
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="none">Tanpa Tautan (Hanya Tampil)</option>
                  <option value="internal">Halaman Portal Internal (/...)</option>
                  <option value="program">Program Unggulan (/program/...)</option>
                  <option value="external">Tautan Eksternal (HTTPS)</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">
                  Target Tautan {form.linkType !== 'none' && '*'}
                </label>
                <input
                  disabled={form.linkType === 'none'}
                  required={form.linkType !== 'none'}
                  value={form.linkTarget}
                  onChange={(e) => setForm({ ...form, linkTarget: e.target.value })}
                  placeholder={
                    form.linkType === 'external'
                      ? 'https://dpbi.or.id'
                      : form.linkType === 'program'
                      ? '/program/behind-the-culture'
                      : '/program'
                  }
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-50 font-mono text-[11px]"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 mr-1">Pintasan Rute:</span>
              {QUICK_LINK_PRESETS.map((preset) => (
                <button
                  key={preset.target}
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({ ...prev, linkType: preset.type, linkTarget: preset.target }))
                  }
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:border-[#0284C7]"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {!linkValidation.valid && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">{linkValidation.reason}</p>
            )}
            {form.linkType === 'external' && linkValidation.valid && (
              <p className="text-[11px] text-slate-500 flex items-center gap-1">
                <ExternalLink className="w-3 h-3 text-[#0284C7]" /> Tautan eksternal akan dibuka di tab baru dengan perlindungan rel=&quot;noopener noreferrer&quot;.
              </p>
            )}
          </div>

          {/* Status, Order & Schedule */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold mb-1">Status Tayang</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as BannerStatus })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="draft">Draft (Belum Tayang)</option>
                <option value="aktif">Aktif Tayang</option>
                <option value="nonaktif">Nonaktif</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Urutan Tampil</label>
              <input
                type="number"
                min={0}
                max={9999}
                value={form.sortOrder}
                onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Mulai Tayang (Opsional)</label>
              <input
                type="datetime-local"
                value={form.startsAtLocal}
                onChange={(e) => setForm({ ...form, startsAtLocal: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Selesai Tayang (Opsional)</label>
              <input
                type="datetime-local"
                value={form.endsAtLocal}
                onChange={(e) => setForm({ ...form, endsAtLocal: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
          </div>

          {/* Display Fit, Position & Carousel Options */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
            <p className="font-semibold text-slate-900 dark:text-white">Penyesuaian Gambar &amp; Pengaturan Carousel Multi-Banner</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold mb-1">Mode Fit Gambar</label>
                <select
                  value={form.objectFit}
                  onChange={(e) => setForm({ ...form, objectFit: e.target.value as 'cover' | 'contain' })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="cover">Cover (Penuh 4:1)</option>
                  <option value="contain">Contain (Utuh Tanpa Terpotong)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Posisi Fokus</label>
                <select
                  value={form.objectPosition}
                  onChange={(e) => setForm({ ...form, objectPosition: e.target.value as 'center' | 'top' | 'bottom' })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="center">Tengah (Center)</option>
                  <option value="top">Atas (Top)</option>
                  <option value="bottom">Bawah (Bottom)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Efek Transisi Slide</label>
                <select
                  value={form.transitionStyle}
                  onChange={(e) => setForm({ ...form, transitionStyle: e.target.value as 'slide' | 'fade' })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="slide">Slide (Geser Halus)</option>
                  <option value="fade">Fade (Pudar Halus)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Durasi Auto-Slide (ms)</label>
                <input
                  type="number"
                  min={2000}
                  max={20000}
                  step={500}
                  value={form.intervalMs}
                  onChange={(e) => setForm({ ...form, intervalMs: Number(e.target.value) || 5500 })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">URL Gambar Cadangan / Fallback (Opsional)</label>
              <input
                value={form.fallbackUrl}
                onChange={(e) => setForm({ ...form, fallbackUrl: e.target.value })}
                placeholder="/assets/banners/banner-satu-dpbi-default.svg atau https://..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-[11px]"
              />
            </div>
          </div>

          <FormActionFooter
            hasUnsavedChanges
            onCancel={() => setModalOpen(false)}
            submitLabel={saving ? 'Menyimpan...' : editingId ? 'Simpan Perubahan Banner' : 'Simpan & Tambah Banner'}
            loading={saving}
            disabled={uploadingField !== null}
          />
        </form>
        </GlassCard>
      )}

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Hapus Banner Promosi?"
        message={
          confirmDelete
            ? `Banner "${confirmDelete.internalTitle}" akan dihapus secara permanen dari portal publik.`
            : ''
        }
        danger
        confirmLabel="Ya, Hapus Banner"
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
