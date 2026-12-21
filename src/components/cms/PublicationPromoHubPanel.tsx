import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ExternalLink,
  Lock,
  Mail,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import { apiGet, apiPost } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { INDONESIA_PROVINCES } from '../../lib/provinces';
import { formatTanggalIndonesia } from '../../lib/rbac';
import { Badge, EmptyState, GlassCard, LoadingSkeleton, Modal, SearchBar } from '../ui';

interface HubPublicationItem {
  id: string;
  contentType: 'berita' | 'artikel' | 'opini' | 'analisis' | 'edukasi' | 'ulasan' | 'pengumuman' | 'dokumentasi' | 'program';
  title: string;
  subtitle?: string;
  category?: string;
  authorName?: string;
  slug?: string;
  status: string;
  approvalStatus?: string;
  approvalStage?: string;
  publishedAt?: string | null;
  promoEligible: boolean;
  promoBlockedReason: string | null;
}

interface HubDistribution {
  id: string;
  contentType: string;
  contentId: string;
  contentTitle: string;
  promoTitle: string;
  targetChannels: string[];
  sendEmail: boolean;
  emailCampaignId: string | null;
  status: string;
  recipientCount: number;
  channelPostsCount: number;
  dispatchedByName: string;
  createdAt: string;
  cancelledAt: string | null;
}

interface HubChannel {
  id: string;
  name: string;
  roomKind: string;
  provinceCode: string | null;
}

const CONTENT_TYPE_LABELS: Record<string, string> = {
  berita: 'Berita',
  artikel: 'Artikel',
  opini: 'Opini',
  analisis: 'Analisis',
  edukasi: 'Edukasi',
  ulasan: 'Ulasan',
  pengumuman: 'Pengumuman',
  dokumentasi: 'Dokumentasi Galeri',
  program: 'Program Kerja',
};

