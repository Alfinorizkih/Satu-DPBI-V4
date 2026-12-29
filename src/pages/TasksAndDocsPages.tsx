import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckSquare,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  History,
  Link2,
  Lock,
  MessageSquare,
  Paperclip,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import { ConfirmDialog } from '../components/ui';
import {
  FormActionFooter,
  InlineLeaveGuardBanner,
  PageShellHeader,
  useUnsavedChangesGuard,
} from '../components/ui/PageScaffold';
import {
  EmptyState,
  FileDropzone,
  GlassCard,
  LoadingSkeleton,
  Pagination,
  StatusIndicator,
} from '../components/ui/Primitives';
import { A4PrintModal, type PrintDocumentConfig } from '../components/print/A4PrintEngine';
import { DocumentShareLinksModal } from '../components/DocumentShareLinksModal';
import type { DocumentRecord, FlagshipProgramRecord, PersonnelRecord, TaskRecord, TaskStatus } from '../lib/types';
import { formatTanggalIndonesia } from '../lib/rbac';
import { AutosaveBadge, DraftRecoveryAndConflictBanner, useWorkDraft } from '../components/AutosaveStatus';

const EIGHT_STAGE_LIST: { status: TaskStatus; label: string }[] = [
  { status: 'draf', label: 'Draf' },
  { status: 'diterbitkan', label: 'Diterbitkan' },
  { status: 'diterima', label: 'Diterima' },
  { status: 'dikerjakan', label: 'Dikerjakan' },
  { status: 'menunggu_pemeriksaan', label: 'Menunggu Pemeriksaan' },
  { status: 'perlu_revisi', label: 'Perlu Revisi' },
  { status: 'selesai', label: 'Selesai' },
  { status: 'diarsipkan', label: 'Diarsipkan' },
];

const TASK_ALLOWED_FROM: Record<string, { to: TaskStatus; label: string; tone: 'sky' | 'emerald' | 'amber' | 'slate'; reviewerOnly?: boolean }[]> = {
  draf: [{ to: 'diterbitkan', label: 'Terbitkan Tugas', tone: 'sky', reviewerOnly: true }],
  belum_dimulai: [
    { to: 'diterima', label: 'Terima Tugas', tone: 'sky' },
    { to: 'dikerjakan', label: 'Mulai Kerjakan', tone: 'sky' },
    { to: 'menunggu_pemeriksaan', label: 'Ajukan Pemeriksaan', tone: 'emerald' },
  ],
  diterbitkan: [
    { to: 'diterima', label: 'Terima Tugas', tone: 'sky' },
    { to: 'dikerjakan', label: 'Mulai Kerjakan', tone: 'sky' },
  ],
  diterima: [
    { to: 'dikerjakan', label: 'Mulai Kerjakan', tone: 'sky' },
    { to: 'menunggu_pemeriksaan', label: 'Ajukan Pemeriksaan', tone: 'emerald' },
  ],
  dikerjakan: [{ to: 'menunggu_pemeriksaan', label: 'Ajukan Pemeriksaan', tone: 'emerald' }],
  menunggu: [
    { to: 'selesai', label: 'Setujui & Selesaikan', tone: 'emerald', reviewerOnly: true },
    { to: 'perlu_revisi', label: 'Kembalikan untuk Revisi', tone: 'amber', reviewerOnly: true },
  ],
  perlu_revisi: [
    { to: 'dikerjakan', label: 'Kerjakan Revisi', tone: 'sky' },
    { to: 'menunggu_pemeriksaan', label: 'Ajukan Pemeriksaan Ulang', tone: 'emerald' },
  ],
  perlu_perhatian: [
    { to: 'dikerjakan', label: 'Kerjakan Ulang', tone: 'sky' },
    { to: 'menunggu_pemeriksaan', label: 'Ajukan Pemeriksaan', tone: 'emerald' },
  ],
  menunggu_pemeriksaan: [
    { to: 'selesai', label: 'Setujui & Selesaikan', tone: 'emerald', reviewerOnly: true },
    { to: 'perlu_revisi', label: 'Minta Revisi', tone: 'amber', reviewerOnly: true },
  ],
  selesai: [
    { to: 'diarsipkan', label: 'Arsipkan Tugas', tone: 'slate', reviewerOnly: true },
    { to: 'perlu_revisi', label: 'Buka Kembali (Revisi)', tone: 'amber', reviewerOnly: true },
  ],
  diarsipkan: [],
};

function getTaskProgress(t: TaskRecord): number {
  if (t.checklist && t.checklist.length > 0) {
    const doneCount = t.checklist.filter((c) => c.done).length;
    return Math.round((doneCount / t.checklist.length) * 100);
  }
  if (t.status === 'selesai' || t.status === 'diarsipkan') return 100;
  if (t.status === 'menunggu_pemeriksaan' || t.status === 'menunggu') return 80;
  if (t.status === 'dikerjakan') return 55;
  if (t.status === 'perlu_revisi' || t.status === 'perlu_perhatian') return 45;
  if (t.status === 'diterima') return 25;
  if (t.status === 'diterbitkan') return 10;
  return 0;
}

const PRIORITY_STYLES: Record<string, string> = {
  mendesak: 'text-rose-600 dark:text-rose-400 font-bold',
  tinggi: 'text-amber-600 dark:text-amber-400 font-semibold',
  sedang: 'text-sky-600 dark:text-sky-400 font-medium',
  rendah: 'text-slate-500 dark:text-slate-400',
};

