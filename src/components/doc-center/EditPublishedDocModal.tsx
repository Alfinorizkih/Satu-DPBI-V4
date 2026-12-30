import React, { useEffect, useState } from 'react';
import { Pencil, ShieldCheck, Upload } from 'lucide-react';
import { apiUrl } from '../../lib/api';
import { INDONESIA_PROVINCES } from '../../lib/provinces';
import type { LetterheadConfigRecord, OfficialDocumentRecord } from '../../lib/types';
import { Button, Input, Modal, Select, Textarea } from '../ui';

export function EditPublishedDocModal({
  open,
  document,
  letterheads,
  onClose,
  onSuccess,
  notify,
}: {
  open: boolean;
  document: OfficialDocumentRecord | null;
  letterheads: LetterheadConfigRecord[];
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [unitOrRegion, setUnitOrRegion] = useState('');
  const [provinceCode, setProvinceCode] = useState('');
  const [batchCode, setBatchCode] = useState('');
  const [issuedDate, setIssuedDate] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [signerName, setSignerName] = useState('');
  const [signerTitle, setSignerTitle] = useState('');
  const [classification, setClassification] = useState<'publik' | 'internal' | 'terbatas' | 'rahasia'>('internal');
  const [stampMode, setStampMode] = useState<'qr_and_tte' | 'qr_with_caption' | 'qr_only'>('qr_and_tte');
  const [letterheadId, setLetterheadId] = useState('');
  const [publicPreviewAllowed, setPublicPreviewAllowed] = useState(true);
  const [isPublicPortal, setIsPublicPortal] = useState(false);
  const [watermarkEnabled, setWatermarkEnabled] = useState(true);
  const [editReason, setEditReason] = useState('');
  const [replacementPdf, setReplacementPdf] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && document) {
      setTitle(document.title || '');
      setSubject(document.subject || '');
      setDescription(document.description || '');
      setRecipientName(document.recipientName || '');
      setUnitOrRegion(document.unitOrRegion || 'Nasional');
      setProvinceCode(document.provinceCode || '');
      setBatchCode(document.batchCode || '');
      setIssuedDate(document.issuedDate || new Date().toISOString().slice(0, 10));
      setExpiresAt(document.expiresAt ? document.expiresAt.slice(0, 10) : '');
      setSignerName(document.signerName || '');
      setSignerTitle(document.signerTitle || '');
      setClassification(document.classification || 'internal');
      setStampMode(document.stampMode || 'qr_and_tte');
      setLetterheadId(document.letterheadId || '');
      setPublicPreviewAllowed(document.publicPreviewAllowed !== false);
      setIsPublicPortal(Boolean(document.isPublicPortal));
      setWatermarkEnabled(document.watermarkEnabled !== false);
      setEditReason('');
      setReplacementPdf(null);
      setSaving(false);
    }
  }, [open, document]);

  if (!document) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3) {
      notify('Judul dokumen minimal 3 karakter.', 'error');
      return;
    }
    if (editReason.trim().length < 5) {
      notify('Alasan perubahan dokumen terpublikasi wajib diisi minimal 5 karakter.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        subject: subject.trim(),
        description: description.trim(),
        recipientName: recipientName.trim(),
        unitOrRegion: unitOrRegion.trim() || 'Nasional',
        provinceCode: provinceCode || null,
        batchCode: batchCode.trim(),
        issuedDate: issuedDate.trim(),
        expiresAt: expiresAt.trim() || null,
        signerName: signerName.trim(),
        signerTitle: signerTitle.trim(),
        classification,
        stampMode,
        letterheadId: letterheadId || null,
        publicPreviewAllowed,
        isPublicPortal,
        watermarkEnabled,
        editReason: editReason.trim(),
      };

      const fd = new FormData();
      fd.append('payloadJson', JSON.stringify(payload));
      fd.append('editReason', editReason.trim());
      if (replacementPdf) {
        fd.append('file', replacementPdf);
      }

      const res = await fetch(
        apiUrl(`/api/doc-center/documents/${encodeURIComponent(document.id)}/edit-published`),
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'X-Requested-With': 'SATU-DPBI' },
          body: fd,
        }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        versionNumber?: number;
      };
      if (!res.ok) {
        throw new Error(json.error || 'Gagal memperbarui dokumen terpublikasi.');
      }
      notify(
        `Dokumen ${document.documentNumber || document.verificationId} diperbarui ke versi v${json.versionNumber || document.currentVersion + 1} dengan TTE & checksum baru.`,
        'success'
      );
      onClose();
      await onSuccess();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah dokumen terpublikasi.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ubah Dokumen yang Telah Dipublikasi"
      subtitle={`${document.documentNumber || 'Tanpa Nomor'} · ${document.verificationId}`}
      maxWidth="max-w-3xl"
      hasUnsavedChanges={editReason.trim().length > 0 || Boolean(replacementPdf)}
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs sm:text-sm">
        <div className="rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/70 dark:bg-sky-950/30 p-3.5 space-y-1 text-xs">
          <p className="font-bold text-[#0F2A4A] dark:text-sky-200 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#0284C7]" /> Integritas Penomoran &amp; Verifikasi Terjaga
          </p>
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            Nomor resmi (<strong>{document.documentNumber || '-'}</strong>) dan ID verifikasi (
            <strong className="font-mono">{document.verificationId}</strong>) bersifat tetap dan tidak berubah. Sistem
            akan membuat versi final baru (<strong className="font-mono">v{document.currentVersion + 1}</strong>),
            menerapkan TTE Internal &amp; QR ulang, memperbarui checksum SHA-256 pada portal <code>/verify</code>,
            serta mencatat selisih sebelum/sesudah ke log audit.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Judul Dokumen Resmi *"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            data-testid="edit-published-title-input"
          />
          <Input
            label="Perihal / Subjek"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
          <Input
            label="Penerima / Tujuan"
            value={recipientName}
            onChange={(e) => setRecipientName(e.target.value)}
          />
          <Input
            label="Unit / Wilayah Penerbit"
            value={unitOrRegion}
            onChange={(e) => setUnitOrRegion(e.target.value)}
          />
          <Select
            label="Provinsi Terkait (Opsional)"
            value={provinceCode}
            onChange={(e) => setProvinceCode(e.target.value)}
          >
            <option value="">Nasional / Lintas Provinsi</option>
            {INDONESIA_PROVINCES.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </Select>
          <Input
            label="Kode Angkatan / Batch"
            value={batchCode}
            onChange={(e) => setBatchCode(e.target.value)}
          />
          <Input
            label="Tanggal Terbit"
            type="date"
            value={issuedDate}
            onChange={(e) => setIssuedDate(e.target.value)}
          />
          <Input
            label="Masa Berlaku Hingga (Opsional)"
            type="date"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
          <Input
            label="Nama Penandatangan"
            value={signerName}
            onChange={(e) => setSignerName(e.target.value)}
          />
          <Input
            label="Jabatan Penandatangan"
            value={signerTitle}
            onChange={(e) => setSignerTitle(e.target.value)}
          />
          <Select
            label="Klasifikasi Akses"
            value={classification}
            onChange={(e) =>
              setClassification(e.target.value as 'publik' | 'internal' | 'terbatas' | 'rahasia')
            }
          >
            <option value="publik">Publik</option>
            <option value="internal">Internal</option>
            <option value="terbatas">Terbatas</option>
            <option value="rahasia">Rahasia</option>
          </Select>
          <Select
            label="Mode Stempel TTE &amp; QR"
            value={stampMode}
            onChange={(e) =>
              setStampMode(e.target.value as 'qr_and_tte' | 'qr_with_caption' | 'qr_only')
            }
          >
            <option value="qr_and_tte">QR Verifikasi + Panel TTE Resmi</option>
            <option value="qr_with_caption">QR Verifikasi + Keterangan Singkat</option>
            <option value="qr_only">Hanya Kode QR Verifikasi</option>
          </Select>
          {letterheads.length > 0 && (
            <Select
              label="Konfigurasi Kop Surat"
              value={letterheadId}
              onChange={(e) => setLetterheadId(e.target.value)}
            >
              <option value="">Bawaan Dokumen / Nasional</option>
              {letterheads.map((lh) => (
                <option key={lh.id} value={lh.id}>
                  {lh.name} ({lh.scope})
                </option>
              ))}
            </Select>
          )}
        </div>

        <Textarea
          label="Isi / Ringkasan Resmi Dokumen"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Isi atau keterangan resmi dokumen..."
        />

        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer font-semibold hover:border-[#0284C7]">
              <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
              {replacementPdf
                ? `Berkas pengganti: ${replacementPdf.name}`
                : 'Unggah PDF Pengganti Baru (Opsional)'}
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => setReplacementPdf(e.target.files?.[0] || null)}
                className="hidden"
              />
            </label>
            {replacementPdf && (
              <button
                type="button"
                onClick={() => setReplacementPdf(null)}
                className="text-rose-600 font-semibold hover:underline"
              >
                Batalkan berkas
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500">
            Jika tidak mengunggah PDF baru, sistem akan menyusun ulang atau membubuhkan TTE Internal pada naskah
            sumber menggunakan data yang baru disimpan.
          </p>
        </div>

        <div className="flex flex-wrap gap-4 text-xs">
          <label className="flex items-center gap-2 cursor-pointer font-medium">
            <input
              type="checkbox"
              checked={publicPreviewAllowed}
              onChange={(e) => setPublicPreviewAllowed(e.target.checked)}
            />
            <span>Aktifkan verifikasi &amp; pratinjau publik (/verify)</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer font-medium">
            <input
              type="checkbox"
              checked={isPublicPortal}
              onChange={(e) => setIsPublicPortal(e.target.checked)}
            />
            <span>Tampilkan pada Pustaka Dokumen Publik</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer font-medium">
            <input
              type="checkbox"
              checked={watermarkEnabled}
              onChange={(e) => setWatermarkEnabled(e.target.checked)}
            />
            <span>Watermark Logo Monokrom DPBI</span>
          </label>
        </div>

        <Textarea
          label="Alasan Perubahan Dokumen Terpublikasi (Wajib Audit Log) *"
          required
          rows={2}
          value={editReason}
          onChange={(e) => setEditReason(e.target.value)}
          data-testid="edit-published-reason-input"
          placeholder="Contoh: Koreksi ejaan nama penerima dan tanggal efektif kegiatan sesuai ralat Sekretariat."
        />

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <Button type="button" variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={saving} data-testid="edit-published-submit-btn">
            <Pencil className="w-3.5 h-3.5" /> Simpan &amp; Perbarui TTE Resmi
          </Button>
        </div>
      </form>
    </Modal>
  );
}
