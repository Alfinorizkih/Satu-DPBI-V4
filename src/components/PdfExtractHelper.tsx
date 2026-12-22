import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSearch, Sparkles, Upload } from 'lucide-react';
import { apiUrl } from '../lib/api';

export interface ExtractedPdfFieldsPayload {
  validPdf?: boolean;
  validDocx?: boolean;
  fileType?: 'pdf' | 'docx';
  textQuality: 'good' | 'partial' | 'scanned_or_empty' | 'text_readable' | 'scanned_needs_manual' | 'corrupt';
  isScanned: boolean;
  needsManualOcr?: boolean;
  confidenceScore?: number;
  confidenceLabel?: 'tinggi' | 'sedang' | 'rendah';
  pageCount: number;
  pageSources?: { page: number; charCount: number; snippet: string }[];
  fieldOrigins?: Record<string, { page: number; confidence: string }>;
  title: string | null;
  subject: string | null;
  documentNumber: string | null;
  detectedNumbers: string[];
  verificationIds: string[];
  detectedDates: string[];
  applicantName: string | null;
  location: string | null;
  email: string | null;
  phone: string | null;
  summarySnippet: string;
  warnings: string[];
}

export interface AppliedPdfFields {
  title?: string;
  subject?: string;
  documentNumber?: string;
  eventDate?: string;
  applicantName?: string;
  location?: string;
  email?: string;
  phone?: string;
  summary?: string;
}

const FIELD_META: { key: keyof AppliedPdfFields; label: string; sourceKey: keyof ExtractedPdfFieldsPayload }[] = [
  { key: 'title', label: 'Judul Dokumen / Kegiatan', sourceKey: 'title' },
  { key: 'subject', label: 'Perihal / Topik', sourceKey: 'subject' },
  { key: 'documentNumber', label: 'Nomor Surat / Referensi', sourceKey: 'documentNumber' },
  { key: 'applicantName', label: 'Nama Pengaju / Penandatangan', sourceKey: 'applicantName' },
  { key: 'location', label: 'Lokasi / Wilayah', sourceKey: 'location' },
  { key: 'email', label: 'Alamat Email', sourceKey: 'email' },
  { key: 'phone', label: 'Nomor Telepon / WA', sourceKey: 'phone' },
  { key: 'summary', label: 'Ringkasan / Isi Singkat', sourceKey: 'summarySnippet' },
];

