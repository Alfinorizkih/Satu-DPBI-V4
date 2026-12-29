import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../../lib/api';
import type {
  DocumentDependencyCheckResult,
  OfficialDocumentRecord,
} from '../../lib/types';
import { Button, Input, Modal, Textarea } from '../ui';

export interface DocLifecycleModalTarget {
  id: string;
  verificationId: string;
  documentNumber: string | null;
  title: string;
  status: string;
}

export function RevokeDocumentModal({
  open,
  target,
  onClose,
  onSuccess,
  notify,
}: {
  open: boolean;
  target: DocLifecycleModalTarget | null;
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [publicReason, setPublicReason] = useState('');
  const [internalReason, setInternalReason] = useState('');
  const [confirmStep, setConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setPublicReason('');
      setInternalReason('');
      setConfirmStep(false);
      setSubmitting(false);
    }
  }, [open, target?.id]);

  if (!target) return null;

  const handleRevoke = async () => {
    if (publicReason.trim().length < 5) {
      notify('Alasan pencabutan wajib diisi minimal 5 karakter.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await apiPost(`/api/doc-center/documents/${encodeURIComponent(target.id)}/revoke`, {
        publicReason: publicReason.trim(),
        internalReason: internalReason.trim() || publicReason.trim(),
      });
      notify(
        `Dokumen ${target.documentNumber || target.verificationId} resmi dicabut dan ditandai tidak berlaku.`,
        'info'
      );
      onClose();
      await onSuccess();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencabut dokumen.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Cabut Keabsahan Dokumen Resmi"
      subtitle={`${target.documentNumber || target.verificationId} · ${target.title}`}
      hasUnsavedChanges={publicReason.trim().length > 0 || confirmStep}
    >
      <div className="space-y-4 text-xs sm:text-sm">
        <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 space-y-1.5">
          <p className="font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5 text-xs">
            <Ban className="w-4 h-4 shrink-0" /> Dampak Pencabutan (Tidak Menghapus Arsip)
          </p>
          <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700 dark:text-slate-200">
            <li>Tautan &amp; QR Code lama tetap dapat dibuka, tetapi langsung menampilkan status <strong>DOKUMEN TELAH DICABUT / TIDAK BERLAKU</strong>.</li>
            <li>Pratinjau PDF publik &amp; seluruh tautan berbagi aktif otomatis dinonaktifkan.</li>
            <li>Dokumen &amp; nomor resminya tetap tersimpan utuh di arsip dan log audit (tidak pernah dipakai ulang).</li>
          </ul>
        </div>

        <Textarea
          label="Alasan Pencabutan (Ditampilkan di Verifikasi Publik, Zero-PII) *"
          rows={3}
          value={publicReason}
          onChange={(e) => {
            setPublicReason(e.target.value);
            if (confirmStep) setConfirmStep(false);
          }}
          placeholder="Contoh: Ditarik karena terdapat perubahan struktur penetapan resmi pada surat pengganti."
        />

        <Input
          label="Catatan Audit Internal (Opsional, tidak ditampilkan ke publik)"
          value={internalReason}
          onChange={(e) => setInternalReason(e.target.value)}
          placeholder="Contoh: Permintaan koreksi nomor rujukan oleh Sekretariat Nasional"
        />

        {!confirmStep ? (
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <Button type="button" variant="outline" onClick={onClose}>
              Batal
            </Button>
            <Button
              type="button"
              variant="danger"
              data-testid="revoke-next-confirm-btn"
              onClick={() => {
                if (publicReason.trim().length < 5) {
                  notify('Isi alasan pencabutan minimal 5 karakter terlebih dahulu.', 'error');
                  return;
                }
                setConfirmStep(true);
              }}
            >
              <Ban className="w-3.5 h-3.5" /> Lanjutkan Konfirmasi
            </Button>
          </div>
        ) : (
          <div className="rounded-xl border-2 border-rose-400 dark:border-rose-700 bg-rose-50/90 dark:bg-rose-950/40 p-3.5 space-y-3">
            <p className="text-xs font-bold text-rose-800 dark:text-rose-200">
              Konfirmasi Akhir: Anda yakin ingin mencabut keabsahan dokumen {target.documentNumber || target.verificationId}?
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirmStep(false)}>
                Kembali Ubah Alasan
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={submitting}
                data-testid="revoke-submit-btn"
                onClick={handleRevoke}
              >
                <Ban className="w-3.5 h-3.5" /> Ya, Cabut Dokumen Sekarang
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function ReissueDocumentModal({
  open,
  target,
  onClose,
  onReissued,
  notify,
}: {
  open: boolean;
  target: DocLifecycleModalTarget | null;
  onClose: () => void;
  onReissued: (newDoc: OfficialDocumentRecord) => Promise<void> | void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [submitImmediately, setSubmitImmediately] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open && target) {
      setTitle(target.title || '');
      setNote('');
      setSubmitImmediately(true);
      setSubmitting(false);
    }
  }, [open, target]);

  if (!target) return null;

  const handleReissue = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiPost<{ ok: boolean; document: OfficialDocumentRecord }>(
        `/api/doc-center/documents/${encodeURIComponent(target.id)}/reissue`,
        {
          title: title.trim() || target.title,
          note: note.trim(),
          submitImmediately,
        }
      );
      notify(
        `Dokumen penerbitan ulang berhasil dibuat (${res.document.verificationId}) dengan tautan riwayat ke dokumen sebelumnya.`,
        'success'
      );
      onClose();
      await onReissued(res.document);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menerbitkan ulang dokumen.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Terbitkan Ulang Dokumen (Nomor & ID Verifikasi Baru)"
      subtitle={`Dokumen induk: ${target.documentNumber || target.verificationId}`}
      hasUnsavedChanges={note.trim().length > 0}
    >
      <form onSubmit={handleReissue} className="space-y-4 text-xs sm:text-sm">
        <div className="rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/70 dark:bg-sky-950/30 p-3.5 space-y-1 text-xs text-slate-700 dark:text-slate-200">
          <p className="font-bold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5 text-[#0284C7]" /> Mekanisme Penerbitan Ulang Resmi
          </p>
          <p>
            Sistem membuat naskah baru dengan ID verifikasi dan urutan nomor resmi baru saat disahkan. Nomor dokumen yang telah dicabut ({target.documentNumber || '-'}) tidak akan dipakai ulang, namun hubungan penggantinya tercatat di riwayat.
          </p>
        </div>

        <Input
          label="Judul Dokumen Pengganti *"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />

        <Textarea
          label="Catatan Penerbitan Ulang (Opsional)"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Contoh: Pembaruan redaksi keputusan menggantikan versi yang telah dicabut"
        />

        <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            checked={submitImmediately}
            onChange={(e) => setSubmitImmediately(e.target.checked)}
          />
          <span>Langsung ajukan ke antrean persetujuan Pejabat Berwenang</span>
        </label>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <Button type="button" variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={submitting} data-testid="reissue-submit-btn">
            <RefreshCw className="w-3.5 h-3.5" /> Buat Dokumen Penerbitan Ulang
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function DeleteDocumentModal({
  open,
  target,
  onClose,
  onSuccess,
  notify,
}: {
  open: boolean;
  target: DocLifecycleModalTarget | null;
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [checkingDeps, setCheckingDeps] = useState(false);
  const [deps, setDeps] = useState<DocumentDependencyCheckResult | null>(null);
  const [depsError, setDepsError] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !target) return;
    setReason('');
    setDeps(null);
    setDepsError('');
    setCheckingDeps(true);
    apiGet<DocumentDependencyCheckResult>(`/api/doc-center/documents/${encodeURIComponent(target.id)}/dependencies`)
      .then((res) => setDeps(res))
      .catch((err) => setDepsError(err instanceof Error ? err.message : 'Gagal memeriksa ketergantungan dokumen.'))
      .finally(() => setCheckingDeps(false));
  }, [open, target?.id]);

  if (!target) return null;

  const hasBlockers = Boolean(deps && deps.blockers.length > 0);

  const handleSoftDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hasBlockers) return;
    if (reason.trim().length < 5) {
      notify('Alasan penghapusan wajib diisi minimal 5 karakter.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await apiDelete(`/api/doc-center/documents/${encodeURIComponent(target.id)}`, {
        reason: reason.trim(),
      });
      notify('Dokumen dipindahkan ke Tempat Sampah (retensi 30 hari).', 'info');
      onClose();
      await onSuccess();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memindahkan dokumen ke Tempat Sampah.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Hapus Dokumen ke Tempat Sampah"
      subtitle={`${target.documentNumber || target.verificationId} · ${target.title}`}
      hasUnsavedChanges={reason.trim().length > 0}
    >
      <form onSubmit={handleSoftDelete} className="space-y-4 text-xs sm:text-sm">
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 space-y-1.5 text-xs">
          <p className="font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" /> Penghapusan Tahap 1 (Tempat Sampah &amp; Retensi 30 Hari)
          </p>
          <p className="text-slate-700 dark:text-slate-200">
            Dokumen yang dipindahkan ke Tempat Sampah langsung dinonaktifkan dari portal publik (status <strong>Dihapus / Tidak Tersedia</strong>) dan tautan berbaginya dicabut. Selama masa retensi, dokumen masih dapat dipulihkan atau dihapus permanen oleh Super Admin.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 text-xs">
          <p className="font-bold text-slate-900 dark:text-white">Pemeriksaan Ketergantungan Sistem</p>
          {checkingDeps ? (
            <div className="flex items-center gap-2 text-slate-500 py-1">
              <Loader2 className="w-4 h-4 animate-spin text-[#0284C7]" />
              <span>Memeriksa referensi silang modul, portal SOP, dan berkas fisik...</span>
            </div>
          ) : depsError ? (
            <p className="text-rose-600">{depsError}</p>
          ) : deps ? (
            <div className="space-y-2">
              {deps.blockers.length > 0 && (
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-2.5 space-y-1">
                  <p className="font-bold text-rose-700 dark:text-rose-300">
                    Penghapusan Diblokir ({deps.blockers.length} ketergantungan aktif):
                  </p>
                  {deps.blockers.map((b, i) => (
                    <p key={i} className="text-rose-700 dark:text-rose-200">
                      • <strong>{b.label}:</strong> {b.detail}
                    </p>
                  ))}
                </div>
              )}
              {deps.warnings.length > 0 && (
                <div className="rounded-lg bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 p-2.5 space-y-1">
                  {deps.warnings.map((w, i) => (
                    <p key={i} className="text-amber-800 dark:text-amber-200">
                      • <strong>{w.label}:</strong> {w.detail}
                    </p>
                  ))}
                </div>
              )}
              {deps.blockers.length === 0 && deps.warnings.length === 0 && (
                <p className="text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" /> Tidak ada ketergantungan aktif yang menghalangi penghapusan.
                </p>
              )}
            </div>
          ) : null}
        </div>

        <Textarea
          label="Alasan Penghapusan Dokumen *"
          required
          rows={2}
          disabled={hasBlockers}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Minimal 5 karakter (mis. Diterbitkan keliru / draf ganda)"
        />

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <Button type="button" variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="submit"
            variant="danger"
            loading={submitting}
            disabled={checkingDeps || hasBlockers || Boolean(depsError)}
            data-testid="soft-delete-submit-btn"
          >
            <Trash2 className="w-3.5 h-3.5" /> Pindahkan ke Tempat Sampah
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function PermanentDeleteModal({
  open,
  target,
  onClose,
  onSuccess,
  notify,
}: {
  open: boolean;
  target: DocLifecycleModalTarget | null;
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [reason, setReason] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setReason('');
      setConfirmPhrase('');
      setSubmitting(false);
    }
  }, [open, target?.id]);

  if (!target) return null;

  const phraseMatches = confirmPhrase.trim() === 'HAPUS PERMANEN';

  const handlePermanentDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phraseMatches) {
      notify('Ketik frasa HAPUS PERMANEN secara persis.', 'error');
      return;
    }
    if (reason.trim().length < 5) {
      notify('Alasan penghapusan permanen minimal 5 karakter.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiDelete<{ deletedFileCount?: number; keptSharedFileCount?: number }>(
        `/api/doc-center/documents/${encodeURIComponent(target.id)}/permanent`,
        {
          reason: reason.trim(),
          confirmPhrase: confirmPhrase.trim(),
        }
      );
      notify(
        `Dokumen dihapus permanen (${res.deletedFileCount || 0} berkas yatim dibersihkan, ${res.keptSharedFileCount || 0} berkas bersama tetap dipertahankan). Jejak audit & tombstone verifikasi tetap tersimpan.`,
        'info'
      );
      onClose();
      await onSuccess();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus dokumen secara permanen.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Hapus Permanen Dokumen (Khusus Super Admin)"
      subtitle={`${target.documentNumber || target.verificationId} · ${target.title}`}
      hasUnsavedChanges={reason.trim().length > 0 || confirmPhrase.trim().length > 0}
    >
      <form onSubmit={handlePermanentDelete} className="space-y-4 text-xs sm:text-sm">
        <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 space-y-1.5 text-xs">
          <p className="font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 shrink-0" /> Tindakan Tidak Dapat Dibatalkan
          </p>
          <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-200">
            <li>Entri utama &amp; berkas fisik PDF unik yang tidak dipakai entitas lain akan dihapus permanen dari server.</li>
            <li>Berkas fisik yang masih digunakan entitas/dokumen lain tidak ikut terhapus.</li>
            <li>Log audit penghapusan serta <strong>tombstone verifikasi</strong> tetap disimpan permanen agar tautan QR lama tetap terbaca sebagai <em>Dihapus / Tidak Tersedia</em> dan nomor resmi tidak pernah dipakai ulang.</li>
          </ul>
        </div>

        <Textarea
          label="Alasan Penghapusan Permanen *"
          required
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Minimal 5 karakter alasan penghapusan permanen..."
        />

        <Input
          label="Ketik HAPUS PERMANEN untuk Konfirmasi *"
          required
          value={confirmPhrase}
          onChange={(e) => setConfirmPhrase(e.target.value)}
          placeholder="HAPUS PERMANEN"
        />

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <Button type="button" variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="submit"
            variant="danger"
            loading={submitting}
            disabled={!phraseMatches || reason.trim().length < 5}
            data-testid="permanent-delete-submit-btn"
          >
            <Trash2 className="w-3.5 h-3.5" /> Hapus Permanen Sekarang
          </Button>
        </div>
      </form>
    </Modal>
  );
}
