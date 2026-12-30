import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  ArchiveRestore,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  DatabaseBackup,
  Megaphone,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { apiGet, apiPatch, apiPost } from '../../lib/api';
import { formatTanggalIndonesia } from '../../lib/rbac';
import { EmptyState, LoadingSkeleton, Modal } from '../../components/ui';
import { AdminApiShell, approvalStateKind, DotStatus, formatBytes } from './AdminApiShell';

export function ApiSelectionSyncPage() {
  const [batches, setBatches] = useState<Array<Record<string, any>>>([]);
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [participants, setParticipants] = useState<Array<Record<string, any>>>([]);
  const [syncLogs, setSyncLogs] = useState<Array<Record<string, any>>>([]);
  const [announcements, setAnnouncements] = useState<Array<Record<string, any>>>([]);
  const [previewResult, setPreviewResult] = useState<Record<string, any> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create batch modal
  const [batchModal, setBatchModal] = useState(false);
  const [batchCode, setBatchCode] = useState('');
  const [batchTitle, setBatchTitle] = useState('');
  const [passingGrade, setPassingGrade] = useState(75);

  // Schedule form
  const [schedStageKey, setSchedStageKey] = useState('pendaftaran');
  const [schedStartsAt, setSchedStartsAt] = useState('');
  const [schedEndsAt, setSchedEndsAt] = useState('');

  // Announcement form
  const [annTitle, setAnnTitle] = useState('');
  const [annCategory, setAnnCategory] = useState('publik');
  const [annBody, setAnnBody] = useState('');
  const [mirrorSatu, setMirrorSatu] = useState(false);

  const loadBatches = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiGet<{ batches: Array<Record<string, any>> }>('/api/admin/api/selection/batches');
      setBatches(res.batches || []);
      if (res.batches?.length && !res.batches.some((b) => b.id === selectedBatchId)) {
        setSelectedBatchId(res.batches[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat pusat seleksi & sinkronisasi.');
    } finally {
      setLoading(false);
    }
  }, [selectedBatchId]);

  const loadBatchDetail = useCallback(async (batchId: string) => {
    if (!batchId) return;
    try {
      const [partRes, annRes] = await Promise.all([
        apiGet<{ participants: Array<Record<string, any>>; syncLogs: Array<Record<string, any>> }>(
          `/api/admin/api/selection/batches/${encodeURIComponent(batchId)}/participants`
        ),
        apiGet<{ announcements: Array<Record<string, any>> }>(
          `/api/admin/api/selection/announcements?batchId=${encodeURIComponent(batchId)}`
        ),
      ]);
      setParticipants(partRes.participants || []);
      setSyncLogs(partRes.syncLogs || []);
      setAnnouncements(annRes.announcements || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat peserta seleksi.');
    }
  }, []);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  useEffect(() => {
    if (selectedBatchId) {
      setPreviewResult(null);
      void loadBatchDetail(selectedBatchId);
    }
  }, [selectedBatchId, loadBatchDetail]);

  const activeBatch = batches.find((b) => b.id === selectedBatchId) || null;

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiPost<{ batch: { id: string } }>('/api/admin/api/selection/batches', {
        code: batchCode.trim().toUpperCase(),
        title: batchTitle.trim(),
        year: new Date().getFullYear(),
        passingGrade: Number(passingGrade),
        isPublished: true,
      });
      setBatchModal(false);
      setBatchCode('');
      setBatchTitle('');
      setSelectedBatchId(res.batch.id);
      setNotice('Periode seleksi berhasil dibuat.');
      await loadBatches();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal membuat batch seleksi.');
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBatch || !schedStartsAt || !schedEndsAt) return;
    setError('');
    try {
      const res = await apiPost<{ conflicts: Array<any> }>(
        `/api/admin/api/selection/batches/${encodeURIComponent(activeBatch.id)}/schedules`,
        {
          stageKey: schedStageKey,
          stageLabel: schedStageKey.replace(/_/g, ' ').toUpperCase(),
          startsAt: new Date(schedStartsAt).toISOString(),
          endsAt: new Date(schedEndsAt).toISOString(),
        }
      );
      setNotice(
        res.conflicts?.length
          ? `Jadwal disimpan dengan ${res.conflicts.length} peringatan tumpang tindih waktu.`
          : 'Jadwal seleksi WIB berhasil diperbarui.'
      );
      await loadBatches();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal menyimpan jadwal.');
    }
  };

  const handleEvaluate = async () => {
    if (!activeBatch) return;
    try {
      const res = await apiPost<Record<string, any>>(
        `/api/admin/api/selection/batches/${encodeURIComponent(activeBatch.id)}/evaluate`,
        {}
      );
      setNotice(
        `Evaluasi selesai: ${res.evaluatedCount} peserta (Lulus: ${res.qualifiedCount}, Tidak Lulus: ${res.rejectedCount}, Proses: ${res.pendingCount}).`
      );
      await loadBatchDetail(activeBatch.id);
      await loadBatches();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal menghitung evaluasi skor.');
    }
  };

  const handleApproveParticipant = async (participantId: string, decision: 'disetujui' | 'ditolak') => {
    if (!activeBatch) return;
    try {
      await apiPost(`/api/admin/api/selection/participants/${encodeURIComponent(participantId)}/approve`, { decision });
      setNotice(`Status persetujuan peserta diperbarui menjadi '${decision}'.`);
      await loadBatchDetail(activeBatch.id);
      await loadBatches();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal memproses persetujuan.');
    }
  };

  const handleSync = async (mode: 'preview' | 'execute', retryFailedOnly = false) => {
    if (!activeBatch) return;
    setError('');
    try {
      const res = await apiPost<Record<string, any>>('/api/admin/api/selection-sync', {
        selectionBatchId: activeBatch.id,
        mode,
        retryFailedOnly,
      });
      if (mode === 'preview') {
        setPreviewResult(res);
        setNotice(`Dry-run sync: ${res.readyCount} siap disinkronkan ke Personalia, ${res.blockedCount} diblokir aturan.`);
      } else {
        setNotice(`Sinkronisasi selesai: ${res.syncedCount} berhasil masuk Personalia SATU DPBI, ${res.failedCount} gagal.`);
        setPreviewResult(null);
        await loadBatchDetail(activeBatch.id);
        await loadBatches();
      }
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal menjalankan sinkronisasi.');
    }
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBatch || !annTitle.trim()) return;
    try {
      await apiPost('/api/admin/api/selection/announcements', {
        selectionBatchId: activeBatch.id,
        category: annCategory,
        title: annTitle.trim(),
        summary: annBody.trim().slice(0, 140),
        body: annBody.trim(),
        status: 'terbit',
        mirrorToSatuAnnouncements: mirrorSatu,
      });
      setAnnTitle('');
      setAnnBody('');
      setNotice('Pengumuman seleksi berhasil diterbitkan.');
      await loadBatchDetail(activeBatch.id);
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal menerbitkan pengumuman.');
    }
  };

  return (
    <AdminApiShell
      activeSection="selection_sync"
      title="Seleksi 3-Tahap, CMS Jadwal WIB & Sinkronisasi ke Personalia"
      subtitle="Kelola batch rekrutmen, jadwal Asia/Jakarta, evaluasi bobot terukur, serta approval-gated sync peserta lulus ke modul Personalia SATU DPBI."
      actions={
        <button
          type="button"
          onClick={() => setBatchModal(true)}
          className="px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Buat Batch Seleksi</span>
        </button>
      }
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : batches.length === 0 ? (
        <EmptyState
          title="Belum Ada Batch Seleksi"
          description="Buat periode seleksi pertama untuk mengaktifkan Public Period Status API (/api/v1/public/selection-status) dan sinkronisasi personalia."
        />
      ) : (
        <div className="space-y-5">
          {/* Batch selector */}
          <div className="flex flex-wrap items-center gap-2">
            {batches.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setSelectedBatchId(b.id)}
                className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors ${
                  selectedBatchId === b.id
                    ? 'bg-sky-600 text-white border-transparent'
                    : 'bg-white dark:bg-[#111318] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {b.code} · {b.title} ({b.derivedPeriodState})
              </button>
            ))}
          </div>

          {activeBatch ? (
            <>
              {/* Batch KPI strip */}
              <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Status Periode (WIB)</span>
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{activeBatch.derivedPeriodState}</span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Bobot Penilaian</span>
                  <span className="text-sm font-semibold font-mono text-slate-900 dark:text-slate-100">
                    {activeBatch.rubric?.administrasi}/{activeBatch.rubric?.cbt}/{activeBatch.rubric?.video_profil}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Passing Grade</span>
                  <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">{activeBatch.passingGrade}</span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Disetujui / Lulus</span>
                  <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {activeBatch.stats.approved} / {activeBatch.stats.passed}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Tersinkron ke Personalia</span>
                  <span className="text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {activeBatch.stats.synced} / {activeBatch.stats.total}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Schedule CMS */}
                <div className="lg:col-span-6 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CalendarClock className="w-4 h-4 text-sky-600" />
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">CMS Jadwal Tahapan (WIB)</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void apiPatch(`/api/admin/api/selection/batches/${encodeURIComponent(activeBatch.id)}`, {
                          isPublished: !activeBatch.isPublished,
                        }).then(loadBatches)
                      }
                      className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      {activeBatch.isPublished ? 'Tarik Publikasi API' : 'Publikasikan ke API'}
                    </button>
                  </div>

                  <div className="space-y-2 text-xs">
                    {(activeBatch.schedules || []).map((s: any) => (
                      <div key={s.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                        <div className="flex items-center justify-between font-medium text-slate-900 dark:text-slate-100">
                          <span>{s.stageLabel}</span>
                          <span className="font-mono text-[11px] text-slate-500">rev #{s.revisionNo}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                          {s.startsAtWib} — {s.endsAtWib}
                        </div>
                      </div>
                    ))}
                  </div>

                  <form onSubmit={handleSaveSchedule} className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <select
                      value={schedStageKey}
                      onChange={(e) => setSchedStageKey(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="pendaftaran">Tahap Pendaftaran</option>
                      <option value="seleksi_administrasi">Seleksi Administrasi</option>
                      <option value="cbt">Tes Tertulis / CBT</option>
                      <option value="video_profil">Penilaian Video Profil</option>
                      <option value="pengumuman">Pengumuman Kelulusan</option>
                    </select>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="datetime-local"
                        required
                        value={schedStartsAt}
                        onChange={(e) => setSchedStartsAt(e.target.value)}
                        className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <input
                        type="datetime-local"
                        required
                        value={schedEndsAt}
                        onChange={(e) => setSchedEndsAt(e.target.value)}
                        className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                    <button type="submit" className="w-full px-3 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg">
                      Simpan / Perbarui Jadwal Tahap
                    </button>
                  </form>
                </div>

                {/* Announcements CMS */}
                <div className="lg:col-span-6 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-sky-600" />
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Pengumuman Seleksi ({announcements.length})
                    </h2>
                  </div>
                  <form onSubmit={handleCreateAnnouncement} className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        required
                        value={annTitle}
                        onChange={(e) => setAnnTitle(e.target.value)}
                        placeholder="Judul pengumuman seleksi"
                        className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <select
                        value={annCategory}
                        onChange={(e) => setAnnCategory(e.target.value)}
                        className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        <option value="publik">Publik</option>
                        <option value="batch">Batch</option>
                        <option value="tahap">Per Tahap</option>
                        <option value="internal">Internal</option>
                      </select>
                    </div>
                    <textarea
                      rows={2}
                      value={annBody}
                      onChange={(e) => setAnnBody(e.target.value)}
                      placeholder="Ringkasan atau isi pengumuman resmi..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                        <input type="checkbox" checked={mirrorSatu} onChange={(e) => setMirrorSatu(e.target.checked)} />
                        Salin juga ke Pengumuman SATU DPBI
                      </label>
                      <button type="submit" className="px-3.5 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg">
                        Terbitkan
                      </button>
                    </div>
                  </form>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-48 overflow-y-auto text-xs">
                    {announcements.map((a) => (
                      <div key={a.id} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{a.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {a.category} · {formatTanggalIndonesia(a.created_at)}
                          </div>
                        </div>
                        <DotStatus state={a.status === 'terbit' ? 'ok' : 'muted'} label={a.status} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Participants & Approval-Gated Sync */}
              <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Peserta & Sinkronisasi ke Personalia ({participants.length})
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Hanya peserta lulus dan sudah disetujui Super Admin tanpa konflik yang dapat disinkronkan menjadi Duta di modul Personalia.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleEvaluate()}
                      className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg"
                    >
                      Hitung Skor & Peringkat
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSync('preview')}
                      className="px-3 py-2 text-xs font-medium border border-sky-300 dark:border-sky-800 text-sky-700 dark:text-sky-300 rounded-lg"
                    >
                      Preview Dry-Run Sync
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSync('execute')}
                      className="px-3.5 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Sinkronkan yang Disetujui</span>
                    </button>
                  </div>
                </div>

                {previewResult ? (
                  <div className="p-3 rounded-lg bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 text-xs text-sky-900 dark:text-sky-200">
                    Hasil Preview: {previewResult.readyCount} kandidat siap masuk Personalia, {previewResult.blockedCount} tertahan gerbang validasi.
                  </div>
                ) : null}

                {participants.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    Belum ada peserta dikirim dari aplikasi portal seleksi eksternal (/api/v1/platform/selection/candidates).
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                        <tr>
                          <th className="py-2 px-3 font-medium">Peringkat & Peserta</th>
                          <th className="py-2 px-3 font-medium">Provinsi</th>
                          <th className="py-2 px-3 font-medium">Skor Akhir</th>
                          <th className="py-2 px-3 font-medium">Hasil & Persetujuan</th>
                          <th className="py-2 px-3 text-right font-medium">Keputusan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {participants.map((p) => (
                          <tr key={p.id}>
                            <td className="py-2 px-3">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {p.rank_position ? `#${p.rank_position} · ` : ''}
                                {p.full_name}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {p.registration_number} · {p.email}
                              </div>
                            </td>
                            <td className="py-2 px-3 font-mono">{p.province_code}</td>
                            <td className="py-2 px-3 tabular-nums font-semibold">{p.final_score ?? '—'}</td>
                            <td className="py-2 px-3 space-y-1">
                              <DotStatus state={approvalStateKind(p.final_status)} label={`Hasil: ${p.final_status}`} />
                              <div>
                                <DotStatus
                                  state={p.synced_personnel_id ? 'ok' : approvalStateKind(p.approval_status)}
                                  label={p.synced_personnel_id ? 'Tersinkron ke Personalia' : `Approval: ${p.approval_status}`}
                                />
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right space-x-2 whitespace-nowrap">
                              {!p.synced_personnel_id ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleApproveParticipant(p.id, 'disetujui')}
                                    className="px-2.5 py-1 bg-emerald-600 text-white rounded"
                                  >
                                    Setujui
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleApproveParticipant(p.id, 'ditolak')}
                                    className="px-2.5 py-1 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 rounded"
                                  >
                                    Tolak
                                  </button>
                                </>
                              ) : (
                                <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300">{p.synced_personnel_id}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {syncLogs.length > 0 ? (
                  <div className="pt-2 text-xs text-slate-500">
                    Log Sinkronisasi Terakhir: {syncLogs.length} entri tercatat.
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      )}

      <Modal open={batchModal} onClose={() => setBatchModal(false)} title="Buat Batch Seleksi Baru">
        <form onSubmit={handleCreateBatch} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Kode Batch (Unik)</label>
            <input
              type="text"
              required
              value={batchCode}
              onChange={(e) => setBatchCode(e.target.value)}
              placeholder="DPBI-SEL-2026"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Judul Periode Seleksi</label>
            <input
              type="text"
              required
              value={batchTitle}
              onChange={(e) => setBatchTitle(e.target.value)}
              placeholder="Seleksi Nasional Duta Pelajar Berbudaya 2026"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Passing Grade (0–100)</label>
            <input
              type="number"
              min={0}
              max={100}
              value={passingGrade}
              onChange={(e) => setPassingGrade(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBatchModal(false)} className="px-4 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg">
              Simpan Batch
            </button>
          </div>
        </form>
      </Modal>
    </AdminApiShell>
  );
}

export function ApiMonitoringPage() {
  const [data, setData] = useState<Record<string, any> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiGet<Record<string, any>>('/api/admin/api/monitoring');
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat telemetri server nyata.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AdminApiShell
      activeSection="monitoring"
      title="Monitoring Infrastruktur & Telemetri Nyata Server"
      subtitle="Pembacaan langsung dari host OS, proses Node.js, SQLite WAL, kuota storage, antrean, serta latensi API 24 jam (tanpa metrik simulasi)."
      actions={
        <button
          type="button"
          onClick={() => void load()}
          className="px-3 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-lg inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Segarkan Telemetri</span>
        </button>
      }
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}

      {loading || !data ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">CPU Load & Uptime Node.js</div>
              <div className="text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50 mt-1">
                {data.host.loadAvg1m} · {data.host.cpuCount} core
              </div>
              <div className="text-xs text-slate-500 mt-1">Uptime {data.host.uptimeSeconds} detik</div>
            </div>
            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Memori Proses RSS / Host</div>
              <div className="text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50 mt-1">
                {formatBytes(data.host.processRssBytes)}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Host free: {formatBytes(data.host.systemMemoryFreeBytes)} / {formatBytes(data.host.systemMemoryTotalBytes)}
              </div>
            </div>
            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Latensi API 24 Jam (p50 / p95 / p99)</div>
              <div className="text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50 mt-1">
                {data.api24h.p50LatencyMs} / {data.api24h.p95LatencyMs} / {data.api24h.p99LatencyMs} ms
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Total {data.api24h.total || 0} req · 429: {data.api24h.s429 || 0} · 5xx: {data.api24h.s5xx || 0}
              </div>
            </div>
            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Ukuran Database SQLite & WAL</div>
              <div className="text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50 mt-1">
                {formatBytes(data.database.sqliteFileBytes)}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                WAL: {formatBytes(data.database.walFileBytes)} · Mode: {data.database.journalMode}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Kesiapan Skala & Single-Writer Notice</h2>
                <DotStatus state={data.database.quickCheck === 'ok' ? 'ok' : 'bad'} label={`quick_check: ${data.database.quickCheck}`} />
              </div>
              <p className="text-slate-600 dark:text-slate-300">{data.database.singleWriterNotice}</p>
              <p className="text-slate-500 dark:text-slate-400">{data.database.postgresqlReadiness}</p>
            </div>

            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5 text-xs">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Penyimpanan & Sub-Layanan</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-slate-500 block">Objek Platform Storage</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {data.storage.platformObjectsCount} objek ({formatBytes(data.storage.platformObjectsBytes)})
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Disk Tersedia Host</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {data.host.diskFreeBytes ? formatBytes(data.host.diskFreeBytes) : 'Tidak terbaca'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Webhook Sukses / Gagal</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {data.webhooks.succeeded} / {data.webhooks.failed}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Email Mode</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{data.email.runtime.deliveryMode}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminApiShell>
  );
}

export function ApiBackupsPage() {
  const [data, setData] = useState<{ backups: Array<Record<string, any>>; storageDir: string; retentionPolicyDays: number; walMode: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<Record<string, any> | null>(null);
  const [verifyReport, setVerifyReport] = useState<Record<string, any> | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<any>('/api/admin/api/backups');
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat pusat backup & restore.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await apiPost<{ backupName: string; integrityCheck: string }>('/api/admin/api/backups/create', {});
      setNotice(`Backup terverifikasi '${res.backupName}' berhasil dibuat (PRAGMA integrity_check: ${res.integrityCheck}).`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal membuat backup WAL-safe.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      const res = await apiPost<Record<string, any>>(`/api/admin/api/backups/${encodeURIComponent(id)}/verify`, {});
      setVerifyReport(res);
      setNotice(
        res.compatible
          ? `Arsip '${res.backupName}' LOLOS verifikasi SHA-256, SQLite integrity_check, & schema v${res.schemaVersion}.`
          : `Arsip '${res.backupName}' GAGAL verifikasi kelayakan restore.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memverifikasi arsip backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiPost<{ restoredBackupName: string; preRestoreRollback: { backupName: string } }>(
        `/api/admin/api/backups/${encodeURIComponent(restoreTarget.id)}/restore`,
        { confirmed: true }
      );
      setRestoreTarget(null);
      setNotice(
        `Pemulihan dari '${res.restoredBackupName}' berhasil. Snapshot rollback otomatis tersimpan sebagai '${res.preRestoreRollback.backupName}'.`
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal melakukan restore backup.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminApiShell
      activeSection="backups"
      title="Backup & Restore Terverifikasi (WAL-Safe + Rollback Otomatis)"
      subtitle="Snapshot VACUUM INTO atomik, verifikasi SHA-256 + PRAGMA integrity_check pada berkas sementara, dan pembuatan snapshot rollback otomatis sebelum restore."
      actions={
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleCreate()}
          className="px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg inline-flex items-center gap-1.5"
        >
          <DatabaseBackup className="w-3.5 h-3.5" />
          <span>Buat Backup Terverifikasi</span>
        </button>
      }
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}

      {verifyReport ? (
        <div className="bg-white dark:bg-[#111318] border border-sky-200 dark:border-sky-900 rounded-xl p-4 text-xs space-y-1">
          <div className="font-semibold text-slate-900 dark:text-slate-100">Hasil Uji Verifikasi Dalam Arsip: {verifyReport.backupName}</div>
          <div className="text-slate-600 dark:text-slate-300 font-mono">
            SHA-256 valid: {String(verifyReport.sha256Valid)} · SQLite integrity: {verifyReport.integrityCheck} · FK violations:{' '}
            {verifyReport.foreignKeyViolations} · Schema version: v{verifyReport.schemaVersion}
          </div>
        </div>
      ) : null}

      {loading || !data ? (
        <LoadingSkeleton rows={4} />
      ) : data.backups.length === 0 ? (
        <EmptyState
          title="Belum Ada Snapshot Backup WAL"
          description="Buat snapshot SQLite WAL-safe menggunakan VACUUM INTO beserta verifikasi SHA-256 dan PRAGMA integrity_check."
          actionLabel="Buat Backup Terverifikasi"
          onAction={() => void handleCreate()}
        />
      ) : (
        <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="py-2.5 px-3 font-medium">Nama Arsip</th>
                <th className="py-2.5 px-3 font-medium">Jenis</th>
                <th className="py-2.5 px-3 font-medium">Ukuran</th>
                <th className="py-2.5 px-3 font-medium">Status Berkas</th>
                <th className="py-2.5 px-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {data.backups.map((b) => (
                <tr key={b.id}>
                  <td className="py-2.5 px-3">
                    <div className="font-mono font-medium text-slate-900 dark:text-slate-100">{b.backup_name}</div>
                    <div className="text-[11px] text-slate-500">{formatTanggalIndonesia(b.created_at)}</div>
                  </td>
                  <td className="py-2.5 px-3">{b.backup_type}</td>
                  <td className="py-2.5 px-3 tabular-nums">{formatBytes(b.size_bytes)}</td>
                  <td className="py-2.5 px-3">
                    <DotStatus state={b.fileExists ? 'ok' : 'bad'} label={b.fileExists ? 'Tersedia di Disk' : 'Hilang'} />
                  </td>
                  <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      disabled={!b.fileExists || busy}
                      onClick={() => void handleVerify(b.id)}
                      className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded inline-flex items-center gap-1"
                    >
                      <ShieldCheck className="w-3 h-3" />
                      <span>Verifikasi</span>
                    </button>
                    <button
                      type="button"
                      disabled={!b.fileExists || busy}
                      onClick={() => setRestoreTarget(b)}
                      className="px-2.5 py-1 bg-amber-600 text-white rounded inline-flex items-center gap-1"
                    >
                      <ArchiveRestore className="w-3 h-3" />
                      <span>Restore</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={Boolean(restoreTarget)} onClose={() => setRestoreTarget(null)} title="Konfirmasi Pemulihan Database (Restore)">
        {restoreTarget ? (
          <div className="space-y-4 text-xs text-slate-700 dark:text-slate-300">
            <p>
              Anda akan memulihkan database SATU DPBI dari arsip{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{restoreTarget.backup_name}</span>.
            </p>
            <p className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300">
              Sebelum menimpa database aktif, sistem akan melakukan verifikasi SHA-256 + PRAGMA integrity_check dan menyimpan snapshot{' '}
              <span className="font-mono">pre_restore_rollback</span> secara otomatis.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRestoreTarget(null)} className="px-4 py-2 border border-slate-200 dark:border-slate-700 rounded-lg">
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmRestore()}
                className="px-4 py-2 bg-red-600 text-white font-medium rounded-lg"
              >
                {busy ? 'Memulihkan...' : 'Ya, Pulihkan Sekarang'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </AdminApiShell>
  );
}

export function ApiIncidentsAlertsPage() {
  const [alertsData, setAlertsData] = useState<{ rules: Array<Record<string, any>>; alerts: Array<Record<string, any>> }>({ rules: [], alerts: [] });
  const [incidents, setIncidents] = useState<Array<Record<string, any>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create incident modal
  const [incModal, setIncModal] = useState(false);
  const [incTitle, setIncTitle] = useState('');
  const [incSeverity, setIncSeverity] = useState('sedang');
  const [incService, setIncService] = useState('API Gateway');
  const [incDesc, setIncDesc] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [alRes, incRes] = await Promise.all([
        apiGet<{ rules: Array<Record<string, any>>; alerts: Array<Record<string, any>> }>('/api/admin/api/alerts'),
        apiGet<{ incidents: Array<Record<string, any>> }>('/api/admin/api/incidents'),
      ]);
      setAlertsData(alRes);
      setIncidents(incRes.incidents || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat insiden & aturan alert.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleEvaluateAlerts = async () => {
    setError('');
    try {
      const res = await apiPost<{ evaluatedRules: number; newlyTriggered: Array<any> }>('/api/admin/api/alerts/evaluate', {});
      setNotice(
        `Evaluasi ${res.evaluatedRules} aturan selesai. ${res.newlyTriggered.length} alert baru dipicu.`
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal mengevaluasi aturan alert.');
    }
  };

  const handleAckAlert = async (id: string) => {
    try {
      await apiPost(`/api/admin/api/alerts/${encodeURIComponent(id)}/acknowledge`, {});
      setNotice('Alert telah dikonfirmasi (acknowledged).');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal acknowledge alert.');
    }
  };

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiPost<{ incidentCode: string }>('/api/admin/api/incidents', {
        title: incTitle.trim(),
        severity: incSeverity,
        affectedService: incService.trim(),
        description: incDesc.trim(),
      });
      setIncModal(false);
      setIncTitle('');
      setIncDesc('');
      setNotice(`Insiden ${res.incidentCode} berhasil dicatat.`);
      await load();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal membuat catatan insiden.');
    }
  };

  const handleTransitionIncident = async (id: string, status: string) => {
    try {
      await apiPatch(`/api/admin/api/incidents/${encodeURIComponent(id)}`, { status });
      setNotice(`Status insiden diperbarui ke ${status}.`);
      await load();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal memperbarui insiden.');
    }
  };

  return (
    <AdminApiShell
      activeSection="incidents"
      title="Manajemen Insiden & Alert Metrik"
      subtitle="Evaluasi otomatis ambang 5xx API, dead-letter queue, kegagalan webhook, dan pelacakan siklus hidup insiden."
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleEvaluateAlerts()}
            className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg inline-flex items-center gap-1.5"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Evaluasi Metrik Sekarang</span>
          </button>
          <button
            type="button"
            onClick={() => setIncModal(true)}
            className="px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Catat Insiden</span>
          </button>
        </div>
      }
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Alert Aktif & Riwayat ({alertsData.alerts.length})
              </h2>
              {alertsData.alerts.length === 0 ? (
                <p className="text-xs text-slate-500">Tidak ada alert metrik yang terpicu.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {alertsData.alerts.map((a) => (
                    <div key={a.id} className="py-2.5 flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium text-slate-900 dark:text-slate-100">{a.title}</div>
                        <div className="text-[11px] text-slate-500">{a.message}</div>
                      </div>
                      {a.status === 'open' ? (
                        <button
                          type="button"
                          onClick={() => void handleAckAlert(a.id)}
                          className="px-2 py-1 bg-amber-600 text-white rounded shrink-0"
                        >
                          Ack
                        </button>
                      ) : (
                        <DotStatus state="ok" label="Acknowledged" />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Aturan Ambang Alert ({alertsData.rules.length})</h2>
              {alertsData.rules.map((r) => (
                <div key={r.id} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800/70 last:border-0">
                  <div>
                    <div className="font-medium text-slate-800 dark:text-slate-200">{r.title}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {r.metric_key} ≥ {r.threshold_value}
                    </div>
                  </div>
                  <DotStatus state={r.enabled ? 'ok' : 'muted'} label={r.severity} />
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <AlertOctagon className="w-4 h-4 text-red-600" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Daftar Insiden Platform ({incidents.length})</h2>
            </div>
            {incidents.length === 0 ? (
              <EmptyState title="Belum Ada Insiden" description="Catat gangguan operasional untuk melacak root cause dan tindak lanjut." />
            ) : (
              <div className="space-y-3">
                {incidents.map((inc) => (
                  <div key={inc.id} className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {inc.incident_code} · {inc.affected_service}
                        </div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{inc.title}</div>
                      </div>
                      <DotStatus state={approvalStateKind(inc.status)} label={`${inc.status} (${inc.severity})`} />
                    </div>
                    {inc.description ? <p className="text-slate-600 dark:text-slate-300">{inc.description}</p> : null}
                    <div className="flex flex-wrap gap-2 pt-1">
                      {['Identified', 'Monitoring', 'Resolved'].map((st) =>
                        inc.status !== st ? (
                          <button
                            key={st}
                            type="button"
                            onClick={() => void handleTransitionIncident(inc.id, st)}
                            className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            Tandai {st}
                          </button>
                        ) : null
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <Modal open={incModal} onClose={() => setIncModal(false)} title="Catat Insiden Platform Baru">
        <form onSubmit={handleCreateIncident} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Judul Insiden</label>
            <input
              type="text"
              required
              value={incTitle}
              onChange={(e) => setIncTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Severity</label>
              <select
                value={incSeverity}
                onChange={(e) => setIncSeverity(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="rendah">Rendah</option>
                <option value="sedang">Sedang</option>
                <option value="tinggi">Tinggi</option>
                <option value="kritis">Kritis</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Layanan Terdampak</label>
              <input
                type="text"
                value={incService}
                onChange={(e) => setIncService(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Deskripsi Awal</label>
            <textarea
              rows={3}
              value={incDesc}
              onChange={(e) => setIncDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setIncModal(false)} className="px-4 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg">
              Simpan Insiden
            </button>
          </div>
        </form>
      </Modal>
    </AdminApiShell>
  );
}

export function ApiAuditLogsPage() {
  const [data, setData] = useState<{ apiAudits: Array<Record<string, any>>; usageLogs: Array<Record<string, any>> } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<{ apiAudits: Array<Record<string, any>>; usageLogs: Array<Record<string, any>> }>('/api/admin/api/audit?limit=80');
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat audit log API.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AdminApiShell
      activeSection="audit"
      title="Audit Tata Kelola & Log Permintaan API Gateway"
      subtitle="Rekaman permanen setiap aksi perubahan konfigurasi platform dan lalu lintas endpoint eksternal."
      actions={
        <button
          type="button"
          onClick={() => void load()}
          className="px-3 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-lg inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Muat Ulang</span>
        </button>
      }
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}

      {loading || !data ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Audit Tata Kelola ({data.apiAudits.length})</h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs max-h-[520px] overflow-y-auto">
              {data.apiAudits.map((a) => (
                <div key={a.id} className="py-2.5 space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{a.action}</span>
                    <span className="text-[11px] text-slate-500">{formatTanggalIndonesia(a.created_at)}</span>
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">
                    Aktor: {a.actor_name} · Target: {a.target_type}/{a.target_id}
                  </div>
                  {a.detail ? <div className="font-mono text-[11px] text-slate-500 truncate">{a.detail}</div> : null}
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Log Permintaan Gateway ({data.usageLogs.length})</h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs max-h-[520px] overflow-y-auto">
              {data.usageLogs.map((u) => (
                <div key={u.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-slate-900 dark:text-slate-100 truncate">
                      {u.method} {u.endpoint}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {u.ip_address || '—'} · {u.latency_ms} ms · {formatTanggalIndonesia(u.created_at)}
                    </div>
                  </div>
                  <DotStatus state={u.status_code < 400 ? 'ok' : u.status_code === 429 ? 'warn' : 'bad'} label={`HTTP ${u.status_code}`} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </AdminApiShell>
  );
}

export function ApiDocumentationPage() {
  const [spec, setSpec] = useState<Record<string, any> | null>(null);
  const [testOutput, setTestOutput] = useState<string>('');
  const [testing, setTesting] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void apiGet<Record<string, any>>('/api/v1/docs')
      .then((res) => setSpec(res))
      .finally(() => setLoading(false));
  }, []);

  const runLiveTest = async (endpoint: string) => {
    setTesting(true);
    try {
      const res = await apiGet<Record<string, any>>(endpoint);
      setTestOutput(JSON.stringify(res, null, 2));
    } catch (e) {
      setTestOutput(JSON.stringify({ error: e instanceof Error ? e.message : 'Gagal memuat respons.' }, null, 2));
    } finally {
      setTesting(false);
    }
  };

  const paths = spec?.paths ? Object.entries(spec.paths as Record<string, any>) : [];

  return (
    <AdminApiShell
      activeSection="documentation"
      title="Spesifikasi OpenAPI 3.1, Konsol Uji & Changelog Platform"
      subtitle="Dokumentasi mesin langsung dari /api/v1/docs beserta arsitektur Model A (aktif) dan peta jalan Model B (arsitektural)."
    >
      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <div className="space-y-5">
          <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-sky-600" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {spec?.info?.title || 'DPBI Platform OpenAPI 3.1'} · v{spec?.info?.version || '5.1.0'}
                </h2>
              </div>
              <button
                type="button"
                disabled={testing}
                onClick={() => void runLiveTest('/api/v1/public/selection-status')}
                className="px-3.5 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg inline-flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Uji GET /api/v1/public/selection-status</span>
              </button>
            </div>

            {testOutput ? (
              <pre className="p-3 rounded-lg bg-slate-950 text-emerald-300 text-[11px] font-mono overflow-x-auto max-h-64">
                {testOutput}
              </pre>
            ) : null}

            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs max-h-96 overflow-y-auto pr-1">
              {paths.map(([routePath, methods]) => (
                <div key={routePath} className="py-2.5 flex flex-col md:flex-row md:items-start md:justify-between gap-1.5 md:gap-6">
                  <code className="font-mono font-medium text-slate-900 dark:text-slate-100 shrink-0">{routePath}</code>
                  <div className="flex flex-col gap-0.5 text-[11px] font-mono text-sky-700 dark:text-sky-300 md:text-right min-w-0">
                    {Object.entries(methods as Record<string, any>).map(([m, meta]) => (
                      <div key={m} className="break-words">
                        <span className="font-semibold">{m.toUpperCase()}</span> — {meta?.summary || ''}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2 text-xs">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Model Deployment & Arsitektur Platform v5.0.0</h2>
            <p className="text-slate-600 dark:text-slate-300">
              <strong>Model A (Aktif Saat Ini):</strong> SATU DPBI menyediakan Central API Gateway, App Registry 7-tahap, DBaaS terisolasi per tenant,
              Object Storage dengan signed URL, Layanan Email terpusat, Import/Export Engine, Webhooks 2-arah, Antrean Persisten, dan Pipeline Seleksi 3-Tahap.
            </p>
            <p className="text-slate-500 dark:text-slate-400">
              <strong>Model B (Tahap Arsitektural Berikutnya):</strong> Runtime App Hosting / Container Orchestration untuk hosting proses frontend/worker aplikasi eksternal di VPS belum diaktifkan dalam rilisan ini.
            </p>
          </div>
        </div>
      )}
    </AdminApiShell>
  );
}
