import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  FileWarning,
  History,
  RefreshCw,
  Send,
  ShieldAlert,
  UserCog,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet, apiPatch, apiPost } from '../lib/api';
import { formatTanggalIndonesia, ROLE_LABELS } from '../lib/rbac';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import type { ApprovalHistoryRecord, ApprovalQueueItem, RoleCode, TwoPersonApprovalRecord } from '../lib/types';
import { SafeMarkdownView } from '../components/cms/MarkdownRenderer';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  PageContainer,
  PageHeader,
  SearchBar,
  Select,
  Skeleton,
  StatusIndicator,
  Textarea,
} from '../components/ui';
import { PageShellHeader } from '../components/ui/PageScaffold';
import { ProcessTracker } from '../components/ProcessTracker';

const TYPE_LABELS: Record<ApprovalQueueItem['itemType'], string> = {
  proposal: 'Proposal Kegiatan',
  lkl: 'Laporan Kegiatan (LKL)',
  coordinator_report: 'Laporan Koordinator',
  account_request: 'Permintaan Akun',
  handover: 'Serah Terima Wilayah',
};

const REASSIGNABLE_ROLES: { value: RoleCode; label: string }[] = [
  { value: 'koordinator_wilayah', label: ROLE_LABELS.koordinator_wilayah },
  { value: 'pengurus_nasional', label: ROLE_LABELS.pengurus_nasional },
  { value: 'sekretariat_nasional', label: ROLE_LABELS.sekretariat_nasional },
  { value: 'penanggung_jawab', label: ROLE_LABELS.penanggung_jawab },
  { value: 'wakil_super_admin', label: ROLE_LABELS.wakil_super_admin },
  { value: 'super_admin', label: ROLE_LABELS.super_admin },
];

interface ApprovalHistoryEntry extends ApprovalHistoryRecord {
  diff?: Record<string, { before?: unknown; after?: unknown }> | null;
}

function getSlaCountdownLabel(slaDueAt: string | null, isOverdue: boolean, status: string): string {
  if (['disetujui', 'diterima', 'ditolak', 'dibatalkan', 'diarsipkan'].includes(status)) {
    return 'Selesai';
  }
  if (!slaDueAt) return 'Tanpa batas SLA';
  const diffMs = Date.parse(slaDueAt) - Date.now();
  if (Number.isNaN(diffMs)) return 'SLA aktif';
  const absHours = Math.max(1, Math.round(Math.abs(diffMs) / 3600000));
  if (diffMs < 0 || isOverdue) {
    return absHours >= 24 ? `Lewat ${Math.floor(absHours / 24)}h ${absHours % 24}j` : `Lewat ${absHours} jam`;
  }
  return absHours >= 24 ? `Sisa ${Math.floor(absHours / 24)}h ${absHours % 24}j` : `Sisa ${absHours} jam`;
}

function getStagesForItem(item: ApprovalQueueItem): { labels: string[]; activeIdx: number; isRevision: boolean; isStopped: boolean } {
  const s = item.status;
  const isRevision = s === 'perlu_revisi' || s === 'perlu_kelengkapan';
  const isStopped = s === 'ditolak' || s === 'dibatalkan';
  if (item.itemType === 'proposal') {
    const labels = ['Pengajuan', 'Wilayah', 'Nasional', 'Selesai'];
    let activeIdx = 0;
    if (s === 'pemeriksaan_administrasi' || s === 'pemeriksaan_wilayah' || isRevision) activeIdx = 1;
    else if (s === 'menunggu_persetujuan_nasional') activeIdx = 2;
    else if (s === 'disetujui' || isStopped) activeIdx = 3;
    return { labels, activeIdx, isRevision, isStopped };
  }
  if (item.itemType === 'lkl' || item.itemType === 'coordinator_report') {
    const labels = ['Terkirim', 'Pemeriksaan', 'Putusan'];
    let activeIdx = 1;
    if (s === 'diterima' || isStopped) activeIdx = 2;
    else if (isRevision) activeIdx = 1;
    return { labels, activeIdx, isRevision, isStopped };
  }
  const labels = ['Masuk', 'Keputusan'];
  const activeIdx = s === 'disetujui' || isStopped ? 1 : 0;
  return { labels, activeIdx, isRevision, isStopped };
}