export function PdfExtractHelper({
  title = 'Isi Cepat dari Berkas PDF / DOCX (Opsional)',
  description = 'Unggah berkas PDF atau Word (.docx) untuk membaca judul, nomor surat, tanggal, lokasi, dan ringkasan secara otomatis tanpa menimpa isian yang sudah Anda ketik.',
  existingValues = {},
  onApplyFields,
  onUploadedFile,
  uploadModule,
  endpoint = '/api/files/extract-pdf',
  allowDocx = true,
}: {
  title?: string;
  description?: string;
  existingValues?: Partial<Record<keyof AppliedPdfFields, string>>;
  onApplyFields: (fields: AppliedPdfFields) => void;
  onUploadedFile?: (file: File) => void;
  uploadModule?: string;
  endpoint?: string;
  allowDocx?: boolean;
}) {
  const [extracting, setExtracting] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extracted, setExtracted] = useState<ExtractedPdfFieldsPayload | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});
  const [appliedMessage, setAppliedMessage] = useState<string | null>(null);

  const buildCandidateMap = (data: ExtractedPdfFieldsPayload): AppliedPdfFields => {
    const out: AppliedPdfFields = {};
    if (data.isScanned || data.needsManualOcr) {
      return out;
    }
    if (data.title) out.title = data.title;
    if (data.subject) out.subject = data.subject;
    if (data.documentNumber) out.documentNumber = data.documentNumber;
    if (data.detectedDates && data.detectedDates[0]) out.eventDate = data.detectedDates[0];
    if (data.applicantName) out.applicantName = data.applicantName;
    if (data.location) out.location = data.location;
    if (data.email) out.email = data.email;
    if (data.phone) out.phone = data.phone;
    if (data.summarySnippet) out.summary = data.summarySnippet;
    return out;
  };

  const handleFileChange = async (file: File) => {
    setError(null);
    setAppliedMessage(null);
    const lowName = file.name.toLowerCase();
    const isPdf = lowName.endsWith('.pdf') || file.type === 'application/pdf';
    const isDocx =
      allowDocx &&
      (lowName.endsWith('.docx') || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

    if (!isPdf && !isDocx) {
      setError(
        allowDocx
          ? 'Format berkas harus PDF (.pdf) atau Word (.docx) yang sah.'
          : 'Hanya berkas PDF yang didukung untuk ekstraksi teks otomatis.'
      );
      return;
    }

    setExtracting(true);
    setFileName(file.name);
    onUploadedFile?.(file);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (uploadModule) fd.append('module', uploadModule);
      const targetEndpoint = isDocx ? '/api/files/extract-docx' : endpoint;
      const res = await fetch(apiUrl(targetEndpoint), {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'SATU-DPBI' },
        body: fd,
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        fileName?: string;
        extracted?: ExtractedPdfFieldsPayload;
      };
      if (!res.ok || !json.extracted) {
        throw new Error(json.error || 'Gagal mengekstrak isi berkas dokumen.');
      }
      setExtracted(json.extracted);
      const candidates = buildCandidateMap(json.extracted);
      const initialSelection: Record<string, boolean> = {};
      (Object.keys(candidates) as (keyof AppliedPdfFields)[]).forEach((k) => {
        const currentVal = String(existingValues[k] || '').trim();
        initialSelection[k] = currentVal.length === 0;
      });
      setSelectedKeys(initialSelection);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membaca berkas dokumen.');
      setExtracted(null);
    } finally {
      setExtracting(false);
    }
  };

  const applySelected = () => {
    if (!extracted) return;
    if (extracted.isScanned || extracted.needsManualOcr) {
      setAppliedMessage('Berkas terdeteksi sebagai scan gambar; isi kolom formulir secara manual.');
      return;
    }
    const candidates = buildCandidateMap(extracted);
    const patch: AppliedPdfFields = {};
    let count = 0;
    (Object.keys(candidates) as (keyof AppliedPdfFields)[]).forEach((k) => {
      if (selectedKeys[k] && candidates[k]) {
        patch[k] = candidates[k];
        count += 1;
      }
    });
    if (count === 0) {
      setAppliedMessage('Pilih minimal satu kolom hasil pembacaan terlebih dahulu.');
      return;
    }
    onApplyFields(patch);
    setAppliedMessage(`${count} kolom berhasil diterapkan ke formulir Anda.`);
  };

  const candidates = extracted ? buildCandidateMap(extracted) : {};
  const availableRows: { key: keyof AppliedPdfFields; label: string; value: string; page?: number }[] = FIELD_META.map(
    (m) => ({
      key: m.key,
      label: m.label,
      value: candidates[m.key] || '',
      page: extracted?.fieldOrigins?.[m.key]?.page,
    })
  ).filter((r) => Boolean(r.value));
  if (candidates.eventDate) {
    availableRows.splice(3, 0, {
      key: 'eventDate',
      label: 'Tanggal Terdeteksi',
      value: candidates.eventDate,
      page: extracted?.fieldOrigins?.eventDate?.page,
    });
  }

  const qualityLabel = !extracted
    ? ''
    : extracted.textQuality === 'good' || extracted.textQuality === 'text_readable'
    ? 'Teks Jelas'
    : extracted.textQuality === 'partial'
    ? 'Teks Parsial'
    : 'Hasil Pindai / Perlu OCR Manual';

  return (
    <div className="rounded-xl border border-sky-200/80 dark:border-sky-800/70 bg-sky-50/60 dark:bg-sky-950/25 p-3.5 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <FileSearch className="w-4 h-4 text-[#0284C7] shrink-0" />
            <span>{title}</span>
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{description}</p>
        </div>
        <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold cursor-pointer shrink-0">
          <Upload className="w-3.5 h-3.5" />
          <span>{extracting ? 'Membaca Berkas...' : fileName ? 'Pilih Berkas Lain' : allowDocx ? 'Ekstrak PDF / DOCX' : 'Ekstrak Data PDF'}</span>
          <input
            type="file"
            accept={allowDocx ? '.pdf,application/pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document' : '.pdf,application/pdf'}
            disabled={extracting}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFileChange(f);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {extracted && (
        <div className="space-y-2.5 pt-1 border-t border-sky-200/70 dark:border-sky-800/60">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              Berkas: <span className="font-mono">{fileName}</span> · {extracted.pageCount} halaman
            </span>
            <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">
              {qualityLabel}
              {typeof extracted.confidenceScore === 'number' ? ` · Keyakinan ${extracted.confidenceScore}% (${extracted.confidenceLabel || '-'})` : ''}
            </span>
          </div>

          {(extracted.isScanned || extracted.needsManualOcr || extracted.textQuality === 'scanned_or_empty' || extracted.textQuality === 'scanned_needs_manual' || extracted.warnings.length > 0) && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-2.5 text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold">
                  {extracted.isScanned || extracted.needsManualOcr
                    ? 'PDF Terdeteksi Sebagai Gambar/Scan (Perlu OCR / Input Manual)'
                    : 'Catatan Pembacaan Berkas'}
                </p>
                {extracted.warnings.length > 0 ? (
                  extracted.warnings.map((w, i) => <p key={i} className="text-[11px]">{w}</p>)
                ) : (
                  <p className="text-[11px]">Teks tidak terbaca penuh secara digital. Silakan lengkapi kolom formulir secara manual.</p>
                )}
              </div>
            </div>
          )}

          {extracted.pageSources && extracted.pageSources.some((p) => p.snippet) && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 space-y-1 max-h-28 overflow-y-auto">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Pratinjau Sumber Halaman</p>
              {extracted.pageSources.filter((p) => p.snippet).slice(0, 4).map((p) => (
                <p key={p.page} className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                  <span className="font-mono font-semibold text-[#0284C7]">Hal {p.page}:</span> {p.snippet}
                </p>
              ))}
            </div>
          )}

          {availableRows.length > 0 && !extracted.isScanned && !extracted.needsManualOcr && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                Centang kolom hasil ekstraksi yang ingin disisipkan ke formulir (kolom yang sudah Anda isi tidak dipilih otomatis):
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {availableRows.map((row) => {
                  const hasExisting = Boolean(String(existingValues[row.key] || '').trim());
                  return (
                    <label
                      key={row.key}
                      className="flex items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(selectedKeys[row.key])}
                        onChange={(e) => setSelectedKeys((prev) => ({ ...prev, [row.key]: e.target.checked }))}
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {row.label}
                            {row.page ? <span className="ml-1 font-mono text-[10px] text-[#0284C7]">(Hal {row.page})</span> : null}
                          </span>
                          {hasExisting && (
                            <span className="text-[10px] text-amber-600 dark:text-amber-400">Sudah terisi</span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2 break-words mt-0.5">
                          {row.value}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {appliedMessage ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" /> {appliedMessage}
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500">Periksa nilai sebelum menerapkan.</span>
                )}
                <button
                  type="button"
                  onClick={applySelected}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B1F3A] hover:bg-[#142d52] dark:bg-[#0284C7] text-white font-semibold"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Terapkan Field Terpilih
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