export function TasksPage({
  scope = 'all',
  mode = 'list',
  id,
  initialId,
}: {
  scope?: 'all' | 'mine';
  mode?: 'list' | 'create' | 'detail';
  id?: string;
  initialId?: string;
}) {
  const { user, can, notify, navigate } = useAuth();
  const resolvedId = id || initialId;
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [programs, setPrograms] = useState<FlagshipProgramRecord[]>([]);
  const [view, setView] = useState<'list' | 'kanban' | 'calendar'>('list');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [activeTask, setActiveTask] = useState<TaskRecord | null>(null);
  const [comments, setComments] = useState<Record<string, unknown>[]>([]);
  const [taskHistory, setTaskHistory] = useState<
    { id: string; fromStatus: string | null; toStatus: string; actorName: string; note: string; evidenceFileId: string | null; createdAt: string }[]
  >([]);
  const [transitionNote, setTransitionNote] = useState('');
  const [evidenceFileId, setEvidenceFileId] = useState<string | null>(null);
  const [evidenceFileName, setEvidenceFileName] = useState<string | null>(null);
  const [evidenceNote, setEvidenceNote] = useState('');
  const [transitioning, setTransitioning] = useState(false);
  const [sendingReminders, setSendingReminders] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [taskConflictError, setTaskConflictError] = useState<string | null>(null);
  const [createDirty, setCreateDirty] = useState(false);
  const {
    confirmLeaveOpen: createLeaveOpen,
    guardAction: guardCreateLeave,
    confirmLeave: confirmCreateLeave,
    cancelLeave: cancelCreateLeave,
  } = useUnsavedChangesGuard(mode === 'create' && createDirty);

  const [form, setForm] = useState({
    title: '',
    description: '',
    instructions: '',
    completionIndicator: '',
    priority: 'sedang',
    deadline: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    provinceCode: '32',
    recurrence: 'tidak',
    programId: '',
    dependsOnTaskId: '',
    asDraft: false,
    attachmentFileId: null as string | null,
    attachmentFileName: null as string | null,
  });
  const updateForm = (patch: Partial<typeof form>) => {
    setCreateDirty(true);
    setForm((prev) => ({ ...prev, ...patch }));
  };
  const taskDraft = useWorkDraft('tugas', 'baru', form, {
    enabled: mode === 'create',
    dirty: createDirty,
    onApplyServerDraft: (d) => {
      setForm((prev) => ({ ...prev, ...d }));
      setCreateDirty(true);
    },
  });
  const [bulkForm, setBulkForm] = useState({
    title: '',
    description: '',
    priority: 'sedang',
    deadline: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    provinceCode: '32',
  });

  const load = () => {
    setLoading(true);
    Promise.all([
      apiGet<{ tasks: TaskRecord[] }>('/api/tasks'),
      apiGet<{ programs: FlagshipProgramRecord[] }>('/api/programs').catch(() => ({ programs: [] })),
    ])
      .then(async ([res, progRes]) => {
        setTasks(res.tasks);
        setPrograms(progRes.programs || []);
        if (resolvedId) {
          const found = res.tasks.find((t) => t.id === resolvedId || t.referenceNumber === resolvedId);
          if (found) {
            setActiveTask(found);
            const [cmRes, histRes] = await Promise.all([
              apiGet<{ comments: Record<string, unknown>[] }>(`/api/tasks/${found.id}/comments`).catch(() => ({ comments: [] })),
              apiGet<{
                history: {
                  id: string;
                  fromStatus: string | null;
                  toStatus: string;
                  actorName: string;
                  note: string;
                  evidenceFileId: string | null;
                  createdAt: string;
                }[];
              }>(`/api/tasks/${found.id}/history`).catch(() => ({ history: [] })),
            ]);
            setComments(cmRes.comments || []);
            setTaskHistory(histRes.history || []);
          } else {
            setActiveTask(null);
            setTaskHistory([]);
          }
        } else {
          setActiveTask(null);
          setTaskHistory([]);
        }
      })
      .catch((err) => notify(err instanceof Error ? err.message : 'Gagal memuat tugas.', 'error'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [resolvedId]);

  const handleStatus = async (id: string, status: TaskStatus) => {
    const current = tasks.find((t) => t.id === id) || activeTask;
    try {
      const res = await apiPatch<{ ok: boolean; version?: number; updatedAt?: string }>(`/api/tasks/${id}`, {
        status,
        expectedVersion: current?.version,
      });
      setTaskConflictError(null);
      const nextVer = res?.version ?? (current?.version ? current.version + 1 : undefined);
      const nextUpd = res?.updatedAt ?? current?.updatedAt;
      setTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, status, version: nextVer, updatedAt: nextUpd } : t))
      );
      if (activeTask?.id === id) {
        setActiveTask({ ...activeTask, status, version: nextVer, updatedAt: nextUpd });
      }
      notify('Status tugas diperbarui.', 'success');
    } catch (err) {
      if (err instanceof ApiError && (err.status === 409 || err.conflict) && err.conflict) {
        setTaskConflictError(err.message);
      }
      notify(err instanceof Error ? err.message : 'Gagal memperbarui tugas.', 'error');
    }
  };

  const toggleChecklist = async (task: TaskRecord, itemId: string) => {
    const next = task.checklist.map((c) => (c.id === itemId ? { ...c, done: !c.done } : c));
    try {
      const res = await apiPatch<{ ok: boolean; version?: number; updatedAt?: string }>(`/api/tasks/${task.id}`, {
        checklist: next,
        expectedVersion: task.version,
      });
      setTaskConflictError(null);
      const nextVer = res?.version ?? (task.version ? task.version + 1 : undefined);
      const nextUpd = res?.updatedAt ?? task.updatedAt;
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, checklist: next, version: nextVer, updatedAt: nextUpd } : t))
      );
      if (activeTask?.id === task.id) {
        setActiveTask({ ...task, checklist: next, version: nextVer, updatedAt: nextUpd });
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 409 || err.conflict) && err.conflict) {
        setTaskConflictError(err.message);
      }
      notify(err instanceof Error ? err.message : 'Gagal memperbarui checklist.', 'error');
    }
  };

  const handleTransition = async (taskId: string, toStatus: TaskStatus) => {
    if (toStatus === 'perlu_revisi' && transitionNote.trim().length < 5) {
      notify('Catatan revisi minimal 5 karakter wajib diisi saat mengembalikan tugas.', 'warning');
      return;
    }
    setTransitioning(true);
    try {
      const res = await apiPost<{ ok: boolean; status: TaskStatus; version?: number; updatedAt?: string }>(
        `/api/tasks/${taskId}/transition`,
        {
          toStatus,
          note: transitionNote.trim() || undefined,
          evidenceFileId: evidenceFileId || undefined,
          evidenceNote: evidenceNote.trim() || undefined,
        }
      );
      notify(`Tahap tugas diperbarui ke ${toStatus.replace(/_/g, ' ')}.`, 'success');
      setTransitionNote('');
      setEvidenceFileId(null);
      setEvidenceFileName(null);
      setEvidenceNote('');
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: res.status, version: res.version, updatedAt: res.updatedAt, evidenceFileId: evidenceFileId || t.evidenceFileId } : t
        )
      );
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui tahapan tugas.', 'error');
    } finally {
      setTransitioning(false);
    }
  };

  const handleSendReminders = async () => {
    setSendingReminders(true);
    try {
      const res = await apiPost<{ ok: boolean; remindedCount: number }>('/api/tasks/send-deadline-reminders', {});
      notify(`Berhasil mengirim ${res.remindedCount} pengingat tenggat tugas.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim pengingat tenggat.', 'error');
    } finally {
      setSendingReminders(false);
    }
  };

  const openTaskDetail = async (task: TaskRecord) => {
    setActiveTask(task);
    navigate(`/tugas/${encodeURIComponent(task.id)}`);
    try {
      const [cmRes, histRes] = await Promise.all([
        apiGet<{ comments: Record<string, unknown>[] }>(`/api/tasks/${task.id}/comments`).catch(() => ({ comments: [] })),
        apiGet<{
          history: {
            id: string;
            fromStatus: string | null;
            toStatus: string;
            actorName: string;
            note: string;
            evidenceFileId: string | null;
            createdAt: string;
          }[];
        }>(`/api/tasks/${task.id}/history`).catch(() => ({ history: [] })),
      ]);
      setComments(cmRes.comments);
      setTaskHistory(histRes.history);
    } catch {
      setComments([]);
      setTaskHistory([]);
    }
  };

  const submitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTask || !commentText.trim()) return;
    try {
      await apiPost(`/api/tasks/${activeTask.id}/comments`, { body: commentText });
      setCommentText('');
      const res = await apiGet<{ comments: Record<string, unknown>[] }>(`/api/tasks/${activeTask.id}/comments`);
      setComments(res.comments);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim komentar.', 'error');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/tasks', {
        ...form,
        programId: form.programId || null,
        dependsOnTaskId: form.dependsOnTaskId || null,
      });
      await taskDraft.clearServerDraft();
      notify(form.asDraft ? 'Draf tugas berhasil disimpan.' : 'Tugas baru diterbitkan.', 'success');
      setCreateDirty(false);
      setForm({
        title: '',
        description: '',
        instructions: '',
        completionIndicator: '',
        priority: 'sedang',
        deadline: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        provinceCode: '32',
        recurrence: 'tidak',
        programId: '',
        dependsOnTaskId: '',
        asDraft: false,
        attachmentFileId: null,
        attachmentFileName: null,
      });
      navigate(scope === 'mine' ? '/tugas-saya' : '/tugas');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat tugas.', 'error');
    }
  };

  const handleBulkAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiPost<{ assignedCount: number }>('/api/tasks/bulk-assign', bulkForm);
      notify(`Penugasan massal dikirim ke ${res.assignedCount} akun aktif di provinsi tersebut.`, 'success');
      setBulkOpen(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal penugasan massal.', 'error');
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  const kanbanColumns = EIGHT_STAGE_LIST;
  const canRemindDeadlines = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(
    user?.role || ''
  );
  const canReviewTask =
    canRemindDeadlines || user?.role === 'penanggung_jawab' || (activeTask && activeTask.creatorName === user?.fullName);

  const programNameById = new Map(programs.map((pr) => [pr.id, pr.name]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));

  const scopedTasks =
    scope === 'mine' && user
      ? tasks.filter(
          (t) => t.assigneeId === user.id || t.assigneeName === user.fullName || t.creatorName === user.fullName
        )
      : tasks;
  const visibleTasks = statusFilter ? scopedTasks.filter((t) => t.status === statusFilter) : scopedTasks;
  const doneCount = scopedTasks.filter((t) => t.status === 'selesai' || t.status === 'diarsipkan').length;
  const urgentCount = scopedTasks.filter(
    (t) => t.priority === 'mendesak' || t.status === 'perlu_revisi' || t.status === 'perlu_perhatian'
  ).length;

  const listPath = scope === 'mine' ? '/tugas-saya' : '/tugas';

  if (mode === 'create') {
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Pusat Tugas', onClick: () => guardCreateLeave(() => navigate(listPath)) },
            { label: 'Buat Tugas Baru' },
          ]}
          title="Buat Tugas Operasional Baru"
          description="Tetapkan judul, prioritas, tenggat waktu, program terkait, prasyarat dependensi, dan lampiran berkas."
          onBack={() => guardCreateLeave(() => navigate(listPath))}
          hasUnsavedChanges={createDirty}
          actions={<AutosaveBadge status={taskDraft.status} lastSavedAt={taskDraft.lastSavedAt} />}
        />
        <DraftRecoveryAndConflictBanner
          serverDraft={taskDraft.serverDraft}
          conflictInfo={taskDraft.conflictInfo}
          onRecover={taskDraft.recoverServerDraft}
          onDismiss={taskDraft.dismissServerDraft}
          onReloadLatest={taskDraft.reloadLatestAfterConflict}
          onForceOverwrite={taskDraft.forceSaveDraft}
        />
        <InlineLeaveGuardBanner
          open={createLeaveOpen}
          onContinueEditing={cancelCreateLeave}
          onDiscard={() => {
            setCreateDirty(false);
            confirmCreateLeave();
          }}
        />
        <GlassCard className="p-5 sm:p-6">
          <form onSubmit={handleCreate} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">Judul Tugas *</label>
              <input
                required
                value={form.title}
                onChange={(e) => updateForm({ title: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Deskripsi</label>
              <textarea
                rows={3}
                value={form.description}
                onChange={(e) => updateForm({ description: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Instruksi Pelaksanaan</label>
                <textarea
                  rows={2}
                  value={form.instructions}
                  onChange={(e) => updateForm({ instructions: e.target.value })}
                  placeholder="Langkah kerja spesifik yang wajib diikuti pelaksana..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Indikator Penyelesaian</label>
                <textarea
                  rows={2}
                  value={form.completionIndicator}
                  onChange={(e) => updateForm({ completionIndicator: e.target.value })}
                  placeholder="Bukti atau keluaran terukur agar tugas disetujui selesai..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Prioritas</label>
                <select
                  value={form.priority}
                  onChange={(e) => updateForm({ priority: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="rendah">Rendah</option>
                  <option value="sedang">Sedang</option>
                  <option value="tinggi">Tinggi</option>
                  <option value="mendesak">Mendesak</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Tenggat</label>
                <input
                  type="date"
                  required
                  value={form.deadline}
                  onChange={(e) => updateForm({ deadline: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Perulangan</label>
                <select
                  value={form.recurrence}
                  onChange={(e) => updateForm({ recurrence: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="tidak">Sekali</option>
                  <option value="mingguan">Mingguan</option>
                  <option value="bulanan">Bulanan</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Program Unggulan Terkait (Opsional)</label>
                <select
                  value={form.programId}
                  onChange={(e) => updateForm({ programId: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">Umum / Lintas Program</option>
                  {programs.map((pr) => (
                    <option key={pr.id} value={pr.id}>{pr.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Tugas Prasyarat / Depends On (Opsional)</label>
                <select
                  value={form.dependsOnTaskId}
                  onChange={(e) => updateForm({ dependsOnTaskId: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">Tanpa prasyarat</option>
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.referenceNumber} — {t.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <FileDropzone
              label="Lampiran Berkas Pendukung Tugas (PDF / Gambar, Opsional)"
              accept=".pdf,image/jpeg,image/png,image/webp"
              moduleName="tugas"
              uploadedFileName={form.attachmentFileName}
              onUploaded={(res) => updateForm({ attachmentFileId: res.fileId, attachmentFileName: res.fileName })}
            />
            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={form.asDraft}
                onChange={(e) => updateForm({ asDraft: e.target.checked })}
              />
              <span>Simpan sebagai Draf terlebih dahulu (tidak langsung diterbitkan)</span>
            </label>
            <FormActionFooter
              hasUnsavedChanges={createDirty}
              onCancel={() => guardCreateLeave(() => navigate(listPath))}
              submitLabel={form.asDraft ? 'Simpan Draf Tugas' : 'Simpan & Terbitkan Tugas'}
            />
          </form>
        </GlassCard>
      </div>
    );
  }

  if (mode === 'detail') {
    if (!activeTask) {
      return (
        <div className="space-y-6">
          <PageShellHeader
            breadcrumbs={[{ label: 'Pusat Tugas', onClick: () => navigate(listPath) }, { label: 'Detail Tugas' }]}
            title="Tugas Tidak Ditemukan"
            onBack={() => navigate(listPath)}
          />
          <EmptyState title="Tugas tidak ditemukan" description="Periksa kembali tautan tugas atau kembali ke daftar utama." />
        </div>
      );
    }

    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Pusat Tugas', onClick: () => navigate(listPath) },
            { label: activeTask.referenceNumber },
          ]}
          title={activeTask.title}
          description={`${activeTask.referenceNumber} · Penanggung jawab: ${activeTask.assigneeName} (${activeTask.provinceName || 'Nasional'}) · Tenggat ${formatTanggalIndonesia(activeTask.deadline)}`}
          onBack={() => navigate(listPath)}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <StatusIndicator status={activeTask.status} />
              <select
                value={activeTask.status}
                onChange={(e) => handleStatus(activeTask.id, e.target.value as TaskStatus)}
                aria-label="Ubah status tugas"
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-semibold"
              >
                {kanbanColumns.map((c) => (
                  <option key={c.status} value={c.status}>{c.label}</option>
                ))}
              </select>
            </div>
          }
        />

        {taskConflictError && (
          <div
            role="alert"
            className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3"
          >
            <span className="font-medium">{taskConflictError}</span>
            <button
              type="button"
              onClick={() => {
                setTaskConflictError(null);
                load();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang Data Terbaru
            </button>
          </div>
        )}

        <GlassCard className="p-5 sm:p-6 space-y-5 text-xs">
          {(activeTask.programId || activeTask.dependsOnTaskId) && (
            <div className="flex flex-wrap gap-2">
              {activeTask.programId && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-[#0284C7] font-semibold">
                  <Link2 className="w-3.5 h-3.5" /> Program: {programNameById.get(activeTask.programId) || activeTask.programId}
                </span>
              )}
              {activeTask.dependsOnTaskId && (() => {
                const dep = taskById.get(activeTask.dependsOnTaskId);
                if (!dep) return null;
                const blocked = dep.status !== 'selesai';
                return (
                  <button
                    type="button"
                    onClick={() => openTaskDetail(dep)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold ${
                      blocked
                        ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                        : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" /> Prasyarat: {dep.referenceNumber} — {dep.title} ({blocked ? 'Belum Selesai' : 'Selesai'})
                  </button>
                );
              })()}
            </div>
          )}

          <div className="space-y-1">
            <p className="font-bold text-slate-900 dark:text-white">Deskripsi Operasional</p>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
              {activeTask.description || 'Tidak ada catatan tambahan.'}
            </p>
          </div>

          {(activeTask.instructions || activeTask.completionIndicator) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/40 p-3.5 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">Instruksi Pelaksanaan</p>
                <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line">
                  {activeTask.instructions || 'Belum ada instruksi khusus.'}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/40 p-3.5 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">Indikator Penyelesaian</p>
                <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line">
                  {activeTask.completionIndicator || 'Belum ditentukan indikator penyelesaian khusus.'}
                </p>
              </div>
            </div>
          )}

          {/* 8-Stage Workflow & Evidence Submission */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-sm text-slate-900 dark:text-white">Alur Kerja 8-Tahap &amp; Bukti Penyelesaian</p>
              <StatusIndicator status={activeTask.status} />
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 text-[11px]">
              {EIGHT_STAGE_LIST.map((st, idx) => {
                const currentIdx = EIGHT_STAGE_LIST.findIndex((s) => s.status === activeTask.status);
                const isActive = st.status === activeTask.status;
                const isPast = currentIdx >= 0 && idx < currentIdx && st.status !== 'perlu_revisi';
                return (
                  <div
                    key={st.status}
                    className={`rounded-lg px-2 py-1.5 border text-center font-semibold truncate ${
                      isActive
                        ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/50 text-[#0284C7]'
                        : isPast
                        ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500'
                    }`}
                    title={st.label}
                  >
                    {st.label}
                  </div>
                );
              })}
            </div>

            {activeTask.evidenceFileId && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 p-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-emerald-800 dark:text-emerald-300">Bukti Penyelesaian Terlampir</p>
                  {activeTask.evidenceNote && <p className="text-slate-600 dark:text-slate-300">{activeTask.evidenceNote}</p>}
                </div>
                <a
                  href={apiUrl(`/api/files/${activeTask.evidenceFileId}/preview`)}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-700 font-semibold text-emerald-800 dark:text-emerald-300"
                >
                  Lihat Bukti
                </a>
              </div>
            )}

            {(TASK_ALLOWED_FROM[activeTask.status] || []).some((opt) => !opt.reviewerOnly || canReviewTask) && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Catatan Transisi / Revisi (min. 5 karakter untuk Revisi)</label>
                    <input
                      value={transitionNote}
                      onChange={(e) => setTransitionNote(e.target.value)}
                      placeholder="Catatan progres, hasil pemeriksaan, atau arahan revisi..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Catatan Bukti Penyelesaian (Opsional)</label>
                    <input
                      value={evidenceNote}
                      onChange={(e) => setEvidenceNote(e.target.value)}
                      placeholder="Ringkasan capaian atau tautan keluaran tugas..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                </div>
                <FileDropzone
                  label="Unggah Bukti Penyelesaian (Opsional, PDF / Gambar)"
                  accept=".pdf,image/jpeg,image/png,image/webp"
                  moduleName="tugas"
                  uploadedFileName={evidenceFileName}
                  onUploaded={(res) => {
                    setEvidenceFileId(res.fileId);
                    setEvidenceFileName(res.fileName);
                  }}
                />
                <div className="flex flex-wrap gap-2">
                  {(TASK_ALLOWED_FROM[activeTask.status] || [])
                    .filter((opt) => !opt.reviewerOnly || canReviewTask)
                    .map((opt) => (
                      <button
                        key={opt.to}
                        type="button"
                        disabled={transitioning}
                        onClick={() => void handleTransition(activeTask.id, opt.to)}
                        className={`px-3.5 py-2 rounded-xl font-semibold text-white disabled:opacity-60 ${
                          opt.tone === 'emerald'
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : opt.tone === 'amber'
                            ? 'bg-amber-600 hover:bg-amber-700'
                            : opt.tone === 'slate'
                            ? 'bg-slate-700 hover:bg-slate-800'
                            : 'bg-[#0284C7] hover:bg-[#0369A1]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>

          {activeTask.attachmentFileId && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Paperclip className="w-4 h-4 text-[#0284C7] shrink-0" />
                <span className="font-semibold truncate">{activeTask.attachmentFileName || 'Lampiran Tugas'}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={apiUrl(`/api/files/${activeTask.attachmentFileId}/preview`)}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                >
                  Pratinjau
                </a>
                <a
                  href={apiUrl(`/api/files/${activeTask.attachmentFileId}?download=1`)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh
                </a>
              </div>
            </div>
          )}

          {activeTask.checklist.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <p className="font-bold flex items-center gap-1.5 text-sm">
                <CheckSquare className="w-4 h-4 text-[#0284C7]" /> Checklist Subtugas ({getTaskProgress(activeTask)}%)
              </p>
              <div className="space-y-2">
                {activeTask.checklist.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 cursor-pointer text-sm">
                    <input type="checkbox" checked={c.done} onChange={() => toggleChecklist(activeTask, c.id)} />
                    <span className={c.done ? 'line-through text-slate-400' : ''}>{c.text}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Riwayat Perubahan Status */}
          <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <p className="font-bold text-sm flex items-center gap-1.5">
              <History className="w-4 h-4 text-[#0284C7]" /> Riwayat Tahapan Tugas ({taskHistory.length})
            </p>
            {taskHistory.length === 0 ? (
              <p className="text-slate-500">Belum ada riwayat transisi tercatat.</p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                {taskHistory.map((h) => (
                  <div key={h.id} className="py-2 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {h.fromStatus ? `${h.fromStatus.replace(/_/g, ' ')} → ` : ''}
                        <span className="text-[#0284C7]">{h.toStatus.replace(/_/g, ' ')}</span> · Oleh {h.actorName}
                      </p>
                      {h.note && <p className="text-slate-600 dark:text-slate-300 mt-0.5">{h.note}</p>}
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {formatTanggalIndonesia(h.createdAt, true)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <p className="font-bold text-sm">Komentar Koordinasi ({comments.length})</p>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {comments.length === 0 ? (
                <p className="text-slate-500">Belum ada komentar koordinasi pada tugas ini.</p>
              ) : (
                comments.map((cm) => (
                  <div key={String(cm.id)} className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3">
                    <p className="font-semibold">
                      {String(cm.author_name)}{' '}
                      <span className="text-slate-400 font-normal">· {formatTanggalIndonesia(String(cm.created_at), true)}</span>
                    </p>
                    <p className="mt-1 text-slate-600 dark:text-slate-300">{String(cm.body)}</p>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={submitComment} className="flex gap-2">
              <input
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Tulis komentar koordinasi..."
                className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                Kirim Komentar
              </button>
            </form>
          </div>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            {scope === 'mine' ? 'Tugas Saya' : 'Pusat Pengelolaan Tugas'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {scope === 'mine'
              ? 'Daftar tugas pribadi, subtugas, bukti penyelesaian, dan tenggat waktu yang menjadi tanggung jawab Anda.'
              : 'Pantau tugas operasional 8-tahap, prioritas, dependensi prasyarat, bukti penyelesaian, dan tenggat waktu.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canRemindDeadlines && (
            <button
              type="button"
              disabled={sendingReminders}
              onClick={() => void handleSendReminders()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7] disabled:opacity-60"
            >
              <BellRing className="w-4 h-4 text-amber-500" />
              {sendingReminders ? 'Mengirim...' : 'Kirim Pengingat Tenggat'}
            </button>
          )}
          {can('tugas', 'assign') && (
            <button
              type="button"
              onClick={() => setBulkOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
            >
              <Users className="w-4 h-4 text-[#0284C7]" /> {bulkOpen ? 'Tutup Form Provinsi' : 'Tugaskan per Provinsi'}
            </button>
          )}
          {can('tugas', 'create') && (
            <button
              type="button"
              onClick={() => navigate('/tugas/baru')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" /> Buat Tugas
            </button>
          )}
        </div>
      </div>

      {bulkOpen && (
        <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Penugasan Massal per Provinsi</h2>
            <button type="button" onClick={() => setBulkOpen(false)} className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white">
              Tutup
            </button>
          </div>
          <form onSubmit={handleBulkAssign} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end">
            <div>
              <label className="block font-semibold mb-1">Provinsi Target</label>
              <select
                value={bulkForm.provinceCode}
                onChange={(e) => setBulkForm({ ...bulkForm, provinceCode: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                {INDONESIA_PROVINCES.map((p) => (
                  <option key={p.code} value={p.code}>{p.name}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1">Judul Tugas *</label>
              <input
                required
                value={bulkForm.title}
                onChange={(e) => setBulkForm({ ...bulkForm, title: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Tenggat</label>
              <input
                type="date"
                required
                value={bulkForm.deadline}
                onChange={(e) => setBulkForm({ ...bulkForm, deadline: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="sm:col-span-4 flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setBulkOpen(false)} className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                Bagikan ke Semua Akun Aktif Provinsi
              </button>
            </div>
          </form>
        </GlassCard>
      )}

      {taskConflictError && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3"
        >
          <span className="font-medium">{taskConflictError}</span>
          <button
            type="button"
            onClick={() => {
              setTaskConflictError(null);
              load();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang Data Terbaru
          </button>
        </div>
      )}

      {/* Compact Summary Strip */}
      <div className="grid grid-cols-3 gap-3 text-xs">
        <GlassCard className="p-4">
          <p className="text-slate-500">Total Tugas Aktif</p>
          <p className="font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">{scopedTasks.length}</p>
        </GlassCard>
        <GlassCard className="p-4">
          <p className="text-slate-500">Mendesak / Perhatian</p>
          <p className="font-display text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">{urgentCount}</p>
        </GlassCard>
        <GlassCard className="p-4">
          <p className="text-slate-500">Tugas Selesai</p>
          <p className="font-display text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">{doneCount}</p>
        </GlassCard>
      </div>

      {/* View Switcher & Status Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
          {(['list', 'kanban', 'calendar'] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                view === v ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {v === 'list' ? 'Daftar' : v === 'kanban' ? 'Papan Kanban' : 'Kalender Tenggat'}
            </button>
          ))}
        </div>

        {view === 'list' && (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter status tugas"
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium"
          >
            <option value="">Semua Status</option>
            {kanbanColumns.map((c) => (
              <option key={c.status} value={c.status}>{c.label}</option>
            ))}
          </select>
        )}
      </div>

      {view === 'list' && (
        <GlassCard className="p-5">
          {visibleTasks.length === 0 ? (
            <EmptyState title="Tidak ada tugas" description="Belum ada tugas yang tercatat untuk filter ini." />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2.5 pr-4">Nomor</th>
                      <th className="py-2.5 pr-4">Judul Tugas & Prioritas</th>
                      <th className="py-2.5 pr-4">Penanggung Jawab</th>
                      <th className="py-2.5 pr-4">Progres</th>
                      <th className="py-2.5 pr-4">Tenggat</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">Diskusi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                    {visibleTasks.map((t) => {
                      const pct = getTaskProgress(t);
                      const depTask = t.dependsOnTaskId ? taskById.get(t.dependsOnTaskId) : undefined;
                      const isBlocked = Boolean(depTask && depTask.status !== 'selesai');
                      const progName = t.programId ? programNameById.get(t.programId) : null;
                      return (
                        <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 pr-4 font-mono tabular-nums text-[#0284C7] font-semibold">
                            {t.referenceNumber}
                          </td>
                          <td className="py-3 pr-4">
                            <p className="font-semibold text-slate-900 dark:text-white">{t.title}</p>
                            <p className="text-[11px] text-slate-500">
                              Prioritas: <span className={PRIORITY_STYLES[t.priority] || ''}>{t.priority}</span>
                              {t.checklist.length > 0 && ` · ${t.checklist.filter((c) => c.done).length}/${t.checklist.length} subtugas`}
                            </p>
                            <div className="flex flex-wrap gap-1.5 mt-1">
                              {progName && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] text-[10px] font-semibold">
                                  <Link2 className="w-3 h-3" /> {progName}
                                </span>
                              )}
                              {depTask && (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ${
                                    isBlocked
                                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                                      : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                  }`}
                                >
                                  <Lock className="w-3 h-3" /> Prasyarat {depTask.referenceNumber} ({isBlocked ? 'Terkunci' : 'Terpenuhi'})
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 pr-4">
                            <p>{t.assigneeName}</p>
                            <p className="text-[11px] text-slate-500">{t.provinceName || 'Nasional'}</p>
                          </td>
                          <td className="py-3 pr-4 w-32">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                                <div className="h-full bg-[#0284C7]" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="font-mono tabular-nums text-[11px] text-slate-500">{pct}%</span>
                            </div>
                          </td>
                          <td className="py-3 pr-4 font-mono tabular-nums">{formatTanggalIndonesia(t.deadline)}</td>
                          <td className="py-3 pr-4">
                            <select
                              value={t.status}
                              onChange={(e) => handleStatus(t.id, e.target.value as TaskStatus)}
                              aria-label={`Status tugas ${t.title}`}
                              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                            >
                              {kanbanColumns.map((c) => (
                                <option key={c.status} value={c.status}>{c.label}</option>
                              ))}
                            </select>
                          </td>
                          <td className="py-3 text-right">
                            <button
                              type="button"
                              onClick={() => openTaskDetail(t)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-[#0284C7] hover:text-white font-semibold"
                            >
                              <MessageSquare className="w-3.5 h-3.5" /> {t.commentCount}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
                {visibleTasks.map((t) => {
                  const pct = getTaskProgress(t);
                  const depTask = t.dependsOnTaskId ? taskById.get(t.dependsOnTaskId) : undefined;
                  const isBlocked = Boolean(depTask && depTask.status !== 'selesai');
                  const progName = t.programId ? programNameById.get(t.programId) : null;
                  return (
                    <div key={t.id} className="py-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono text-[11px] text-[#0284C7]">{t.referenceNumber} · {formatTanggalIndonesia(t.deadline)}</p>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">{t.title}</p>
                          <p className="text-[11px] text-slate-500">
                            {t.assigneeName} ({t.provinceName || 'Nasional'}) · Prioritas <span className={PRIORITY_STYLES[t.priority]}>{t.priority}</span>
                          </p>
                          {(progName || depTask) && (
                            <div className="flex flex-wrap gap-1.5 mt-1">
                              {progName && (
                                <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] text-[10px] font-semibold">
                                  {progName}
                                </span>
                              )}
                              {depTask && (
                                <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${isBlocked ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300' : 'bg-emerald-50 text-emerald-700'}`}>
                                  Prasyarat {depTask.referenceNumber} ({isBlocked ? 'Terkunci' : 'Selesai'})
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        <StatusIndicator status={t.status} />
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                          <div className="h-full bg-[#0284C7]" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-slate-500">{pct}%</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={t.status}
                          onChange={(e) => handleStatus(t.id, e.target.value as TaskStatus)}
                          className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                        >
                          {kanbanColumns.map((c) => (
                            <option key={c.status} value={c.status}>{c.label}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => openTaskDetail(t)}
                          className="min-h-[40px] inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold"
                        >
                          <MessageSquare className="w-3.5 h-3.5" /> Detail ({t.commentCount})
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </GlassCard>
      )}

      {view === 'kanban' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {kanbanColumns.map((col) => {
            const items = visibleTasks.filter((t) => t.status === col.status);
            return (
              <GlassCard key={col.status} className="p-3.5 space-y-3">
                <div className="flex items-center justify-between text-xs font-bold pb-2 border-b border-slate-200 dark:border-slate-800">
                  <span>{col.label}</span>
                  <span className="font-mono text-slate-500 tabular-nums">{items.length}</span>
                </div>
                <div className="space-y-2.5">
                  {items.map((t) => {
                    const pct = getTaskProgress(t);
                    const depTask = t.dependsOnTaskId ? taskById.get(t.dependsOnTaskId) : undefined;
                    return (
                      <div key={t.id} className="rounded-xl bg-white/85 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-mono text-[10px] text-[#0284C7]">{t.referenceNumber}</p>
                          <span className={`text-[10px] capitalize ${PRIORITY_STYLES[t.priority]}`}>{t.priority}</span>
                        </div>
                        <p className="font-semibold text-slate-900 dark:text-white">{t.title}</p>
                        <p className="text-[11px] text-slate-500">{t.assigneeName}</p>
                        {depTask && (
                          <p className="text-[10px] text-amber-700 dark:text-amber-300 font-semibold">
                            Prasyarat: {depTask.referenceNumber} ({depTask.status === 'selesai' ? 'Selesai' : 'Menunggu'})
                          </p>
                        )}
                        <div className="w-full h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div className="h-full bg-[#0284C7]" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-[10px] font-mono text-slate-400 tabular-nums">{formatTanggalIndonesia(t.deadline)}</span>
                          <button type="button" onClick={() => openTaskDetail(t)} className="text-[11px] text-[#0284C7] font-semibold hover:underline">
                            Detail
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}

      {view === 'calendar' && (
        <GlassCard className="p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Jadwal Tenggat Tugas (Urut Kronologis)</h2>
          <div className="divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
            {visibleTasks.map((t) => (
              <div key={t.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => openTaskDetail(t)}
                  className="text-left hover:text-[#0284C7] transition-colors"
                >
                  <span className="font-mono font-semibold text-[#0284C7] mr-2 tabular-nums">
                    {formatTanggalIndonesia(t.deadline)}
                  </span>
                  <span className="font-semibold text-slate-900 dark:text-white">{t.title}</span>
                  <span className="text-slate-500 ml-2">({t.assigneeName} · {t.provinceName || 'Nasional'})</span>
                </button>
                <div className="flex items-center gap-3">
                  <span className={`text-[11px] capitalize ${PRIORITY_STYLES[t.priority]}`}>{t.priority}</span>
                  <StatusIndicator status={t.status} />
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

    </div>
  );
}

const DOC_PAGE_SIZE = 10;

export function DocumentsPage({
  mode = 'list',
  id,
  initialId,
}: {
  mode?: 'list' | 'create' | 'detail';
  id?: string;
  initialId?: string;
}) {
  const { can, notify, navigate } = useAuth();
  const resolvedDocId = id || initialId;
  const [tab, setTab] = useState<'semua' | 'sop' | 'materi' | 'arsip' | 'generator'>('semua');
  const [detailSubTab, setDetailSubTab] = useState<'preview' | 'edit' | 'verify' | 'history'>('preview');
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [personnel, setPersonnel] = useState<PersonnelRecord[]>([]);
  const [programs, setPrograms] = useState<FlagshipProgramRecord[]>([]);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [previewDoc, setPreviewDoc] = useState<DocumentRecord | null>(null);
  const [printConfig, setPrintConfig] = useState<PrintDocumentConfig | null>(null);
  const [docFormDirty, setDocFormDirty] = useState(false);
  const {
    confirmLeaveOpen: docLeaveOpen,
    guardAction: guardDocLeave,
    confirmLeave: confirmDocLeave,
    cancelLeave: cancelDocLeave,
  } = useUnsavedChangesGuard(mode === 'create' && docFormDirty);

  const [editDoc, setEditDoc] = useState<DocumentRecord | null>(null);
  const [editForm, setEditForm] = useState({
    title: '',
    category: 'SK',
    version: '1.0',
    accessLevel: 'internal_semua',
    classification: 'internal' as 'publik' | 'internal' | 'terbatas' | 'rahasia',
    documentOrigin: 'internal' as 'internal' | 'eksternal',
    slug: '',
    sopVersion: '',
    effectiveDate: '',
    unitBidang: '',
    isPublicPortal: false,
    notes: '',
    sourceType: 'file' as 'file' | 'gdrive_link',
    externalUrl: '',
    fileId: null as string | null,
    fileName: null as string | null,
    fileSizeBytes: 0,
    changeNote: '',
  });
  const [verifyDoc, setVerifyDoc] = useState<DocumentRecord | null>(null);
  const [verifyForm, setVerifyForm] = useState({
    verificationStatus: 'terverifikasi' as 'terverifikasi' | 'perlu_revisi' | 'ditolak',
    note: '',
  });
  const [docHistory, setDocHistory] = useState<
    { id: string; action: string; actor_name: string; note: string | null; created_at: string }[]
  >([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [deleteConfirmDoc, setDeleteConfirmDoc] = useState<DocumentRecord | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);

  const openDocumentA4Print = (d: DocumentRecord) => {
    const template =
      d.category === 'Sertifikat'
        ? 'sertifikat'
        : d.category === 'SK' || d.category === 'Surat Tugas'
        ? 'sk_tugas'
        : 'surat_resmi';
    setPrintConfig({
      template,
      documentNumber: d.documentNumber,
      title: d.title,
      subtitle: `${d.category} · Versi ${d.version}`,
      issuedDate: d.issuedDate,
      defaultOrientation: template === 'sertifikat' ? 'landscape' : 'portrait',
      metadata: [
        { label: 'Kategori Dokumen', value: d.category },
        { label: 'Pemilik / Penerima', value: d.ownerName },
        { label: 'Penerbit', value: d.issuerName },
        { label: 'Versi & Status', value: `v${d.version} · ${d.status}` },
      ],
      sections: [
        {
          heading: 'Keterangan & Ketentuan Dokumen',
          body: d.notes || `Dokumen resmi kategori ${d.category} diterbitkan oleh ${d.issuerName} untuk keperluan administrasi SATU DPBI.`,
        },
      ],
      signatoryName: d.issuerName,
      signatoryRole: 'Penerbit Dokumen Resmi DPBI',
    });
  };

  const defaultDocForm = {
    title: '',
    category: 'SK',
    version: '1.0',
    accessLevel: 'internal_semua',
    classification: 'internal' as 'publik' | 'internal' | 'terbatas' | 'rahasia',
    documentOrigin: 'internal' as 'internal' | 'eksternal',
    slug: '',
    sopVersion: '',
    effectiveDate: '',
    unitBidang: '',
    isPublicPortal: false,
    programId: '',
    parentDocumentId: '',
    notes: '',
    sourceType: 'file' as 'file' | 'gdrive_link',
    externalUrl: '',
    fileId: null as string | null,
    fileName: null as string | null,
    fileSizeBytes: 0,
  };

  const [docForm, setDocForm] = useState(defaultDocForm);
  const updateDocForm = (patch: Partial<typeof defaultDocForm>) => {
    setDocFormDirty(true);
    setDocForm((prev) => ({ ...prev, ...patch }));
  };

  const hasPublicClassificationWarning = (
    classification: string,
    title: string,
    category: string,
    fileName: string | null
  ): string | null => {
    if (classification !== 'publik') return null;
    const ext = fileName?.split('.').pop()?.toLowerCase() || '';
    if (['apk', 'zip', 'mp4', 'webm', 'mp3'].includes(ext)) {
      return `Format .${ext.toUpperCase()} tidak boleh dipublikasikan sebagai dokumen Publik terbuka. Pilih klasifikasi Internal atau Terbatas.`;
    }
    if (/anggaran|rab|keuangan|dana/i.test(`${title} ${category}`)) {
      return 'Dokumen yang menyebut anggaran, RAB, keuangan, atau dana tidak boleh diklasifikasikan sebagai Publik.';
    }
    return null;
  };

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [tplTitle, setTplTitle] = useState('Sertifikat Penetapan & Pengabdian Duta Pelajar Berbudaya Indonesia');
  const [tplBody, setTplBody] = useState(
    'Diberikan kepada:\nNama: {{nama}}\nJabatan: {{jabatan}}\nProvinsi Penugasan: {{provinsi}}\nAngkatan: {{angkatan}}\n\nBerdasarkan Nomor Dokumen {{nomor_surat}} tertanggal {{tanggal}}, yang bersangkutan tercatat aktif menjalankan amanah Duta Pelajar Berbudaya Indonesia.'
  );
  const [generating, setGenerating] = useState(false);

  const openEditDocModal = (d: DocumentRecord) => {
    setEditDoc(d);
    setEditForm({
      title: d.title,
      category: d.category,
      version: d.version,
      accessLevel: d.accessLevel,
      classification: d.classification || 'internal',
      documentOrigin: d.documentOrigin || 'internal',
      slug: d.slug || '',
      sopVersion: d.sopVersion || '',
      effectiveDate: d.effectiveDate || '',
      unitBidang: d.unitBidang || '',
      isPublicPortal: Boolean(d.isPublicPortal),
      notes: d.notes || '',
      sourceType: (d.sourceType as 'file' | 'gdrive_link') || 'file',
      externalUrl: d.externalUrl || '',
      fileId: d.fileId || null,
      fileName: d.fileName || null,
      fileSizeBytes: d.fileSizeBytes || 0,
      changeNote: '',
    });
  };

  const openDocHistory = async (d: DocumentRecord) => {
    setPreviewDoc(d);
    setDetailSubTab('history');
    setHistoryLoading(true);
    try {
      const res = await apiGet<{ history: any[] }>(`/api/documents/${d.id}/history`);
      setDocHistory(res.history || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat riwayat dokumen.', 'error');
    } finally {
      setHistoryLoading(false);
    }
  };

  const openDocDetailRoute = (d: DocumentRecord, subTab: 'preview' | 'edit' | 'verify' | 'history' = 'preview') => {
    setPreviewDoc(d);
    setDetailSubTab(subTab);
    if (subTab === 'edit') openEditDocModal(d);
    if (subTab === 'verify') {
      setVerifyDoc(d);
      setVerifyForm({
        verificationStatus: (d.verificationStatus as 'terverifikasi' | 'perlu_revisi' | 'ditolak') || 'terverifikasi',
        note: '',
      });
    }
    if (subTab === 'history') {
      void openDocHistory(d);
    }
    navigate(`/dokumen/${encodeURIComponent(d.id)}`);
  };

  const load = async () => {
    setLoading(true);
    try {
      const [dRes, pRes, progRes] = await Promise.all([
        apiGet<{ documents: DocumentRecord[] }>('/api/documents'),
        can('personalia', 'view') ? apiGet<{ personnel: PersonnelRecord[] }>('/api/personnel') : Promise.resolve({ personnel: [] }),
        apiGet<{ programs: FlagshipProgramRecord[] }>('/api/programs').catch(() => ({ programs: [] })),
      ]);
      setDocs(dRes.documents);
      setPersonnel(pRes.personnel);
      setPrograms(progRes.programs || []);
      if (resolvedDocId) {
        const match = dRes.documents.find((d) => d.id === resolvedDocId || d.documentNumber === resolvedDocId);
        if (match) {
          setPreviewDoc(match);
          openEditDocModal(match);
          setVerifyDoc(match);
          setVerifyForm({
            verificationStatus: (match.verificationStatus as 'terverifikasi' | 'perlu_revisi' | 'ditolak') || 'terverifikasi',
            note: '',
          });
        } else {
          setPreviewDoc(null);
        }
      } else {
        setPreviewDoc(null);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat pusat dokumen.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [resolvedDocId]);

  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiPost<{ documentNumber: string }>('/api/documents', {
        ...docForm,
        externalUrl: docForm.sourceType === 'gdrive_link' ? docForm.externalUrl.trim() : null,
        programId: docForm.programId || null,
        parentDocumentId: docForm.parentDocumentId || null,
      });
      notify(`Dokumen ${res.documentNumber} berhasil diterbitkan.`, 'success');
      setDocFormDirty(false);
      setDocForm(defaultDocForm);
      navigate('/dokumen');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menerbitkan dokumen.', 'error');
    }
  };

  const handleSaveEditDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDoc) return;
    try {
      await apiPatch(`/api/documents/${editDoc.id}`, {
        ...editForm,
        externalUrl: editForm.sourceType === 'gdrive_link' ? editForm.externalUrl.trim() : null,
      });
      notify(`Dokumen ${editDoc.documentNumber} berhasil diperbarui.`, 'success');
      setDetailSubTab('preview');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui dokumen.', 'error');
    }
  };

  const handleVerifyDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyDoc) return;
    try {
      await apiPost(`/api/documents/${verifyDoc.id}/verify`, verifyForm);
      notify(`Status verifikasi ${verifyDoc.documentNumber} diperbarui menjadi ${verifyForm.verificationStatus}.`, 'success');
      setDetailSubTab('preview');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memverifikasi dokumen.', 'error');
    }
  };

  const handleSoftDeleteDoc = async () => {
    if (!deleteConfirmDoc) return;
    try {
      await apiDelete(`/api/documents/${deleteConfirmDoc.id}`);
      notify(`Dokumen ${deleteConfirmDoc.documentNumber} dipindahkan ke arsip.`, 'info');
      setDeleteConfirmDoc(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengarsipkan dokumen.', 'error');
    }
  };

  const handleBulkGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      notify('Pilih minimal satu personel.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const res = await fetch(apiUrl('/api/documents/bulk-generate'), {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SATU-DPBI',
        },
        body: JSON.stringify({
          personnelIds: selectedIds,
          templateTitle: tplTitle,
          templateBody: tplBody,
          category: 'Sertifikat',
        }),
      });
      if (!res.ok) throw new Error('Gagal menghasilkan ZIP dokumen.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'SATU_DPBI_Dokumen_Massal.zip';
      a.click();
      notify(`Berhasil menghasilkan ${selectedIds.length} PDF resmi dalam arsip ZIP.`, 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal generate massal.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  const docById = new Map(docs.map((d) => [d.id, d]));
  const docProgramById = new Map(programs.map((pr) => [pr.id, pr.name]));

  if (mode === 'create') {
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Pustaka Dokumen', onClick: () => guardDocLeave(() => navigate('/dokumen')) },
            { label: 'Terbitkan Dokumen Resmi' },
          ]}
          title="Terbitkan Dokumen Resmi & Pustaka SOP"
          description="Unggah berkas resmi atau tautan Google Drive terverifikasi beserta hak akses dan klasifikasi keamanan."
          onBack={() => guardDocLeave(() => navigate('/dokumen'))}
          hasUnsavedChanges={docFormDirty}
        />
        <InlineLeaveGuardBanner
          open={docLeaveOpen}
          onContinueEditing={cancelDocLeave}
          onDiscard={() => {
            setDocFormDirty(false);
            confirmDocLeave();
          }}
        />
        <GlassCard className="p-5 sm:p-6">
          <form onSubmit={handleUploadDoc} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">Judul Dokumen *</label>
              <input
                required
                value={docForm.title}
                onChange={(e) => updateDocForm({ title: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Kategori</label>
                <select
                  value={docForm.category}
                  onChange={(e) => updateDocForm({ category: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  {[
                    'SK', 'Surat Tugas', 'Surat Masuk', 'Surat Keluar', 'Rekomendasi', 'Sertifikat',
                    'Proposal', 'LKL', 'Laporan', 'SOP', 'Pedoman', 'Pedoman Program', 'Juknis',
                    'AD/ART', 'Identitas Visual', 'Logo', 'Template Resmi', 'Materi Pembekalan', 'Formulir', 'Arsip',
                  ].map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Versi</label>
                <input
                  value={docForm.version}
                  onChange={(e) => updateDocForm({ version: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Hak Akses</label>
                <select
                  value={docForm.accessLevel}
                  onChange={(e) => updateDocForm({ accessLevel: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="internal_semua">Semua Anggota Aktif</option>
                  <option value="koordinator_ke_atas">Koordinator ke Atas</option>
                  <option value="nasional_saja">Pengurus Nasional</option>
                  <option value="pribadi">Pribadi</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Klasifikasi Keamanan Dokumen</label>
                <select
                  value={docForm.classification}
                  onChange={(e) =>
                    updateDocForm({ classification: e.target.value as 'publik' | 'internal' | 'terbatas' | 'rahasia' })
                  }
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="publik" disabled={!can('dokumen', 'publish')}>
                    Publik (Dapat Diakses Terbuka{!can('dokumen', 'publish') ? ' · Perlu Izin Publikasi' : ''})
                  </option>
                  <option value="internal">Internal (Pengguna Terdaftar)</option>
                  <option value="terbatas">Terbatas (Koordinator &amp; Pimpinan)</option>
                  <option value="rahasia">Rahasia (Super Admin &amp; Pengurus Inti)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Asal Dokumen</label>
                <select
                  value={docForm.documentOrigin}
                  onChange={(e) =>
                    updateDocForm({ documentOrigin: e.target.value as 'internal' | 'eksternal' })
                  }
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="internal">Terbitan Internal DPBI</option>
                  <option value="eksternal">Arsip / Surat Eksternal</option>
                </select>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-white">
                  Metadata Pustaka SOP &amp; Publikasi Portal Publik
                </span>
                {can('dokumen', 'publish') && (
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={docForm.isPublicPortal || docForm.classification === 'publik'}
                      onChange={(e) =>
                        updateDocForm({
                          isPublicPortal: e.target.checked,
                          classification: e.target.checked ? 'publik' : docForm.classification === 'publik' ? 'internal' : docForm.classification,
                        })
                      }
                    />
                    <span>Tampilkan di Portal Pustaka Dokumen / SOP Publik</span>
                  </label>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Slug URL (Opsional)</label>
                  <input
                    value={docForm.slug}
                    onChange={(e) => updateDocForm({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })}
                    placeholder="sop-tata-kelola-surat"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Versi SOP / Dokumen</label>
                  <input
                    value={docForm.sopVersion}
                    onChange={(e) => updateDocForm({ sopVersion: e.target.value })}
                    placeholder={docForm.version || '1.0'}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Tanggal Berlaku Efektif</label>
                  <input
                    type="date"
                    value={docForm.effectiveDate}
                    onChange={(e) => updateDocForm({ effectiveDate: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Unit / Bidang Penerbit</label>
                  <input
                    value={docForm.unitBidang}
                    onChange={(e) => updateDocForm({ unitBidang: e.target.value })}
                    placeholder="Sekretariat Nasional"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>
            </div>
            {(() => {
              const warn = hasPublicClassificationWarning(
                docForm.classification,
                docForm.title,
                docForm.category,
                docForm.fileName
              );
              return warn ? (
                <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-3 text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{warn}</span>
                </div>
              ) : null;
            })()}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Program Unggulan Terkait (Opsional)</label>
                <select
                  value={docForm.programId}
                  onChange={(e) => updateDocForm({ programId: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">Umum / Non-Program</option>
                  {programs.map((pr) => (
                    <option key={pr.id} value={pr.id}>{pr.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Menggantikan Dokumen Sebelumnya (Opsional)</label>
                <select
                  value={docForm.parentDocumentId}
                  onChange={(e) => updateDocForm({ parentDocumentId: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">Dokumen Baru (Tidak Menggantikan)</option>
                  {docs
                    .filter((d) => d.status === 'berlaku')
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.documentNumber} — {d.title} (v{d.version})
                      </option>
                    ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Catatan / Keterangan Versi</label>
              <input
                value={docForm.notes}
                onChange={(e) => updateDocForm({ notes: e.target.value })}
                placeholder="Ringkasan perubahan atau ruang lingkup keberlakuan dokumen..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="space-y-2">
              <span className="block font-semibold">Sumber Berkas Dokumen</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => updateDocForm({ sourceType: 'file' })}
                  className={`py-2 px-3 rounded-xl border font-semibold ${
                    docForm.sourceType === 'file'
                      ? 'border-[#0284C7] bg-sky-50/80 dark:bg-sky-950/50 text-[#0284C7]'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Unggah Berkas Multi-Format
                </button>
                <button
                  type="button"
                  onClick={() => updateDocForm({ sourceType: 'gdrive_link' })}
                  className={`py-2 px-3 rounded-xl border font-semibold ${
                    docForm.sourceType === 'gdrive_link'
                      ? 'border-[#0284C7] bg-sky-50/80 dark:bg-sky-950/50 text-[#0284C7]'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Tautan Google Drive
                </button>
              </div>
            </div>
            {docForm.sourceType === 'file' ? (
              <FileDropzone
                label="Unggah Berkas (PDF, Office, Gambar, Video/Audio, ZIP, APK, CSV)"
                accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.mp4,.mp3,.zip,.apk,.csv"
                moduleName="dokumen"
                uploadedFileName={docForm.fileName}
                onUploaded={(res) =>
                  updateDocForm({ fileId: res.fileId, fileName: res.fileName, fileSizeBytes: res.sizeBytes })
                }
              />
            ) : (
              <div>
                <label className="block font-semibold mb-1">URL Google Drive Resmi *</label>
                <input
                  type="url"
                  required
                  value={docForm.externalUrl}
                  onChange={(e) => updateDocForm({ externalUrl: e.target.value })}
                  placeholder="https://drive.google.com/file/d/..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            )}
            <FormActionFooter
              hasUnsavedChanges={docFormDirty}
              onCancel={() => guardDocLeave(() => navigate('/dokumen'))}
              submitLabel="Simpan & Terbitkan Dokumen"
            />
          </form>
        </GlassCard>
      </div>
    );
  }

  if (mode === 'detail') {
    if (!previewDoc) {
      return (
        <div className="space-y-6">
          <PageShellHeader
            breadcrumbs={[{ label: 'Pustaka Dokumen', onClick: () => navigate('/dokumen') }, { label: 'Detail' }]}
            title="Dokumen Tidak Ditemukan"
            onBack={() => navigate('/dokumen')}
          />
          <EmptyState title="Dokumen tidak ditemukan" description="Pastikan nomor dokumen benar atau kembali ke daftar pustaka." />
        </div>
      );
    }

    const rep = previewDoc.replacedById ? docById.get(previewDoc.replacedById) : undefined;
    const par = previewDoc.parentDocumentId ? docById.get(previewDoc.parentDocumentId) : undefined;

    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Pustaka Dokumen', onClick: () => navigate('/dokumen') },
            { label: previewDoc.documentNumber },
          ]}
          title={previewDoc.title}
          description={`${previewDoc.documentNumber} · v${previewDoc.version} · ${previewDoc.category} · Penerbit ${previewDoc.issuerName} · ${formatTanggalIndonesia(previewDoc.issuedDate)}`}
          onBack={() => {
            setPreviewDoc(null);
            navigate('/dokumen');
          }}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <StatusIndicator status={previewDoc.status} />
              <button
                type="button"
                onClick={() => openDocumentA4Print(previewDoc)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7]"
              >
                <Printer className="w-3.5 h-3.5 text-[#0284C7]" /> Cetak Ringkasan A4
              </button>
              <button
                type="button"
                onClick={() => setShareModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7]"
              >
                <Link2 className="w-3.5 h-3.5 text-[#0284C7]" /> Tautan Berbagi
              </button>
              {previewDoc.fileId && (
                <a
                  href={apiUrl(`/api/files/${previewDoc.fileId}?download=1`)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#0284C7] text-white text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh Salinan Resmi
                </a>
              )}
            </div>
          }
        />

        <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
          {[
            { id: 'preview', label: 'Pratinjau & Berkas' },
            ...(can('dokumen', 'edit') ? [{ id: 'edit', label: 'Edit Metadata / Berkas' }] : []),
            ...(can('dokumen', 'publish') ? [{ id: 'verify', label: 'Verifikasi Dokumen' }] : []),
            { id: 'history', label: 'Riwayat Audit' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setDetailSubTab(t.id as typeof detailSubTab);
                if (t.id === 'edit') openEditDocModal(previewDoc);
                if (t.id === 'history') void openDocHistory(previewDoc);
              }}
              className={`px-3.5 py-2.5 border-b-2 -mb-px text-xs font-semibold cursor-pointer ${
                detailSubTab === t.id
                  ? 'border-[#0284C7] text-[#0284C7] dark:border-sky-400 dark:text-sky-300'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {detailSubTab === 'preview' && (
          <GlassCard className="p-5 space-y-4 text-xs">
            {rep && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 flex flex-wrap items-center justify-between gap-2 text-amber-900 dark:text-amber-200">
                <span>
                  Dokumen ini telah diarsipkan dan digantikan oleh versi terbaru ({rep.documentNumber} — {rep.title} v{rep.version}).
                </span>
                <button
                  type="button"
                  onClick={() => openDocDetailRoute(rep, 'preview')}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold"
                >
                  Buka Versi Terbaru
                </button>
              </div>
            )}
            {par && (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 p-3 flex flex-wrap items-center justify-between gap-2">
                <span>Dokumen ini merupakan pembaruan dari: <strong>{par.documentNumber} — {par.title} (v{par.version})</strong></span>
                <button
                  type="button"
                  onClick={() => openDocDetailRoute(par, 'preview')}
                  className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Lihat Versi Sebelumnya
                </button>
              </div>
            )}
            {previewDoc.sourceType === 'gdrive_link' && previewDoc.externalUrl ? (
              <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-bold text-slate-900 dark:text-white">Tautan Google Drive Terhubung</p>
                  <p className="text-slate-600 dark:text-slate-300 break-all">{previewDoc.externalUrl}</p>
                </div>
                <a
                  href={previewDoc.externalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold shrink-0"
                >
                  <ExternalLink className="w-4 h-4" /> Buka Tautan Drive
                </a>
              </div>
            ) : previewDoc.fileId ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 dark:bg-slate-950">
                <iframe
                  title={`Pratinjau ${previewDoc.title}`}
                  src={apiUrl(`/api/files/${previewDoc.fileId}/preview`)}
                  className="w-full h-[65vh]"
                />
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1 text-slate-600 dark:text-slate-300">
                <p><strong>Penerbit:</strong> {previewDoc.issuerName} · <strong>Tanggal Terbit:</strong> {formatTanggalIndonesia(previewDoc.issuedDate)}</p>
                <p><strong>Catatan:</strong> {previewDoc.notes || 'Tidak ada catatan tambahan.'}</p>
              </div>
            )}
          </GlassCard>
        )}

        {detailSubTab === 'edit' && editDoc && (
          <GlassCard className="p-5 sm:p-6">
            <form onSubmit={handleSaveEditDoc} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold mb-1">Judul Dokumen</label>
                <input
                  required
                  value={editForm.title}
                  onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Kategori</label>
                  <input
                    value={editForm.category}
                    onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Versi</label>
                  <input
                    value={editForm.version}
                    onChange={(e) => setEditForm({ ...editForm, version: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Hak Akses</label>
                  <select
                    value={editForm.accessLevel}
                    onChange={(e) => setEditForm({ ...editForm, accessLevel: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="internal_semua">Semua Aktif</option>
                    <option value="koordinator_ke_atas">Koordinator+</option>
                    <option value="nasional_saja">Nasional</option>
                    <option value="pribadi">Pribadi</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Klasifikasi Dokumen</label>
                  <select
                    value={editForm.classification}
                    onChange={(e) =>
                      setEditForm({ ...editForm, classification: e.target.value as 'publik' | 'internal' | 'terbatas' | 'rahasia' })
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="publik" disabled={!can('dokumen', 'publish')}>
                      Publik{!can('dokumen', 'publish') ? ' (Perlu Izin Publikasi)' : ''}
                    </option>
                    <option value="internal">Internal</option>
                    <option value="terbatas">Terbatas</option>
                    <option value="rahasia">Rahasia</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Asal Dokumen</label>
                  <select
                    value={editForm.documentOrigin}
                    onChange={(e) =>
                      setEditForm({ ...editForm, documentOrigin: e.target.value as 'internal' | 'eksternal' })
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="internal">Internal DPBI</option>
                    <option value="eksternal">Eksternal</option>
                  </select>
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">
                    Metadata Pustaka SOP &amp; Portal Publik
                  </span>
                  {can('dokumen', 'publish') && (
                    <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editForm.isPublicPortal || editForm.classification === 'publik'}
                        onChange={(e) =>
                          setEditForm({
                            ...editForm,
                            isPublicPortal: e.target.checked,
                            classification: e.target.checked ? 'publik' : editForm.classification === 'publik' ? 'internal' : editForm.classification,
                          })
                        }
                      />
                      <span>Publikasikan di Portal Pustaka Dokumen / SOP</span>
                    </label>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Slug URL</label>
                    <input
                      value={editForm.slug}
                      onChange={(e) => setEditForm({ ...editForm, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Versi SOP</label>
                    <input
                      value={editForm.sopVersion}
                      onChange={(e) => setEditForm({ ...editForm, sopVersion: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Tanggal Berlaku</label>
                    <input
                      type="date"
                      value={editForm.effectiveDate}
                      onChange={(e) => setEditForm({ ...editForm, effectiveDate: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Unit / Bidang</label>
                    <input
                      value={editForm.unitBidang}
                      onChange={(e) => setEditForm({ ...editForm, unitBidang: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Catatan Pembaruan (Audit Trail)</label>
                <input
                  value={editForm.changeNote}
                  onChange={(e) => setEditForm({ ...editForm, changeNote: e.target.value })}
                  placeholder="Mis. Perbaikan lampiran halaman 2"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <FileDropzone
                label="Ganti Berkas (Opsional · PDF, Office, Gambar, Video/Audio, ZIP, APK, CSV)"
                accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.mp4,.mp3,.zip,.apk,.csv"
                moduleName="dokumen"
                uploadedFileName={editForm.fileName}
                onUploaded={(res) =>
                  setEditForm({
                    ...editForm,
                    sourceType: 'file',
                    fileId: res.fileId,
                    fileName: res.fileName,
                    fileSizeBytes: res.sizeBytes,
                  })
                }
              />
              <FormActionFooter
                onCancel={() => setDetailSubTab('preview')}
                submitLabel="Simpan Perubahan Dokumen"
              />
            </form>
          </GlassCard>
        )}

        {detailSubTab === 'verify' && verifyDoc && (
          <GlassCard className="p-5 sm:p-6">
            <form onSubmit={handleVerifyDoc} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold mb-1">Status Verifikasi</label>
                <select
                  value={verifyForm.verificationStatus}
                  onChange={(e) => setVerifyForm({ ...verifyForm, verificationStatus: e.target.value as any })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="terverifikasi">Terverifikasi Resmi</option>
                  <option value="perlu_revisi">Perlu Revisi</option>
                  <option value="ditolak">Ditolak</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Catatan Verifikator</label>
                <textarea
                  rows={3}
                  value={verifyForm.note}
                  onChange={(e) => setVerifyForm({ ...verifyForm, note: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <FormActionFooter
                onCancel={() => setDetailSubTab('preview')}
                submitLabel="Simpan Keputusan Verifikasi"
              />
            </form>
          </GlassCard>
        )}

        {detailSubTab === 'history' && (
          <GlassCard className="p-5 sm:p-6 space-y-3 text-xs">
            {historyLoading ? (
              <p className="text-slate-500 py-4">Memuat riwayat audit dokumen...</p>
            ) : docHistory.length === 0 ? (
              <p className="text-slate-500 py-4">Belum ada catatan riwayat perubahan.</p>
            ) : (
              <div className="space-y-2.5">
                {docHistory.map((h) => (
                  <div key={h.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white uppercase">{h.action}</span>
                      <span className="text-slate-400 tabular-nums">{formatTanggalIndonesia(h.created_at, true)}</span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">Oleh {h.actor_name}</p>
                    {h.note && <p className="text-slate-500">{h.note}</p>}
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        )}

        <A4PrintModal
          open={Boolean(printConfig)}
          config={printConfig}
          onClose={() => setPrintConfig(null)}
        />
        <DocumentShareLinksModal
          open={shareModalOpen}
          onClose={() => setShareModalOpen(false)}
          docSource="documents"
          documentId={previewDoc.id}
          documentTitle={previewDoc.title}
        />
      </div>
    );
  }

  const categories = Array.from(new Set(docs.map((d) => d.category)));
  const q = search.trim().toLowerCase();

  const filteredDocs = docs.filter((d) => {
    if (tab === 'sop' && !['SOP', 'Pedoman', 'Pedoman Program', 'Juknis', 'AD/ART'].includes(d.category)) return false;
    if (tab === 'materi' && d.category !== 'Materi Pembekalan') return false;
    if (tab === 'arsip' && d.status !== 'diarsipkan') return false;
    if (catFilter && d.category !== catFilter) return false;
    if (classFilter && (d.classification || 'internal') !== classFilter) return false;
    if (q) {
      return (
        d.title.toLowerCase().includes(q) ||
        d.documentNumber.toLowerCase().includes(q) ||
        d.issuerName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const pagedDocs = filteredDocs.slice((page - 1) * DOC_PAGE_SIZE, page * DOC_PAGE_SIZE);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Pusat Dokumen & Pustaka SOP
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Repositori SK, SOP berlaku, materi pembekalan, kontrol versi, pratinjau dokumen, dan penerbitan massal PDF/ZIP.
          </p>
        </div>
        {can('dokumen', 'create') && (
          <button
            type="button"
            onClick={() => navigate('/dokumen/baru')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" /> Terbitkan Dokumen
          </button>
        )}
      </div>

      <GlassCard className="p-4 flex flex-wrap items-center justify-between gap-3 border border-sky-200/80 dark:border-sky-900/60 bg-sky-50/60 dark:bg-sky-950/20">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#0284C7] shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-bold text-slate-900 dark:text-white">
              Penerbitan SK, Surat Resmi, Sertifikat Massal, & TTE Terverifikasi Kini Terpusat
            </p>
            <p className="text-slate-600 dark:text-slate-300 mt-0.5">
              Gunakan Pusat Dokumen Resmi & TTE untuk penomoran atomik terpusat, persetujuan berjenjang Super Admin, dan pembubuhan QR Verifikasi Publik.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/pustaka-dokumen')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0284C7]"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#0284C7]" /> Pustaka Dokumen Publik
          </button>
          <button
            type="button"
            onClick={() => navigate('/pustaka-sop')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0284C7]"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#0284C7]" /> Pustaka SOP Publik
          </button>
          <button
            type="button"
            onClick={() => navigate('/verify')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0284C7]"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#0284C7]" /> Portal Verifikasi Publik
          </button>
          <button
            type="button"
            onClick={() => navigate('/pusat-dokumen')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
          >
            <ShieldCheck className="w-3.5 h-3.5" /> Buka Pusat Dokumen Resmi
          </button>
        </div>
      </GlassCard>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1 flex-wrap">
          {[
            ['semua', `Semua (${docs.length})`],
            ['sop', 'SOP & Pedoman'],
            ['materi', 'Materi Pembekalan'],
            ['arsip', 'Arsip Dokumen'],
          ].map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setTab(k as typeof tab);
                setPage(1);
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                tab === k ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {lbl}
            </button>
          ))}
          {can('dokumen', 'publish') && (
            <button
              type="button"
              onClick={() => setTab('generator')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                tab === 'generator' ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Generator Dokumen Massal
            </button>
          )}
        </div>

        {tab !== 'generator' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari nomor atau judul..."
                className="pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 w-52"
              />
            </div>
            <select
              value={catFilter}
              onChange={(e) => {
                setCatFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter kategori dokumen"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
            >
              <option value="">Semua Kategori</option>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              value={classFilter}
              onChange={(e) => {
                setClassFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter klasifikasi dokumen"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
            >
              <option value="">Semua Klasifikasi</option>
              <option value="publik">Publik</option>
              <option value="internal">Internal</option>
              <option value="terbatas">Terbatas</option>
              <option value="rahasia">Rahasia</option>
            </select>
          </div>
        )}
      </div>

      {tab !== 'generator' ? (
        <GlassCard className="p-5 space-y-4">
          {pagedDocs.length === 0 ? (
            <EmptyState
              variant="document"
              title="Dokumen tidak ditemukan"
              description="Sesuaikan kata kunci pencarian atau filter kategori dokumen."
            />
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2.5 pr-4">Nomor Dokumen</th>
                      <th className="py-2.5 pr-4">Judul & Catatan</th>
                      <th className="py-2.5 pr-4">Kategori & Versi</th>
                      <th className="py-2.5 pr-4">Tanggal Terbit</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">Berkas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                    {pagedDocs.map((d) => {
                      const replacement = d.replacedById ? docById.get(d.replacedById) : undefined;
                      const parentDoc = d.parentDocumentId ? docById.get(d.parentDocumentId) : undefined;
                      const progName = d.programId ? docProgramById.get(d.programId) : null;
                      return (
                        <tr key={d.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 pr-4 font-mono tabular-nums text-[#0284C7] font-semibold">{d.documentNumber}</td>
                          <td className="py-3 pr-4">
                            <p className="font-semibold text-slate-900 dark:text-white">{d.title}</p>
                            <p className="text-[11px] text-slate-500">{d.notes || `Penerbit: ${d.issuerName}`}</p>
                            <div className="flex flex-wrap gap-1.5 mt-1">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                  d.classification === 'publik'
                                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                    : d.classification === 'rahasia'
                                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                    : d.classification === 'terbatas'
                                    ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {d.classification || 'internal'}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-mono uppercase">
                                {d.documentOrigin === 'eksternal' ? 'Eksternal' : 'Internal'} · {d.fileKind || 'pdf'}
                              </span>
                              {progName && (
                                <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] text-[10px] font-semibold">
                                  Program: {progName}
                                </span>
                              )}
                              {parentDoc && (
                                <button
                                  type="button"
                                  onClick={() => openDocDetailRoute(parentDoc, 'preview')}
                                  className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-semibold hover:underline"
                                >
                                  Menggantikan {parentDoc.documentNumber}
                                </button>
                              )}
                              {(d.status === 'diarsipkan' || replacement) && (
                                <button
                                  type="button"
                                  onClick={() => replacement && openDocDetailRoute(replacement, 'preview')}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[10px] font-semibold"
                                >
                                  <AlertTriangle className="w-3 h-3" />
                                  {replacement ? `Digantikan → ${replacement.documentNumber}` : 'Versi Diarsipkan'}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-3 pr-4 font-mono">{d.category} · v{d.version}</td>
                          <td className="py-3 pr-4 tabular-nums">{formatTanggalIndonesia(d.issuedDate)}</td>
                          <td className="py-3 pr-4 space-y-1">
                            <StatusIndicator status={d.status} />
                            {d.verificationStatus && (
                              <p className="text-[11px] font-medium text-slate-500">
                                Verifikasi: {d.verificationStatus === 'terverifikasi' ? 'Terverifikasi' : d.verificationStatus === 'perlu_revisi' ? 'Perlu Revisi' : 'Ditolak'}
                              </p>
                            )}
                          </td>
                          <td className="py-3 text-right whitespace-nowrap space-x-1">
                            <button
                              type="button"
                              onClick={() => openDocumentA4Print(d)}
                              title="Cetak ringkasan A4"
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                            >
                              <Printer className="w-3.5 h-3.5 text-[#0284C7]" /> Cetak
                            </button>
                            <button
                              type="button"
                              onClick={() => openDocDetailRoute(d, 'preview')}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                            >
                              <Eye className="w-3.5 h-3.5" /> Detail
                            </button>
                            <button
                              type="button"
                              onClick={() => openDocDetailRoute(d, 'history')}
                              title="Riwayat dokumen"
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                            {can('dokumen', 'edit') && (
                              <button
                                type="button"
                                onClick={() => openDocDetailRoute(d, 'edit')}
                                title="Edit metadata atau ganti berkas"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {can('dokumen', 'publish') && (
                              <button
                                type="button"
                                onClick={() => openDocDetailRoute(d, 'verify')}
                                title="Verifikasi dokumen"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {can('dokumen', 'delete') && d.status !== 'diarsipkan' && (
                              <button
                                type="button"
                                onClick={() => setDeleteConfirmDoc(d)}
                                title="Arsipkan dokumen"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {d.sourceType === 'gdrive_link' && d.externalUrl ? (
                              <a
                                href={d.externalUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950 text-[#0284C7] font-semibold"
                              >
                                <ExternalLink className="w-3.5 h-3.5" /> Drive
                              </a>
                            ) : d.fileId ? (
                              <a
                                href={apiUrl(`/api/files/${d.fileId}?download=1`)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950 text-[#0284C7] font-semibold"
                              >
                                <Download className="w-3.5 h-3.5" /> Unduh
                              </a>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
                {pagedDocs.map((d) => {
                  const replacement = d.replacedById ? docById.get(d.replacedById) : undefined;
                  return (
                    <div key={d.id} className="py-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono text-[11px] text-[#0284C7]">{d.documentNumber} · v{d.version}</p>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">{d.title}</p>
                          <p className="text-[11px] text-slate-500">{d.category} · {formatTanggalIndonesia(d.issuedDate)}</p>
                          {replacement && (
                            <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 mt-1">
                              Digantikan versi baru: {replacement.documentNumber}
                            </p>
                          )}
                        </div>
                        <StatusIndicator status={d.status} />
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => openDocDetailRoute(d, 'preview')}
                          className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                        >
                          <FileText className="w-3.5 h-3.5 text-[#0284C7]" /> Detail / Pratinjau
                        </button>
                        {d.fileId && (
                          <a
                            href={apiUrl(`/api/files/${d.fileId}?download=1`)}
                            target="_blank"
                            rel="noreferrer"
                            className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-sky-50 dark:bg-sky-950 text-[#0284C7] font-semibold"
                          >
                            <Download className="w-3.5 h-3.5" /> Unduh
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <Pagination page={page} totalItems={filteredDocs.length} pageSize={DOC_PAGE_SIZE} onPageChange={setPage} />
            </>
          )}
        </GlassCard>
      ) : (
        <GlassCard className="p-5 space-y-4">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-[#0284C7]" />
            <h2 className="text-sm font-bold">Penerbitan Sertifikat / Surat Tugas Massal (PDF & ZIP)</h2>
          </div>
          <form onSubmit={handleBulkGenerate} className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
            <div className="lg:col-span-5 space-y-2">
              <p className="font-semibold">1. Pilih Personel Penerima ({selectedIds.length} dipilih)</p>
              <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                {personnel.map((p) => (
                  <label key={p.id} className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(p.id)}
                      onChange={(e) =>
                        setSelectedIds((prev) =>
                          e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id)
                        )
                      }
                    />
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{p.fullName}</p>
                      <p className="text-[11px] text-slate-500">{p.provinceName} · {p.positionTitle}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 space-y-3">
              <div>
                <label className="block font-semibold mb-1">2. Judul Template Dokumen</label>
                <input
                  required
                  value={tplTitle}
                  onChange={(e) => setTplTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">
                  3. Isi Template (Placeholder: {'{{nama}}'}, {'{{provinsi}}'}, {'{{angkatan}}'}, {'{{jabatan}}'}, {'{{nomor_surat}}'}, {'{{tanggal}}'})
                </label>
                <textarea
                  rows={6}
                  required
                  value={tplBody}
                  onChange={(e) => setTplBody(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={generating || selectedIds.length === 0}
                className="px-4 py-2.5 rounded-xl bg-[#0284C7] text-white font-semibold disabled:opacity-50"
              >
                {generating ? 'Membuat PDF & Mengemas ZIP...' : `Generate ${selectedIds.length} PDF & Unduh ZIP`}
              </button>
            </div>
          </form>
        </GlassCard>
      )}

      <ConfirmDialog
        open={Boolean(deleteConfirmDoc)}
        title="Arsipkan Dokumen Ini?"
        message={`Dokumen "${deleteConfirmDoc?.title}" (${deleteConfirmDoc?.documentNumber}) akan dipindahkan ke arsip tanpa menghapus jejak audit.`}
        danger
        confirmLabel="Ya, Arsipkan"
        onCancel={() => setDeleteConfirmDoc(null)}
        onConfirm={handleSoftDeleteDoc}
      />

      <A4PrintModal
        open={Boolean(printConfig)}
        config={printConfig}
        onClose={() => setPrintConfig(null)}
      />
    </div>
  );
}