function StageProgressBar({ item, compact = false }: { item: ApprovalQueueItem; compact?: boolean }) {
  const { labels, activeIdx, isRevision, isStopped } = getStagesForItem(item);
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        {labels.map((lbl, idx) => {
          const passed = idx <= activeIdx;
          const color =
            isStopped && idx === activeIdx
              ? 'bg-rose-500'
              : isRevision && idx === activeIdx
              ? 'bg-amber-500'
              : passed
              ? 'bg-[#0284C7]'
              : 'bg-slate-200 dark:bg-slate-700';
          return (
            <div key={lbl} className="flex-1 min-w-0">
              <div className={`h-1.5 rounded-full ${color}`} title={lbl} />
              {!compact && (
                <p
                  className={`text-[10px] mt-1 truncate ${
                    idx === activeIdx
                      ? 'font-semibold text-slate-800 dark:text-slate-100'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {idx + 1}. {lbl}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {compact && (
        <p className="text-[10px] text-slate-500 dark:text-slate-400">
          Tahap {activeIdx + 1}/{labels.length}: {labels[activeIdx]}
        </p>
      )}
    </div>
  );
}

export function ApprovalCenterPage() {
  const { user, can, navigate, notify } = useAuth();
  const [items, setItems] = useState<ApprovalQueueItem[]>([]);
  const [summary, setSummary] = useState({
    totalCount: 0,
    overdueCount: 0,
    revisionCount: 0,
    byType: { proposal: 0, lkl: 0, coordinator_report: 0, account_request: 0, handover: 0 },
  });
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState<'pending' | 'overdue' | 'revisi' | 'all'>('pending');
  const [filterType, setFilterType] = useState<string>('semua');
  const [filterProv, setFilterProv] = useState<string>('');
  const [search, setSearch] = useState('');

  const [selected, setSelected] = useState<ApprovalQueueItem | null>(null);
  const [history, setHistory] = useState<ApprovalHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [reason, setReason] = useState('');
  const [targetRole, setTargetRole] = useState<RoleCode>('pengurus_nasional');
  const [escalateTo, setEscalateTo] = useState('Super Admin & Penanggung Jawab');
  const [submitting, setSubmitting] = useState(false);
  const [confirmAction, setConfirmAction] = useState<null | {
    action: 'reject' | 'cancel' | 'approve';
    title: string;
    message: string;
    danger: boolean;
  }>(null);
  const [twoPersonList, setTwoPersonList] = useState<TwoPersonApprovalRecord[]>([]);
  const [decidingTpaId, setDecidingTpaId] = useState<string | null>(null);
  const [tpaNoteMap, setTpaNoteMap] = useState<Record<string, string>>({});
  const canViewTwoPerson = ['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user?.role || '');

  // Additional editorial & content approval queues
  const [queueTab, setQueueTab] = useState<'operasional' | 'berita' | 'formulir'>('operasional');
  const [blogQueue, setBlogQueue] = useState<Record<string, unknown>[]>([]);
  const [blogNoteMap, setBlogNoteMap] = useState<Record<string, string>>({});
  const [previewBlogPost, setPreviewBlogPost] = useState<Record<string, unknown> | null>(null);
  const [decidingBlogId, setDecidingBlogId] = useState<string | null>(null);

  const [formQueue, setFormQueue] = useState<Record<string, unknown>[]>([]);
  const [formNoteMap, setFormNoteMap] = useState<Record<string, string>>({});
  const [decidingFormId, setDecidingFormId] = useState<string | null>(null);

  const canModerateContent = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user?.role || '');
  const canApproveNationalForms = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user?.role || '');

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        type: filterType,
        status: filterStatus,
        ...(filterProv ? { provinceCode: filterProv } : {}),
      });
      const res = await apiGet<{
        items: ApprovalQueueItem[];
        summary: typeof summary;
      }>(`/api/approval-center?${qs.toString()}`);
      setItems(res.items || []);
      setSummary(res.summary);
      if (canViewTwoPerson) {
        const tpaRes = await apiGet<{ approvals: TwoPersonApprovalRecord[] }>('/api/two-person-approvals').catch(() => ({
          approvals: [],
        }));
        setTwoPersonList(tpaRes.approvals || []);
      }
      if (canModerateContent) {
        const blogRes = await apiGet<{ posts: Record<string, unknown>[] }>('/api/v47/blog').catch(() => ({ posts: [] }));
        setBlogQueue((blogRes.posts || []).filter((p) => String(p.status) === 'ditinjau'));
      }
      if (canApproveNationalForms) {
        const formRes = await apiGet<{ forms: Record<string, unknown>[] }>('/api/v47/forms').catch(() => ({ forms: [] }));
        setFormQueue((formRes.forms || []).filter((f) => String(f.approvalStatus) === 'menunggu_nasional'));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat antrean persetujuan.', 'error');
    } finally {
      setLoading(false);
    }
  }, [filterType, filterStatus, filterProv, canViewTwoPerson, canModerateContent, canApproveNationalForms, notify]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.referenceNumber.toLowerCase().includes(q) ||
        i.applicantName.toLowerCase().includes(q) ||
        (i.provinceName || '').toLowerCase().includes(q)
    );
  }, [items, search]);

  const openReviewModal = useCallback(
    async (item: ApprovalQueueItem) => {
      setSelected(item);
      setReason('');
      setHistory([]);
      setHistoryLoading(true);
      try {
        const res = await apiGet<{ history: ApprovalHistoryEntry[] }>(
          `/api/approval-center/${item.itemType}/${item.id}/history`
        );
        setHistory(res.history || []);
      } catch {
        setHistory([]);
      } finally {
        setHistoryLoading(false);
      }
    },
    []
  );

  const executeAction = async (
    action:
      | 'approve'
      | 'advance_stage'
      | 'reject'
      | 'request_revision'
      | 'request_completeness'
      | 'reassign'
      | 'escalate'
      | 'cancel'
  ) => {
    if (!selected) return;
    if (
      ['approve', 'reject', 'request_revision', 'request_completeness', 'cancel', 'escalate'].includes(action) &&
      reason.trim().length < 8
    ) {
      notify('Catatan / alasan keputusan wajib diisi minimal 8 karakter.', 'warning');
      return;
    }
    if (action === 'reassign' && reason.trim().length < 3) {
      notify('Alasan pengalihan peninjau wajib diisi minimal 3 karakter.', 'warning');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiPost<{ ok: boolean; message?: string; status?: string }>(
        `/api/approval-center/${selected.itemType}/${selected.id}/action`,
        {
          action,
          reason: reason.trim(),
          targetRole: action === 'reassign' ? targetRole : undefined,
          escalateTo: action === 'escalate' ? escalateTo.trim() : undefined,
        }
      );
      notify(res.message || `Tindakan persetujuan berhasil disimpan (${res.status || 'selesai'}).`, 'success');
      setConfirmAction(null);
      setSelected(null);
      setReason('');
      await loadQueue();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses tindakan persetujuan.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const canApprove = can('persetujuan', 'approve');
  const canReject = can('persetujuan', 'reject');
  const canReview = can('persetujuan', 'review');

  return (
    <PageContainer>
      <PageHeader
        title="Pusat Persetujuan Nasional"
        description="Antrean persetujuan terpadu lintas Proposal, LKL, Laporan Koordinator, Permintaan Akun, dan Serah Terima Wilayah dengan pemantauan SLA."
        actions={
          <Button variant="secondary" size="sm" onClick={loadQueue}>
            <RefreshCw className="w-4 h-4" /> Segarkan Antrean
          </Button>
        }
      />

      {/* SLA & Queue KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Item Ditampilkan</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {summary.totalCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Sesuai filter & cakupan peran</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">Melewati Batas SLA</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-1">
            {summary.overdueCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Perlu prioritas atau eskalasi</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Proposal &amp; LKL</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#0284C7] mt-1">
            {summary.byType.proposal + summary.byType.lkl}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {summary.byType.proposal} proposal · {summary.byType.lkl} LKL
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Wilayah &amp; Akun</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {summary.byType.coordinator_report + summary.byType.account_request + summary.byType.handover}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {summary.byType.coordinator_report} LKW · {summary.byType.account_request} akun · {summary.byType.handover} serah terima
          </p>
        </Card>
      </div>

      {/* Queue Category Switcher (Operasional vs Berita/Artikel vs Formulir Regional) */}
      {(canModerateContent || canApproveNationalForms) && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
          <button
            type="button"
            onClick={() => setQueueTab('operasional')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
              queueTab === 'operasional'
                ? 'bg-[#0284C7] text-white'
                : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:text-slate-900'
            }`}
          >
            Antrean Operasional ({summary.totalCount})
          </button>
          {canModerateContent && (
            <button
              type="button"
              onClick={() => setQueueTab('berita')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                queueTab === 'berita'
                  ? 'bg-[#0284C7] text-white'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Artikel Berita ({blogQueue.length})
            </button>
          )}
          {canApproveNationalForms && (
            <button
              type="button"
              onClick={() => setQueueTab('formulir')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                queueTab === 'formulir'
                  ? 'bg-[#0284C7] text-white'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              Formulir Regional ({formQueue.length})
            </button>
          )}
        </div>
      )}

      {queueTab === 'berita' && canModerateContent && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#0284C7]" /> Tinjauan Artikel Berita Berjenjang
              </h2>
              <p className="text-xs text-slate-500">
                Alur persetujuan: Duta → Koordinator Wilayah → Super Admin &amp; Sekretariat Nasional (tanda tangan ganda, anti-self-approval).
              </p>
            </div>
          </div>
          {blogQueue.length === 0 ? (
            <EmptyState
              title="Tidak ada artikel menunggu persetujuan"
              description="Semua pengajuan artikel berita wilayah atau nasional sudah selesai diputuskan."
            />
          ) : (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800 text-xs">
              {blogQueue.map((post) => {
                const postId = String(post.id);
                const stage = String(post.approvalStage || post.approval_stage || 'menunggu_nasional');
                const isSelf = String(post.author_id || '') === user?.id;
                const canDecide = Boolean(post.canCurrentUserDecide);
                const korwilOk = Boolean(post.korwilApproved);
                const superOk = Boolean(post.superAdminApproved);
                const sekOk = Boolean(post.sekretariatApproved);
                return (
                  <div key={postId} className="py-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#0284C7] uppercase">{String(post.category)}</span>
                          <span className="font-mono text-[11px] text-slate-500">/{String(post.slug)}</span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold text-[11px]">
                            Tahap: {stage === 'menunggu_korwil' ? 'Menunggu Korwil' : 'Menunggu Nasional'}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">{String(post.title)}</h3>
                        <p className="text-slate-500">
                          Penulis: <strong className="text-slate-700 dark:text-slate-200">{String(post.author_name)}</strong> ·{' '}
                          {String(post.provinceName || 'Nasional')}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
                          <span className={korwilOk ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>
                            {korwilOk ? '✓ Korwil' : '○ Korwil'}
                          </span>
                          <span className={superOk ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>
                            {superOk ? '✓ Super Admin' : '○ Super Admin'}
                          </span>
                          <span className={sekOk ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>
                            {sekOk ? '✓ Sekretariat Nasional' : '○ Sekretariat Nasional'}
                          </span>
                        </div>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => setPreviewBlogPost(post)}>
                        <Eye className="w-3.5 h-3.5" /> Pratinjau Naskah
                      </Button>
                    </div>
                    {isSelf ? (
                      <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-1.5 inline-block">
                        Anti-self-approval: Penulis tidak dapat menyetujui artikel sendiri.
                      </p>
                    ) : !canDecide ? (
                      <p className="text-[11px] text-slate-500">
                        Menunggu verifikasi tahap/peran pasangan persetujuan yang berwenang.
                      </p>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={blogNoteMap[postId] || ''}
                          onChange={(e) => setBlogNoteMap((p) => ({ ...p, [postId]: e.target.value }))}
                          placeholder="Catatan redaksi / revisi / alasan tolak (min. 5 karakter untuk revisi/tolak)..."
                          className="flex-1 min-w-[220px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5"
                        />
                        <Button
                          size="sm"
                          loading={decidingBlogId === postId}
                          onClick={async () => {
                            setDecidingBlogId(postId);
                            try {
                              const r = await apiPost<{ ok: boolean; status: string; awaitingPartnerRole?: string }>(
                                `/api/v47/blog/${postId}/decide`,
                                { decision: 'approve', note: blogNoteMap[postId] || '' }
                              );
                              notify(
                                r.awaitingPartnerRole
                                  ? `Persetujuan dicatat. Menunggu pengesahan ${r.awaitingPartnerRole}.`
                                  : `Artikel diproses (${r.status}).`,
                                'success'
                              );
                              await loadQueue();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Gagal memutuskan artikel.', 'error');
                            } finally {
                              setDecidingBlogId(null);
                            }
                          }}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Setujui
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={decidingBlogId === postId}
                          onClick={async () => {
                            const note = (blogNoteMap[postId] || '').trim();
                            if (note.length < 5) {
                              notify('Tuliskan catatan revisi minimal 5 karakter.', 'warning');
                              return;
                            }
                            setDecidingBlogId(postId);
                            try {
                              await apiPost(`/api/v47/blog/${postId}/decide`, { decision: 'revisi', note });
                              notify('Artikel dikembalikan ke penulis untuk revisi.', 'info');
                              await loadQueue();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Gagal meminta revisi.', 'error');
                            } finally {
                              setDecidingBlogId(null);
                            }
                          }}
                        >
                          Minta Revisi
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          loading={decidingBlogId === postId}
                          onClick={async () => {
                            const note = (blogNoteMap[postId] || '').trim();
                            if (note.length < 5) {
                              notify('Tuliskan alasan penolakan minimal 5 karakter.', 'warning');
                              return;
                            }
                            setDecidingBlogId(postId);
                            try {
                              await apiPost(`/api/v47/blog/${postId}/decide`, { decision: 'reject', note });
                              notify('Artikel ditolak & diarsipkan.', 'info');
                              await loadQueue();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Gagal menolak artikel.', 'error');
                            } finally {
                              setDecidingBlogId(null);
                            }
                          }}
                        >
                          Tolak
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {queueTab === 'formulir' && canApproveNationalForms && (
        <Card className="p-5 space-y-4">
          <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-[#0284C7]" /> Persetujuan Formulir Regional (Koordinator Wilayah)
            </h2>
            <p className="text-xs text-slate-500">
              Formulir publik dari daerah wajib disetujui Pengelola Nasional agar dapat tayang di `/formulir/...`.
            </p>
          </div>
          {formQueue.length === 0 ? (
            <EmptyState
              title="Tidak ada pengajuan formulir regional"
              description="Seluruh pengajuan formulir dinamis dari Koordinator Wilayah sudah disetujui atau ditinjau."
            />
          ) : (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800 text-xs">
              {formQueue.map((frm) => {
                const frmId = String(frm.id);
                const fields = Array.isArray(frm.fields) ? frm.fields : [];
                return (
                  <div key={frmId} className="py-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-[11px] text-[#0284C7]">/formulir/{String(frm.slug)}</p>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">{String(frm.title)}</h3>
                        <p className="text-slate-500">
                          Pengaju: <strong>{String(frm.createdByName)}</strong> · {String(frm.provinceName || 'Nasional')} · {fields.length} pertanyaan
                        </p>
                        {Boolean(frm.description) && <p className="text-slate-600 dark:text-slate-300 mt-1">{String(frm.description)}</p>}
                      </div>
                      <StatusIndicator status={String(frm.approvalStatus || 'menunggu_nasional')} />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={formNoteMap[frmId] || ''}
                        onChange={(e) => setFormNoteMap((p) => ({ ...p, [frmId]: e.target.value }))}
                        placeholder="Catatan persetujuan / alasan penolakan..."
                        className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5"
                      />
                      <Button
                        size="sm"
                        loading={decidingFormId === frmId}
                        onClick={async () => {
                          setDecidingFormId(frmId);
                          try {
                            await apiPost(`/api/v47/forms/${frmId}/approve`, {
                              decision: 'disetujui',
                              note: formNoteMap[frmId] || 'Disetujui & diaktifkan nasional.',
                            });
                            notify('Formulir regional disetujui dan langsung diaktifkan.', 'success');
                            await loadQueue();
                          } catch (err) {
                            notify(err instanceof Error ? err.message : 'Gagal menyetujui formulir.', 'error');
                          } finally {
                            setDecidingFormId(null);
                          }
                        }}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Setujui &amp; Aktifkan
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        loading={decidingFormId === frmId}
                        onClick={async () => {
                          setDecidingFormId(frmId);
                          try {
                            await apiPost(`/api/v47/forms/${frmId}/approve`, {
                              decision: 'ditolak',
                              note: formNoteMap[frmId] || 'Perlu penyesuaian struktur formulir.',
                            });
                            notify('Formulir regional dikembalikan sebagai draft.', 'info');
                            await loadQueue();
                          } catch (err) {
                            notify(err instanceof Error ? err.message : 'Gagal menolak formulir.', 'error');
                          } finally {
                            setDecidingFormId(null);
                          }
                        }}
                      >
                        Tolak
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {queueTab === 'operasional' && (
      <>
      {/* Filters */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 max-w-full">
            {[
              { id: 'pending', label: 'Menunggu Tindakan' },
              { id: 'overdue', label: `Terlambat SLA (${summary.overdueCount})` },
              { id: 'revisi', label: `Pusat Revisi (${summary.revisionCount ?? 0})` },
              { id: 'all', label: 'Semua Riwayat' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterStatus(tab.id as 'pending' | 'overdue' | 'revisi' | 'all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  filterStatus === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto sm:flex-1 justify-end min-w-0">
            <SearchBar
              value={search}
              onChange={setSearch}
              placeholder="Cari nomor referensi, judul, pengaju..."
              className="w-full sm:w-64"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <Select
            label="Kategori Pengajuan"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
          >
            <option value="semua">Semua Jenis Pengajuan</option>
            <option value="proposal">Proposal Kegiatan</option>
            <option value="lkl">Laporan Kegiatan Lapangan (LKL)</option>
            <option value="coordinator_report">Laporan Koordinator Wilayah</option>
            <option value="account_request">Permintaan Akun Baru</option>
            <option value="handover">Serah Terima Koordinator</option>
          </Select>

          {user?.role !== 'koordinator_wilayah' && (
            <Select
              label="Provinsi"
              value={filterProv}
              onChange={(e) => setFilterProv(e.target.value)}
            >
              <option value="">Semua 38 Provinsi</option>
              {INDONESIA_PROVINCES.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
        </div>
      </Card>

      {/* Queue List */}
      {loading ? (
        <Skeleton rows={5} />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          title="Tidak ada item pada antrean ini"
          description="Seluruh pengajuan yang sesuai filter Anda sudah ditindaklanjuti atau belum ada pengajuan masuk."
          actionLabel={filterStatus !== 'all' ? 'Lihat Semua Riwayat' : undefined}
          onAction={filterStatus !== 'all' ? () => setFilterStatus('all') : undefined}
        />
      ) : (
        <>
          {/* Desktop Table */}
          <Card className="hidden md:block overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Referensi &amp; Jenis</th>
                    <th className="py-3 px-4 font-semibold">Judul &amp; Pengaju</th>
                    <th className="py-3 px-4 font-semibold">Peninjau / Eskalasi</th>
                    <th className="py-3 px-4 font-semibold">Batas SLA</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredItems.map((item) => (
                    <tr
                      key={`${item.itemType}-${item.id}`}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-4 align-top">
                        <p className="font-mono text-xs font-bold text-[#0284C7] tabular-nums">
                          {item.referenceNumber}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {TYPE_LABELS[item.itemType]}
                        </p>
                      </td>
                      <td className="py-3 px-4 align-top max-w-md space-y-1.5">
                        <p className="font-semibold text-slate-900 dark:text-white leading-snug">{item.title}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.applicantName} · {item.provinceName || 'Nasional'}
                        </p>
                        <div className="max-w-[240px]">
                          <StageProgressBar item={item} compact />
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top text-xs">
                        <p className="font-medium text-slate-800 dark:text-slate-200">
                          {item.assignedReviewerName ? ROLE_LABELS[item.assignedReviewerName as RoleCode] || item.assignedReviewerName : '-'}
                        </p>
                        {item.escalatedTo && (
                          <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5 inline-flex items-center gap-1">
                            <ShieldAlert className="w-3 h-3" /> {item.escalatedTo}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top text-xs tabular-nums">
                        {item.slaDueAt ? (
                          <div>
                            <p className={item.isOverdue ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-slate-600 dark:text-slate-300'}>
                              {formatTanggalIndonesia(item.slaDueAt, true)}
                            </p>
                            <p
                              className={`text-[11px] font-semibold inline-flex items-center gap-1 mt-0.5 ${
                                item.isOverdue
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {item.isOverdue ? <AlertTriangle className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                              {getSlaCountdownLabel(item.slaDueAt, item.isOverdue, item.status)}
                            </p>
                          </div>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="py-3 px-4 align-top">
                        <StatusIndicator status={item.status} />
                      </td>
                      <td className="py-3 px-4 align-top text-right">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openReviewModal(item)}
                        >
                          Tinjau
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Mobile Stacked Cards */}
          <div className="md:hidden space-y-3">
            {filteredItems.map((item) => (
              <Card key={`${item.itemType}-${item.id}`} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs font-bold text-[#0284C7] tabular-nums">
                      {item.referenceNumber} · {TYPE_LABELS[item.itemType]}
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">{item.title}</p>
                  </div>
                  <StatusIndicator status={item.status} />
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {item.applicantName} · {item.provinceName || 'Nasional'}
                </p>
                <StageProgressBar item={item} compact />
                {item.slaDueAt && (
                  <p
                    className={`text-xs font-semibold inline-flex items-center gap-1 ${
                      item.isOverdue ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" /> {getSlaCountdownLabel(item.slaDueAt, item.isOverdue, item.status)} ({formatTanggalIndonesia(item.slaDueAt, true)})
                  </p>
                )}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => navigate(item.targetPath)}
                    className="text-xs font-semibold text-[#0284C7] inline-flex items-center gap-1 min-h-[44px]"
                  >
                    Buka Modul <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                  <Button
                    size="sm"
                    onClick={() => openReviewModal(item)}
                  >
                    Tinjau &amp; Putuskan
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}

      {/* Inline Review & Decision Inspector */}
      {selected && (
        <Card className="p-5 sm:p-6 space-y-4 border-2 border-[#0284C7]/40">
          <PageShellHeader
            breadcrumbs={[
              { label: 'Pusat Persetujuan', onClick: () => setSelected(null) },
              { label: selected.referenceNumber },
            ]}
            title={`${selected.referenceNumber} — ${TYPE_LABELS[selected.itemType]}`}
            description={`${selected.applicantName} · ${selected.provinceName || 'Nasional'}`}
            backLabel="Kembali ke Antrean Persetujuan"
            onBack={() => setSelected(null)}
            actions={<StatusIndicator status={selected.status} />}
          />

          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/60 dark:bg-slate-950/50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">{selected.title}</h3>
                <StatusIndicator status={selected.status} />
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">{selected.summary}</p>
              <StageProgressBar item={selected} />
              <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400 pt-1 tabular-nums">
                <span>Diajukan: {formatTanggalIndonesia(selected.submittedAt, true)}</span>
                {selected.slaDueAt && (
                  <span className={selected.isOverdue ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}>
                    Batas SLA: {formatTanggalIndonesia(selected.slaDueAt, true)} ({getSlaCountdownLabel(selected.slaDueAt, selected.isOverdue, selected.status)})
                  </span>
                )}
              </div>
            </div>

            {(selected.itemType === 'proposal' || selected.itemType === 'lkl') && (
              <ProcessTracker entityType={selected.itemType} entityId={selected.id} />
            )}

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  const target = selected.targetPath;
                  setSelected(null);
                  navigate(target);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline"
              >
                Buka Halaman Detail di Modul Sumber <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {canReview && !['disetujui', 'diterima', 'ditolak', 'dibatalkan', 'diarsipkan'].includes(selected.status) && (
              <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="space-y-1.5">
                  <Textarea
                    label="Catatan / Alasan Keputusan (wajib min. 8 karakter untuk Setujui, Tolak, Revisi, Eskalasi, Batalkan; min. 3 karakter untuk Alihkan)"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={3}
                    placeholder="Tuliskan pertimbangan verifikasi, kelengkapan yang kurang, atau instruksi tindak lanjut..."
                  />
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={reason.trim().length < 8 ? 'text-amber-600 dark:text-amber-400 font-medium' : 'text-emerald-600 dark:text-emerald-400 font-medium'}>
                      {reason.trim().length < 8
                        ? `Minimal 8 karakter untuk catatan keputusan resmi (tersisa ${8 - reason.trim().length} karakter).`
                        : 'Catatan keputusan memenuhi batas minimum.'}
                    </span>
                    <span className="font-mono text-slate-400 tabular-nums">{reason.trim().length} karakter</span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {canApprove && (
                    <Button
                      variant="primary"
                      loading={submitting}
                      onClick={() => {
                        if (reason.trim().length < 8) {
                          notify('Isi catatan persetujuan minimal 8 karakter terlebih dahulu.', 'warning');
                          return;
                        }
                        setConfirmAction({
                          action: 'approve',
                          title: `Setujui ${selected.referenceNumber}?`,
                          message: `Item "${selected.title}" akan disahkan. Jika berupa Proposal, sistem otomatis membuat agenda kalender dan tugas tindak lanjut.`,
                          danger: false,
                        });
                      }}
                    >
                      <CheckCircle2 className="w-4 h-4" /> Setujui
                    </Button>
                  )}
                  {selected.itemType === 'proposal' && selected.status !== 'menunggu_persetujuan_nasional' && (
                    <Button
                      variant="secondary"
                      loading={submitting}
                      onClick={() => executeAction('advance_stage')}
                    >
                      <ArrowRight className="w-4 h-4 text-[#0284C7]" /> Teruskan ke Nasional
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    loading={submitting}
                    onClick={() => executeAction('request_revision')}
                  >
                    <FileWarning className="w-4 h-4" /> Minta Revisi
                  </Button>
                  {selected.itemType === 'proposal' && (
                    <Button
                      variant="secondary"
                      loading={submitting}
                      onClick={() => executeAction('request_completeness')}
                    >
                      <Send className="w-4 h-4" /> Minta Kelengkapan
                    </Button>
                  )}
                  {canReject && (
                    <Button
                      variant="danger"
                      loading={submitting}
                      onClick={() => {
                        if (reason.trim().length < 8) {
                          notify('Alasan penolakan wajib diisi minimal 8 karakter terlebih dahulu.', 'warning');
                          return;
                        }
                        setConfirmAction({
                          action: 'reject',
                          title: `Tolak ${selected.referenceNumber}?`,
                          message: `Item "${selected.title}" akan berstatus ditolak secara permanen dengan alasan yang Anda catat.`,
                          danger: true,
                        });
                      }}
                    >
                      <XCircle className="w-4 h-4" /> Tolak
                    </Button>
                  )}
                </div>

                {selected.itemType === 'proposal' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                    <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        <UserCog className="w-3.5 h-3.5 text-[#0284C7]" /> Alihkan Peninjau
                      </p>
                      <Select
                        value={targetRole}
                        onChange={(e) => setTargetRole(e.target.value as RoleCode)}
                      >
                        {REASSIGNABLE_ROLES.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </Select>
                      <Button size="sm" variant="secondary" loading={submitting} onClick={() => executeAction('reassign')}>
                        Alihkan Antrean
                      </Button>
                    </div>

                    <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-500" /> Eskalasi / Batalkan
                      </p>
                      <Input
                        value={escalateTo}
                        onChange={(e) => setEscalateTo(e.target.value)}
                        placeholder="Tujuan eskalasi..."
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="secondary" loading={submitting} onClick={() => executeAction('escalate')}>
                          Eskalasi
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          loading={submitting}
                          onClick={() => {
                            if (reason.trim().length < 8) {
                              notify('Alasan pembatalan wajib diisi minimal 8 karakter terlebih dahulu.', 'warning');
                              return;
                            }
                            setConfirmAction({
                              action: 'cancel',
                              title: `Batalkan Proposal ${selected.referenceNumber}?`,
                              message: 'Pembatalan akan menghentikan seluruh proses tinjauan dengan alasan tercatat.',
                              danger: true,
                            });
                          }}
                        >
                          Batalkan
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Approval History & Diff Timeline */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <History className="w-4 h-4 text-[#0284C7]" /> Riwayat Tahapan &amp; Jejak Audit Keputusan
              </p>
              {historyLoading ? (
                <p className="text-xs text-slate-500">Memuat riwayat persetujuan...</p>
              ) : history.length === 0 ? (
                <p className="text-xs text-slate-500">Belum ada catatan riwayat perubahan tahap untuk item ini.</p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {history.map((h) => (
                    <div
                      key={h.id}
                      className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {h.stageLabel || h.action}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {formatTanggalIndonesia(h.createdAt, true)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        Oleh <strong>{h.actorName}</strong> ({ROLE_LABELS[h.actorRole as RoleCode] || h.actorRole})
                        {h.fromStatus ? ` · ${h.fromStatus.replace(/_/g, ' ')} → ${h.toStatus.replace(/_/g, ' ')}` : ` · Status: ${h.toStatus.replace(/_/g, ' ')}`}
                      </p>
                      {h.note && <p className="text-slate-700 dark:text-slate-200">{h.note}</p>}
                      {h.diff && Object.keys(h.diff).length > 0 && (
                        <div className="mt-1.5 rounded-lg bg-white/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-2.5 py-1.5 font-mono text-[11px] space-y-0.5">
                          {Object.entries(h.diff).map(([field, vals]) => (
                            <p key={field} className="text-slate-600 dark:text-slate-300">
                              <span className="font-semibold text-[#0284C7]">{field}:</span>{' '}
                              <span className="line-through text-rose-500">{String(vals?.before ?? '—')}</span>{' '}
                              → <span className="text-emerald-600 dark:text-emerald-400">{String(vals?.after ?? '—')}</span>
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Card>
      )}
      </>
      )}

      <Modal
        open={Boolean(previewBlogPost)}
        onClose={() => setPreviewBlogPost(null)}
        title={previewBlogPost ? String(previewBlogPost.title || 'Pratinjau Naskah') : 'Pratinjau Naskah'}
        subtitle={
          previewBlogPost
            ? `Oleh ${String(previewBlogPost.author_name || '')} · ${String(previewBlogPost.category || '')} · ${String(previewBlogPost.provinceName || 'Nasional')}`
            : undefined
        }
        maxWidth="max-w-3xl"
      >
        {previewBlogPost && (
          <div className="space-y-4">
            {Boolean(previewBlogPost.thumbnail_url) && (
              <img
                src={String(previewBlogPost.thumbnail_url)}
                alt={String(previewBlogPost.title || 'Foto sampul')}
                className="w-full max-h-64 object-cover rounded-xl border border-slate-200 dark:border-slate-800"
              />
            )}
            <SafeMarkdownView content={String(previewBlogPost.body_markdown || previewBlogPost.excerpt || '')} />
          </div>
        )}
      </Modal>

      {canViewTwoPerson && (
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#0284C7]" /> Persetujuan Ganda Operasi Kritis (Two-Person Rule)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Elevasi peran, penutupan angkatan, dan penghapusan permanen wajib diverifikasi oleh pimpinan kedua (pengaju dilarang menyetujui usulan sendiri).
              </p>
            </div>
          </div>
          {twoPersonList.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">Belum ada permohonan operasi kritis yang memerlukan persetujuan ganda.</p>
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
              {twoPersonList.map((req) => {
                const isSelfRequester = req.requestedById === user?.id;
                const isPending = req.status === 'menunggu';
                return (
                  <div key={req.id} className="py-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-[#0284C7]">{req.id} · {req.actionType.replace(/_/g, ' ')}</span>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">{req.targetLabel}</h3>
                      </div>
                      <StatusIndicator status={req.status} />
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">Alasan: {req.reason}</p>
                    <p className="text-[11px] text-slate-500">
                      Pengaju: <strong>{req.requestedByName}</strong> · {formatTanggalIndonesia(req.createdAt, true)}
                      {req.approvedByName ? ` · Diputuskan oleh ${req.approvedByName}${req.decisionNote ? ` (${req.decisionNote})` : ''}` : ''}
                    </p>
                    {isPending && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={tpaNoteMap[req.id] || ''}
                          onChange={(e) => setTpaNoteMap((prev) => ({ ...prev, [req.id]: e.target.value }))}
                          placeholder="Catatan keputusan pimpinan kedua (wajib min. 5 karakter saat menolak)..."
                          className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                        />
                        {isSelfRequester ? (
                          <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-2.5 py-1 rounded-lg">
                            Tidak dapat menyetujui permohonan Anda sendiri
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={decidingTpaId === req.id}
                              onClick={async () => {
                                setDecidingTpaId(req.id);
                                try {
                                  const res = await apiPost<{ ok: boolean; executionSummary?: string }>(
                                    `/api/two-person-approvals/${req.id}/decide`,
                                    { decision: 'disetujui', decisionNote: tpaNoteMap[req.id] || '' }
                                  );
                                  notify(res.executionSummary || 'Permohonan kritis disetujui & dijalankan.', 'success');
                                  await loadQueue();
                                } catch (err) {
                                  notify(err instanceof Error ? err.message : 'Gagal menyetujui permohonan.', 'error');
                                } finally {
                                  setDecidingTpaId(null);
                                }
                              }}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                            >
                              Setujui &amp; Jalankan
                            </button>
                            <button
                              type="button"
                              disabled={decidingTpaId === req.id}
                              onClick={async () => {
                                setDecidingTpaId(req.id);
                                try {
                                  await apiPost(`/api/two-person-approvals/${req.id}/decide`, {
                                    decision: 'ditolak',
                                    decisionNote: tpaNoteMap[req.id] || 'Ditolak oleh peninjau kedua',
                                  });
                                  notify('Permohonan operasi kritis ditolak.', 'info');
                                  await loadQueue();
                                } catch (err) {
                                  notify(err instanceof Error ? err.message : 'Gagal menolak permohonan.', 'error');
                                } finally {
                                  setDecidingTpaId(null);
                                }
                              }}
                              className="px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 font-semibold disabled:opacity-50"
                            >
                              Tolak
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        message={confirmAction?.message || ''}
        danger={Boolean(confirmAction?.danger)}
        loading={submitting}
        confirmLabel={confirmAction?.action === 'approve' ? 'Ya, Setujui' : confirmAction?.action === 'cancel' ? 'Ya, Batalkan' : 'Ya, Tolak'}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          if (confirmAction) executeAction(confirmAction.action);
        }}
      />
    </PageContainer>
  );
}