export function PublicationPromoHubPanel() {
  const { notify } = useAuth();
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<HubPublicationItem[]>([]);
  const [distributions, setDistributions] = useState<HubDistribution[]>([]);
  const [channels, setChannels] = useState<HubChannel[]>([]);

  const [contentTypeFilter, setContentTypeFilter] = useState('all');
  const [eligibilityFilter, setEligibilityFilter] = useState('all');
  const [searchQ, setSearchQ] = useState('');

  // Promo modal state
  const [activeItem, setActiveItem] = useState<HubPublicationItem | null>(null);
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);
  const [sendEmail, setSendEmail] = useState(false);
  const [includePartners, setIncludePartners] = useState(false);
  const [provinceCode, setProvinceCode] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [previewData, setPreviewData] = useState<{
    copy: { promoTitle: string; promoSummary: string; channelMessageBody: string; publicPath: string };
    audience: { eligibleRecipientCount: number; totalMatched: number; optedOutExcludedCount: number; cappedRecentCount: number };
    duplicateWarning: string | null;
  } | null>(null);
  const [promoTitleDraft, setPromoTitleDraft] = useState('');
  const [promoSummaryDraft, setPromoSummaryDraft] = useState('');
  const [channelBodyDraft, setChannelBodyDraft] = useState('');
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const loadHub = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (contentTypeFilter !== 'all') qs.set('contentType', contentTypeFilter);
      if (eligibilityFilter !== 'all') qs.set('status', eligibilityFilter);
      if (searchQ.trim()) qs.set('q', searchQ.trim());
      const res = await apiGet<{
        items: HubPublicationItem[];
        distributions: HubDistribution[];
        availableChannels: HubChannel[];
      }>(`/api/v49/publications/hub?${qs.toString()}`);
      setItems(res.items || []);
      setDistributions(res.distributions || []);
      setChannels(res.availableChannels || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat pusat publikasi & promosi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [contentTypeFilter, eligibilityFilter, searchQ, notify]);

  useEffect(() => {
    void loadHub();
  }, [loadHub]);

  const runPreview = async (
    item: HubPublicationItem,
    opts?: { channels?: string[]; email?: boolean; partners?: boolean; prov?: string }
  ) => {
    setPreviewLoading(true);
    try {
      const chIds = opts?.channels ?? selectedChannels;
      const emailFlag = opts?.email ?? sendEmail;
      const partnerFlag = opts?.partners ?? includePartners;
      const provVal = opts?.prov ?? provinceCode;
      const res = await apiPost<{
        ok: boolean;
        copy: { promoTitle: string; promoSummary: string; channelMessageBody: string; publicPath: string };
        audience: { eligibleRecipientCount: number; totalMatched: number; optedOutExcludedCount: number; cappedRecentCount: number };
        duplicateWarning: string | null;
      }>(`/api/v49/publications/${encodeURIComponent(item.contentType)}/${encodeURIComponent(item.id)}/promo-preview`, {
        targetChannelIds: chIds,
        sendEmail: emailFlag,
        includeVerifiedPartners: partnerFlag,
        provinceCode: provVal || undefined,
      });
      setPreviewData(res);
      setPromoTitleDraft(res.copy.promoTitle);
      setPromoSummaryDraft(res.copy.promoSummary);
      setChannelBodyDraft(res.copy.channelMessageBody);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyusun pratinjau promosi.', 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const openPromoModal = async (item: HubPublicationItem) => {
    const defaultCh = channels.filter((c) => c.roomKind === 'channel').slice(0, 1).map((c) => c.id);
    setActiveItem(item);
    setSelectedChannels(defaultCh);
    setSendEmail(false);
    setIncludePartners(false);
    setProvinceCode('');
    setPreviewData(null);
    await runPreview(item, { channels: defaultCh, email: false, partners: false, prov: '' });
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeItem) return;
    if (selectedChannels.length === 0 && !sendEmail) {
      notify('Pilih minimal 1 channel obrolan atau aktifkan pengiriman email opt-in.', 'error');
      return;
    }
    setDispatching(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        channelPostsCount: number;
        recipientCount: number;
      }>(`/api/v49/publications/${encodeURIComponent(activeItem.contentType)}/${encodeURIComponent(activeItem.id)}/promo-dispatch`, {
        targetChannelIds: selectedChannels,
        sendEmail,
        includeVerifiedPartners: includePartners,
        provinceCode: provinceCode || undefined,
        promoTitle: promoTitleDraft.trim(),
        promoSummary: promoSummaryDraft.trim(),
        channelMessageBody: channelBodyDraft.trim(),
      });
      notify(
        `Promosi berhasil didistribusikan ke ${res.channelPostsCount} channel/grup dan ${res.recipientCount} penerima email opt-in.`,
        'success'
      );
      setActiveItem(null);
      await loadHub();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mendistribusikan promosi.', 'error');
    } finally {
      setDispatching(false);
    }
  };

  const handleCancelDist = async (distId: string) => {
    setCancellingId(distId);
    try {
      await apiPost(`/api/v49/publications/distributions/${encodeURIComponent(distId)}/cancel`, {});
      notify('Distribusi promosi berhasil dihentikan/dibatalkan.', 'success');
      await loadHub();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membatalkan distribusi.', 'error');
    } finally {
      setCancellingId(null);
    }
  };

  const eligibleCount = items.filter((i) => i.promoEligible).length;
  const blockedCount = items.length - eligibleCount;

  return (
    <div className="space-y-5 text-xs">
      <GlassCard className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Megaphone className="w-4 h-4 text-[#0284C7]" /> Pusat Publikasi Terpadu &amp; Promosi Otomatis
            </h2>
            <p className="text-slate-500 mt-0.5">
              Mengelola distribusi lintas Berita, Artikel, Opini, Pengumuman, Dokumentasi, dan Program Kerja. Promosi otomatis hanya aktif untuk konten yang telah <strong>disetujui dan terbit</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={loadHub}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang Hub
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
            <p className="text-[11px] text-slate-500">Total Publikasi</p>
            <p className="text-xl font-bold tabular-nums">{items.length}</p>
          </div>
          <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20">
            <p className="text-[11px] text-emerald-700 dark:text-emerald-300">Siap Promosi (Terbit)</p>
            <p className="text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{eligibleCount}</p>
          </div>
          <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20">
            <p className="text-[11px] text-amber-700 dark:text-amber-300">Terkunci (Draft / Tinjauan)</p>
            <p className="text-xl font-bold tabular-nums text-amber-700 dark:text-amber-300">{blockedCount}</p>
          </div>
          <div className="p-3 rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50/50 dark:bg-sky-950/20">
            <p className="text-[11px] text-[#0284C7]">Riwayat Distribusi</p>
            <p className="text-xl font-bold tabular-nums text-[#0284C7]">{distributions.length}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <SearchBar value={searchQ} onChange={setSearchQ} placeholder="Cari judul, kategori, atau penulis..." />
          <select
            value={contentTypeFilter}
            onChange={(e) => setContentTypeFilter(e.target.value)}
            aria-label="Filter jenis konten publikasi"
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
          >
            <option value="all">Semua Jenis Publikasi</option>
            <option value="berita">Berita</option>
            <option value="artikel">Artikel</option>
            <option value="opini">Opini</option>
            <option value="analisis">Analisis</option>
            <option value="edukasi">Edukasi</option>
            <option value="ulasan">Ulasan</option>
            <option value="pengumuman">Pengumuman</option>
            <option value="dokumentasi">Dokumentasi Galeri</option>
            <option value="program">Program Kerja</option>
          </select>
          <select
            value={eligibilityFilter}
            onChange={(e) => setEligibilityFilter(e.target.value)}
            aria-label="Filter kelayakan promosi"
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
          >
            <option value="all">Semua Status Kelayakan</option>
            <option value="eligible">Siap Dipromosikan (Disetujui &amp; Terbit)</option>
            <option value="draft">Terkunci (Belum Disetujui / Draft)</option>
          </select>
        </div>

        {loading ? (
          <LoadingSkeleton rows={5} />
        ) : items.length === 0 ? (
          <EmptyState title="Belum ada publikasi" description="Belum ada konten publikasi yang cocok dengan filter." />
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-[520px] overflow-y-auto pr-1">
            {items.map((it) => (
              <div key={`${it.contentType}-${it.id}`} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="sky">{CONTENT_TYPE_LABELS[it.contentType] || it.contentType}</Badge>
                    <Badge tone={it.promoEligible ? 'emerald' : 'amber'}>{it.status}</Badge>
                    {it.promoEligible ? (
                      <Badge tone="emerald">Siap Promosi</Badge>
                    ) : (
                      <Badge tone="neutral">Promosi Terkunci</Badge>
                    )}
                  </div>
                  <p className="font-bold text-slate-900 dark:text-white text-sm truncate">{it.title}</p>
                  <p className="text-[11px] text-slate-500">
                    {it.category || 'Umum'} {it.authorName ? `· ${it.authorName}` : ''}
                    {it.publishedAt ? ` · ${formatTanggalIndonesia(it.publishedAt, true)}` : ''}
                  </p>
                  {!it.promoEligible && it.promoBlockedReason && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1">
                      <Lock className="w-3 h-3 shrink-0" /> {it.promoBlockedReason}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!it.promoEligible}
                    onClick={() => openPromoModal(it)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold ${
                      it.promoEligible
                        ? 'bg-[#0284C7] hover:bg-[#0369A1] text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {it.promoEligible ? 'Pratinjau & Promosikan' : 'Belum Memenuhi Syarat'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      {/* Distribution Log */}
      <GlassCard className="p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          Riwayat Distribusi Promosi &amp; Penghentian ({distributions.length})
        </h3>
        {distributions.length === 0 ? (
          <EmptyState title="Belum ada riwayat promosi" description="Distribusi ke channel obrolan dan email opt-in akan tercatat di sini." />
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-96 overflow-y-auto">
            {distributions.map((d) => (
              <div key={d.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="sky">{CONTENT_TYPE_LABELS[d.contentType] || d.contentType}</Badge>
                    <Badge tone={d.status === 'dibatalkan' ? 'rose' : d.status === 'siap_promosi' ? 'amber' : 'emerald'}>
                      {d.status === 'siap_promosi' ? 'siap_promosi (otomatis)' : d.status}
                    </Badge>
                    <span className="font-bold text-slate-900 dark:text-white truncate">{d.promoTitle}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {d.channelPostsCount} channel/grup · {d.recipientCount} penerima email opt-in · Oleh {d.dispatchedByName} · {formatTanggalIndonesia(d.createdAt, true)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {d.status === 'siap_promosi' && (
                    <button
                      type="button"
                      onClick={() => {
                        const matched = items.find((i) => i.id === d.contentId && i.contentType === d.contentType);
                        if (matched) {
                          void openPromoModal(matched);
                        } else {
                          void openPromoModal({
                            id: d.contentId,
                            contentType: d.contentType as HubPublicationItem['contentType'],
                            title: d.contentTitle || d.promoTitle,
                            status: 'terbit',
                            promoEligible: true,
                            promoBlockedReason: null,
                          });
                        }
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold hover:bg-[#0369A1]"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Promosikan Sekarang
                    </button>
                  )}
                  {d.status !== 'dibatalkan' && (
                    <button
                      type="button"
                      disabled={cancellingId === d.id}
                      onClick={() => handleCancelDist(d.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-300 text-rose-600 font-semibold hover:bg-rose-50 shrink-0"
                    >
                      <Ban className="w-3.5 h-3.5" /> Batalkan / Hentikan
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      {/* Promo Preview & Dispatch Modal */}
      <Modal
        open={Boolean(activeItem)}
        onClose={() => setActiveItem(null)}
        title={`Pratinjau & Distribusi Promosi: ${activeItem?.title || ''}`}
        maxWidth="max-w-2xl"
      >
        {activeItem && (
          <form onSubmit={handleDispatch} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-[#0284C7]" /> Target Saluran &amp; Grup Obrolan
                </p>
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {channels.length === 0 ? (
                    <p className="text-slate-500">Belum ada channel atau grup obrolan aktif.</p>
                  ) : (
                    channels.map((ch) => {
                      const checked = selectedChannels.includes(ch.id);
                      return (
                        <label key={ch.id} className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedChannels((prev) =>
                                e.target.checked ? [...prev, ch.id] : prev.filter((x) => x !== ch.id)
                              )
                            }
                          />
                          <span className="truncate font-medium">{ch.name}</span>
                          <Badge tone="neutral">{ch.roomKind}</Badge>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-[#0284C7]" /> Pengiriman Email Opt-In &amp; Target
                </p>
                <label className="flex items-center gap-2 cursor-pointer font-semibold">
                  <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
                  <span>Kirim Buletin Email (Hanya Pengguna Opt-In)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={includePartners} onChange={(e) => setIncludePartners(e.target.checked)} />
                  <span>Sertakan Akun Mitra Terverifikasi</span>
                </label>
                <select
                  value={provinceCode}
                  onChange={(e) => setProvinceCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="">Seluruh Provinsi (Nasional)</option>
                  {INDONESIA_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>{p.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={previewLoading}
                  onClick={() => runPreview(activeItem)}
                  className="px-3 py-1.5 rounded-lg border border-[#0284C7] text-[#0284C7] font-semibold"
                >
                  {previewLoading ? 'Menghitung...' : 'Hitung Ulang Pratinjau & Dedupe'}
                </button>
              </div>
            </div>

            {previewData && (
              <div className="space-y-2.5">
                {previewData.duplicateWarning && (
                  <div className="p-2.5 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{previewData.duplicateWarning}</span>
                  </div>
                )}

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span>
                    Target email opt-in siap kirim: <strong>{previewData.audience.eligibleRecipientCount}</strong> dari {previewData.audience.totalMatched} cocok
                  </span>
                  <span className="text-slate-500">
                    Opt-out dikecualikan: {previewData.audience.optedOutExcludedCount} · Capped (24j): {previewData.audience.cappedRecentCount}
                  </span>
                </div>

                <label className="block font-semibold">
                  Judul Promosi *
                  <input
                    required
                    value={promoTitleDraft}
                    onChange={(e) => setPromoTitleDraft(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </label>

                <label className="block font-semibold">
                  Ringkasan Promosi Email
                  <textarea
                    rows={2}
                    value={promoSummaryDraft}
                    onChange={(e) => setPromoSummaryDraft(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </label>

                <label className="block font-semibold">
                  Teks Siaran Channel Obrolan
                  <textarea
                    rows={4}
                    value={channelBodyDraft}
                    onChange={(e) => setChannelBodyDraft(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </label>

                <p className="text-[11px] text-slate-500 flex items-center gap-1">
                  <ExternalLink className="w-3 h-3" /> Tautan Publik Kanonik: <code className="text-[#0284C7]">{previewData.copy.publicPath}</code>
                </p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button type="button" onClick={() => setActiveItem(null)} className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">
                Batal
              </button>
              <button
                type="submit"
                disabled={dispatching || (selectedChannels.length === 0 && !sendEmail)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {dispatching ? 'Mendistribusikan...' : 'Terbitkan & Kirim Promosi'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
