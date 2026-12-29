import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Eye,
  GitBranch,
  History,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { apiGet, apiPost } from '../../lib/api';
import { formatTanggalIndonesia } from '../../lib/rbac';
import type { DocumentLifecycleHistoryItem } from '../../lib/types';
import { Button, Card, EmptyState, Select, Skeleton } from '../ui';
import type { DocLifecycleModalTarget } from './DocLifecycleModals';

interface LifecycleResponse {
  items: DocumentLifecycleHistoryItem[];
  counts: {
    aktif: number;
    dicabut: number;
    sampah: number;
    dihapus_permanen: number;
  };
}

const STAGE_BADGE: Record<
  DocumentLifecycleHistoryItem['lifecycleStage'],
  { label: string; className: string }
> = {
  aktif: {
    label: 'Aktif / Proses',
    className:
      'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  },
  dicabut: {
    label: 'Dicabut Resmi',
    className:
      'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
  },
  sampah: {
    label: 'Tempat Sampah',
    className:
      'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  },
  dihapus_permanen: {
    label: 'Dihapus Permanen',
    className:
      'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700',
  },
};

export function DocLifecycleHistoryTab({
  onOpenDetail,
  onRequestRevoke,
  onRequestReissue,
  onRequestDelete,
  onRequestPermanentDelete,
  onAfterMutation,
  notify,
  refreshTrigger = 0,
}: {
  onOpenDetail: (docId: string) => void;
  onRequestRevoke: (target: DocLifecycleModalTarget) => void;
  onRequestReissue: (target: DocLifecycleModalTarget) => void;
  onRequestDelete: (target: DocLifecycleModalTarget) => void;
  onRequestPermanentDelete: (target: DocLifecycleModalTarget) => void;
  onAfterMutation: () => Promise<void> | void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  refreshTrigger?: number;
}) {
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<DocumentLifecycleHistoryItem[]>([]);
  const [counts, setCounts] = useState({ aktif: 0, dicabut: 0, sampah: 0, dihapus_permanen: 0 });
  const [q, setQ] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [issuer, setIssuer] = useState('');
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (stageFilter) params.set('lifecycleStage', stageFilter);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      if (issuer.trim()) params.set('issuer', issuer.trim());
      const res = await apiGet<LifecycleResponse>(`/api/doc-center/lifecycle-history?${params.toString()}`);
      setItems(res.items || []);
      if (res.counts) setCounts(res.counts);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat riwayat pencabutan & tempat sampah.', 'error');
    } finally {
      setLoading(false);
    }
  }, [q, stageFilter, dateFrom, dateTo, issuer, notify]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, refreshTrigger]);

  const handleTrashRestore = async (item: DocumentLifecycleHistoryItem) => {
    setRestoringId(item.documentId);
    try {
      await apiPost(`/api/doc-center/documents/${encodeURIComponent(item.documentId)}/trash-restore`, {
        reason: 'Dipulihkan kembali dari Tempat Sampah oleh pengelola',
      });
      notify(`Dokumen "${item.title}" dipulihkan dari Tempat Sampah.`, 'success');
      await loadHistory();
      await onAfterMutation();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memulihkan dokumen dari Tempat Sampah.', 'error');
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
        <button
          type="button"
          onClick={() => setStageFilter(stageFilter === 'aktif' ? '' : 'aktif')}
          className={`text-left glass-surface rounded-xl p-4 transition-colors ${
            stageFilter === 'aktif' ? 'ring-2 ring-[#0284C7]' : ''
          }`}
        >
          <p className="text-[11px] font-medium text-slate-500">Dokumen Aktif</p>
          <p className="font-display text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
            {counts.aktif}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setStageFilter(stageFilter === 'dicabut' ? '' : 'dicabut')}
          className={`text-left glass-surface rounded-xl p-4 transition-colors ${
            stageFilter === 'dicabut' ? 'ring-2 ring-[#0284C7]' : ''
          }`}
        >
          <p className="text-[11px] font-medium text-slate-500">Dicabut (Arsip)</p>
          <p className="font-display text-2xl font-bold text-rose-600 dark:text-rose-400 mt-0.5">
            {counts.dicabut}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setStageFilter(stageFilter === 'sampah' ? '' : 'sampah')}
          className={`text-left glass-surface rounded-xl p-4 transition-colors ${
            stageFilter === 'sampah' ? 'ring-2 ring-[#0284C7]' : ''
          }`}
        >
          <p className="text-[11px] font-medium text-slate-500">Tempat Sampah</p>
          <p className="font-display text-2xl font-bold text-amber-600 dark:text-amber-400 mt-0.5">
            {counts.sampah}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setStageFilter(stageFilter === 'dihapus_permanen' ? '' : 'dihapus_permanen')}
          className={`text-left glass-surface rounded-xl p-4 transition-colors ${
            stageFilter === 'dihapus_permanen' ? 'ring-2 ring-[#0284C7]' : ''
          }`}
        >
          <p className="text-[11px] font-medium text-slate-500">Dihapus Permanen</p>
          <p className="font-display text-2xl font-bold text-slate-700 dark:text-slate-300 mt-0.5">
            {counts.dihapus_permanen}
          </p>
        </button>
      </div>

      <Card className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-12 gap-3 items-end text-xs">
        <div className="sm:col-span-2 xl:col-span-4 min-w-0 relative">
          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Cari Nomor, ID, Judul atau Alasan
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Nomor surat, ID verifikasi, judul, alasan..."
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
        </div>
        <div className="xl:col-span-2 min-w-0">
          <Select
            label="Status Riwayat"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
          >
            <option value="">Semua Tahap</option>
            <option value="aktif">Aktif / Proses</option>
            <option value="dicabut">Dicabut Resmi</option>
            <option value="sampah">Tempat Sampah</option>
            <option value="dihapus_permanen">Dihapus Permanen</option>
          </Select>
        </div>
        <div className="sm:col-span-2 xl:col-span-4 min-w-0">
          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Tanggal Dari / Sampai
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="date"
              aria-label="Tanggal mulai"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full min-w-0 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
            />
            <input
              type="date"
              aria-label="Tanggal selesai"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full min-w-0 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
            />
          </div>
        </div>
        <div className="xl:col-span-2 min-w-0">
          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Penerbit / Pelaku
          </label>
          <input
            type="text"
            value={issuer}
            onChange={(e) => setIssuer(e.target.value)}
            placeholder="Filter nama pengaju/aktor..."
            className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          />
        </div>
      </Card>

      <Card className="p-5">
        <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#0284C7]" />
            <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              Riwayat Pencabutan, Penerbitan Ulang &amp; Tempat Sampah ({items.length})
            </h3>
          </div>
          <Button size="sm" variant="outline" onClick={() => void loadHistory()}>
            <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
          </Button>
        </div>

        {loading ? (
          <Skeleton rows={4} />
        ) : items.length === 0 ? (
          <EmptyState
            variant="search"
            title="Belum ada entri riwayat sesuai filter"
            description="Ubah filter tahap, rentang tanggal, atau nama penerbit untuk melihat dokumen lainnya."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="py-2.5 pr-4">Nomor &amp; Identitas</th>
                  <th className="py-2.5 pr-4">Judul &amp; Riwayat</th>
                  <th className="py-2.5 pr-4">Tahap</th>
                  <th className="py-2.5 pr-4">Pelaku &amp; Waktu</th>
                  <th className="py-2.5 pr-4">Alasan</th>
                  <th className="py-2.5 text-right">Tindakan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {items.map((item) => {
                  const badge = STAGE_BADGE[item.lifecycleStage] || STAGE_BADGE.aktif;
                  const targetObj: DocLifecycleModalTarget = {
                    id: item.documentId,
                    verificationId: item.verificationId,
                    documentNumber: item.documentNumber,
                    title: item.title,
                    status: item.status,
                  };
                  return (
                    <tr key={`${item.lifecycleStage}-${item.id}`} data-testid={`lifecycle-row-${item.documentId}`}>
                      <td className="py-3 pr-4 align-top">
                        <p className="font-mono font-bold text-[#0284C7]">
                          {item.documentNumber || 'Belum Bernomor'}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">{item.verificationId}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{item.documentKindLabel}</p>
                      </td>
                      <td className="py-3 pr-4 align-top max-w-xs">
                        <p className="font-semibold text-slate-900 dark:text-white">{item.title}</p>
                        <p className="text-[11px] text-slate-500">
                          Penerbit: {item.issuerName} · {item.unitOrRegion}
                        </p>
                        {(item.reissuedFromNumber || item.replacedByNumber || item.replacedByVerificationId) && (
                          <div className="mt-1 space-y-0.5 text-[11px] text-sky-700 dark:text-sky-300">
                            {item.reissuedFromNumber && (
                              <p className="flex items-center gap-1">
                                <GitBranch className="w-3 h-3 shrink-0" /> Terbit ulang dari: {item.reissuedFromNumber}
                              </p>
                            )}
                            {(item.replacedByNumber || item.replacedByVerificationId) && (
                              <p className="flex items-center gap-1">
                                <GitBranch className="w-3 h-3 shrink-0" /> Digantikan oleh:{' '}
                                {item.replacedByNumber || item.replacedByVerificationId}
                              </p>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pr-4 align-top whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-semibold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {item.retentionUntil && item.lifecycleStage === 'sampah' && (
                          <p className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">
                            Retensi s.d. {formatTanggalIndonesia(item.retentionUntil)}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-4 align-top">
                        <p className="font-medium text-slate-800 dark:text-slate-200">{item.actorName || '-'}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {formatTanggalIndonesia(item.eventAt, true)}
                        </p>
                      </td>
                      <td className="py-3 pr-4 align-top max-w-xs text-slate-600 dark:text-slate-300">
                        {item.reason || '-'}
                      </td>
                      <td className="py-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {item.lifecycleStage !== 'sampah' && item.lifecycleStage !== 'dihapus_permanen' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => onOpenDetail(item.documentId)}
                            >
                              <Eye className="w-3.5 h-3.5" /> Rincian
                            </Button>
                          )}
                          {item.canRevoke && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => onRequestRevoke(targetObj)}
                            >
                              <Ban className="w-3.5 h-3.5 text-rose-600" /> Cabut
                            </Button>
                          )}
                          {item.canReissue && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => onRequestReissue(targetObj)}
                            >
                              <RefreshCw className="w-3.5 h-3.5 text-[#0284C7]" /> Terbitkan Ulang
                            </Button>
                          )}
                          {item.canSoftDelete && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => onRequestDelete(targetObj)}
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-600" /> Hapus
                            </Button>
                          )}
                          {item.canRestoreFromTrash && (
                            <Button
                              size="sm"
                              variant="outline"
                              loading={restoringId === item.documentId}
                              onClick={() => handleTrashRestore(item)}
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-emerald-600" /> Pulihkan
                            </Button>
                          )}
                          {item.canPermanentDelete && (
                            <Button
                              size="sm"
                              variant="danger"
                              data-testid={`lifecycle-perm-delete-${item.documentId}`}
                              onClick={() => onRequestPermanentDelete(targetObj)}
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Hapus Permanen
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
