import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileArchive,
  FileSpreadsheet,
  Play,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { apiGet, apiPost, apiUrl } from '../../lib/api';
import {
  CERTIFICATE_TYPE_CODES,
  getJakartaDateParts,
  validateBulkCertificateRows,
} from '../../lib/documentVerify';
import { formatTanggalIndonesia } from '../../lib/rbac';
import type {
  BulkPdfUploadInspectItem,
  DocumentBatchItemRecord,
  DocumentBatchRecord,
  DocumentTemplateRecord,
} from '../../lib/types';
import { Button, Card, EmptyState, Input, Select, StatusIndicator } from '../ui';

interface BulkCertificatesTabProps {
  templates: DocumentTemplateRecord[];
  certificateTypes?: { code: string; label: string }[];
  signerCandidates: { userId: string; fullName: string; role: string; positionTitle: string }[];
  canCreateBatch: boolean;
  canApproveBatch: boolean;
  notify: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => string;
  onRefreshAll: () => Promise<void>;
  onOpenVerify: (verificationId: string) => void;
}

export function BulkCertificatesTab({
  templates,
  certificateTypes,
  signerCandidates,
  canCreateBatch,
  canApproveBatch,
  notify,
  onRefreshAll,
  onOpenVerify,
}: BulkCertificatesTabProps) {
  const certTypeOptions = useMemo(
    () => (certificateTypes && certificateTypes.length > 0 ? certificateTypes : CERTIFICATE_TYPE_CODES),
    [certificateTypes]
  );
  const jakarta = getJakartaDateParts();
  const certTemplates = useMemo(
    () => templates.filter((t) => t.documentKind === 'sertifikat' || t.documentKind === 'piagam_penghargaan'),
    [templates]
  );

  const [bulkMode, setBulkMode] = useState<'spreadsheet' | 'pdf_zip'>('spreadsheet');
  const [batches, setBatches] = useState<DocumentBatchRecord[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(true);
  const [selectedBatchDetail, setSelectedBatchDetail] = useState<{
    batch: Record<string, unknown>;
    items: DocumentBatchItemRecord[];
  } | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);

  // Import & Mapping state (Spreadsheet)
  const [parsing, setParsing] = useState(false);
  const [parsedFileName, setParsedFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState({
    recipientName: '',
    certTypeCode: '',
    batchCode: '',
    year: '',
    activityName: '',
    issuedDate: '',
    signerTitle: '',
    notes: '',
  });

  // Pre-made PDF / ZIP Upload state
  const [inspectingPdfs, setInspectingPdfs] = useState(false);
  const [committingPdfs, setCommittingPdfs] = useState(false);
  const [pdfDefaultCategory, setPdfDefaultCategory] = useState('Pelatihan & Kepemimpinan');
  const [pdfDefaultIssuedDate, setPdfDefaultIssuedDate] = useState(
    `${jakarta.year}-${String(jakarta.month).padStart(2, '0')}-${String(jakarta.day).padStart(2, '0')}`
  );
  const [pdfSummary, setPdfSummary] = useState<{
    totalFiles: number;
    mappedCount: number;
    unmappedCount: number;
    duplicateCount: number;
    invalidCount: number;
    needsReviewCount: number;
  } | null>(null);
  const [pdfItems, setPdfItems] = useState<(BulkPdfUploadInspectItem & { included: boolean })[]>([]);

  const [batchForm, setBatchForm] = useState({
    title: 'Sertifikat Apresiasi Duta Pelajar Berbudaya 2026',
    templateId: certTemplates[0]?.id || 'dtpl-sert-pk-v1',
    certTypeCode: 'PK',
    batchCode: 'A4',
    year: jakarta.year,
    signerUserId: signerCandidates[0]?.userId || '',
    signerName: signerCandidates[0]?.fullName || 'Super Admin SATU DPBI',
    signerTitle: signerCandidates[0]?.positionTitle || 'Ketua Umum DPBI',
    unitOrRegion: 'Nasional',
    submitImmediately: true,
  });
  const [creating, setCreating] = useState(false);
  const [busyBatchId, setBusyBatchId] = useState<string | null>(null);

  const loadBatches = async () => {
    setLoadingBatches(true);
    try {
      const res = await apiGet<{ batches: DocumentBatchRecord[] }>('/api/doc-center/batches');
      setBatches(res.batches || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat riwayat batch sertifikat.', 'error');
    } finally {
      setLoadingBatches(false);
    }
  };

  useEffect(() => {
    void loadBatches();
  }, []);

  // Poll batches currently in 'memproses'
  useEffect(() => {
    const processing = batches.some((b) => b.status === 'memproses');
    if (!processing) return;
    const timer = window.setInterval(() => {
      void loadBatches();
    }, 1800);
    return () => window.clearInterval(timer);
  }, [batches]);

  const handleUploadSpreadsheet = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setParsing(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(apiUrl('/api/doc-center/batches/parse'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'SATU-DPBI' },
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal membaca berkas CSV/XLSX.');
      setParsedFileName(json.fileName || file.name);
      setHeaders(json.headers || []);
      setRawRows(json.rows || []);
      setMapping({
        recipientName: json.suggestedMapping?.recipientName || json.headers?.[0] || '',
        certTypeCode: json.suggestedMapping?.certTypeCode || '',
        batchCode: json.suggestedMapping?.batchCode || '',
        year: json.suggestedMapping?.year || '',
        activityName: json.suggestedMapping?.activityName || '',
        issuedDate: json.suggestedMapping?.issuedDate || '',
        signerTitle: json.suggestedMapping?.signerTitle || '',
        notes: json.suggestedMapping?.notes || '',
      });
      notify(`Berhasil membaca ${json.totalRows} baris dari "${file.name}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengimpor file sertifikat.', 'error');
    } finally {
      setParsing(false);
    }
  };

  const handleInspectPdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    e.target.value = '';
    setInspectingPdfs(true);
    try {
      const fd = new FormData();
      for (const f of files) {
        fd.append('files', f);
      }
      fd.append('defaultCategory', pdfDefaultCategory);
      fd.append('defaultIssuedDate', pdfDefaultIssuedDate);
      const res = await fetch(apiUrl('/api/doc-center/bulk-certificates/inspect-upload'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'SATU-DPBI' },
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal memeriksa berkas PDF/ZIP.');
      const inspected = ((json.items || []) as BulkPdfUploadInspectItem[]).map((item) => ({
        ...item,
        included:
          item.mappingStatus !== 'invalid_file' &&
          item.mappingStatus !== 'duplicate' &&
          Boolean(item.stagedFileId),
      }));
      setPdfSummary(json.summary || null);
      setPdfItems(inspected);
      notify(
        `Berhasil memeriksa ${inspected.length} berkas sertifikat PDF (${json.summary?.mappedCount || 0} terpetakan otomatis).`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memeriksa berkas PDF/ZIP.', 'error');
    } finally {
      setInspectingPdfs(false);
    }
  };

  const handleCommitPdfUpload = async () => {
    const selected = pdfItems.filter(
      (i) => i.included && i.stagedFileId && i.mappingStatus !== 'invalid_file' && i.recipientName.trim().length >= 2
    );
    if (selected.length === 0) {
      notify('Pilih minimal 1 sertifikat PDF yang memiliki nama penerima valid sebelum menyimpan.', 'error');
      return;
    }
    setCommittingPdfs(true);
    try {
      const res = await apiPost<{ ok: boolean; savedCount: number; skippedCount: number }>(
        '/api/doc-center/bulk-certificates/commit-upload',
        {
          items: selected.map((i) => ({
            fileName: i.fileName,
            stagedFileId: i.stagedFileId,
            recipientName: i.recipientName.trim(),
            certificateNumber: i.certificateNumber?.trim() || null,
            category: i.category.trim() || pdfDefaultCategory,
            issuedDate: i.issuedDate || pdfDefaultIssuedDate,
            matchedPersonnelId: i.matchedPersonnelId || null,
          })),
        }
      );
      notify(
        `${res.savedCount} sertifikat PDF jadi berhasil disimpan${res.skippedCount > 0 ? ` (${res.skippedCount} dilewati)` : ''}.`,
        'success'
      );
      setPdfItems([]);
      setPdfSummary(null);
      await onRefreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan sertifikat PDF massal.', 'error');
    } finally {
      setCommittingPdfs(false);
    }
  };

  const loadSampleCsv = () => {
    setParsedFileName('contoh-penerima-sertifikat.csv');
    setHeaders(['nama_penerima', 'jenis_sertifikat', 'angkatan', 'nama_kegiatan']);
    setRawRows([
      {
        nama_penerima: 'Aulia Rahmawati',
        jenis_sertifikat: batchForm.certTypeCode,
        angkatan: batchForm.batchCode,
        nama_kegiatan: batchForm.title,
      },
      {
        nama_penerima: 'Bagas Prakoso Putra',
        jenis_sertifikat: batchForm.certTypeCode,
        angkatan: batchForm.batchCode,
        nama_kegiatan: batchForm.title,
      },
      {
        nama_penerima: 'Citra Dewi Lestari',
        jenis_sertifikat: batchForm.certTypeCode,
        angkatan: batchForm.batchCode,
        nama_kegiatan: batchForm.title,
      },
    ]);
    setMapping({
      recipientName: 'nama_penerima',
      certTypeCode: 'jenis_sertifikat',
      batchCode: 'angkatan',
      year: '',
      activityName: 'nama_kegiatan',
      issuedDate: '',
      signerTitle: '',
      notes: '',
    });
    notify('3 baris contoh penerima sertifikat siap dipratinjau.', 'info');
  };

  const mappedRows = useMemo(() => {
    if (!mapping.recipientName) return [];
    const fallbackIssuedDate = `${jakarta.year}-${String(jakarta.month).padStart(2, '0')}-${String(jakarta.day).padStart(2, '0')}`;
    return rawRows.map((row, idx) => ({
      rowIndex: idx + 1,
      recipientName: String(row[mapping.recipientName] || '').trim(),
      certTypeCode: (mapping.certTypeCode ? row[mapping.certTypeCode] : '') || batchForm.certTypeCode,
      batchCode: (mapping.batchCode ? row[mapping.batchCode] : '') || batchForm.batchCode,
      year: Number((mapping.year ? row[mapping.year] : '') || batchForm.year) || batchForm.year,
      activityName: (mapping.activityName ? row[mapping.activityName] : '') || batchForm.title,
      issuedDate: (mapping.issuedDate ? row[mapping.issuedDate] : '') || fallbackIssuedDate,
      signerTitle: (mapping.signerTitle ? row[mapping.signerTitle] : '') || batchForm.signerTitle,
      notes: mapping.notes ? row[mapping.notes] || '' : '',
    }));
  }, [rawRows, mapping, batchForm, jakarta.year, jakarta.month, jakarta.day]);

  const validation = useMemo(() => validateBulkCertificateRows(mappedRows), [mappedRows]);

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validation.validRows.length === 0) {
      notify('Pastikan minimal 1 baris penerima valid tersedia sebelum membuat batch.', 'error');
      return;
    }
    setCreating(true);
    try {
      const res = await apiPost<{ batchId: string; status: string }>('/api/doc-center/batches', {
        ...batchForm,
        sourceFileName: parsedFileName || 'impor-sertifikat.csv',
        columnMapping: mapping,
        rows: mappedRows,
      });
      notify(
        res.status === 'menunggu_persetujuan_super_admin'
          ? 'Batch sertifikat dibuat dan diajukan ke Super Admin untuk pengesahan & penerbitan massal.'
          : 'Draf batch sertifikat berhasil disimpan.',
        'success'
      );
      setRawRows([]);
      setHeaders([]);
      await Promise.all([loadBatches(), onRefreshAll()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat batch sertifikat.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleSubmitBatch = async (batchId: string) => {
    setBusyBatchId(batchId);
    try {
      await apiPost(`/api/doc-center/batches/${batchId}/submit`, {});
      notify('Batch sertifikat diajukan ke Super Admin.', 'success');
      await loadBatches();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengajukan batch.', 'error');
    } finally {
      setBusyBatchId(null);
    }
  };

  const handleApproveBatch = async (batchId: string) => {
    setBusyBatchId(batchId);
    try {
      await apiPost(
        `/api/doc-center/batches/${batchId}/approve`,
        { note: 'Disetujui Super Admin untuk penerbitan massal' },
        false,
        { idempotencyKey: `approve-batch-${batchId}-${Date.now()}` }
      );
      notify('Batch disetujui! Sistem sedang menomori & menandatangani sertifikat PDF serta menyusun ZIP.', 'success');
      await Promise.all([loadBatches(), onRefreshAll()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyetujui batch sertifikat.', 'error');
    } finally {
      setBusyBatchId(null);
    }
  };

  const handleRetryFailed = async (batchId: string) => {
    setBusyBatchId(batchId);
    try {
      await apiPost(`/api/doc-center/batches/${batchId}/retry-failed`, {});
      notify('Item sertifikat yang gagal diproses ulang.', 'success');
      await loadBatches();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses ulang batch.', 'error');
    } finally {
      setBusyBatchId(null);
    }
  };

  const openBatchDetail = async (batchId: string) => {
    try {
      const res = await apiGet<{ batch: Record<string, unknown>; items: DocumentBatchItemRecord[] }>(
        `/api/doc-center/batches/${batchId}`
      );
      setSelectedBatchDetail(res);
      setDetailModalOpen(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat detail baris sertifikat.', 'error');
    }
  };

  const selectedPdfCount = useMemo(
    () => pdfItems.filter((i) => i.included && i.stagedFileId && i.mappingStatus !== 'invalid_file' && i.recipientName.trim().length >= 2).length,
    [pdfItems]
  );

  return (
    <div className="space-y-5">
      {canCreateBatch && (
        <Card className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="inline-flex p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
              <button
                type="button"
                onClick={() => setBulkMode('spreadsheet')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                  bulkMode === 'spreadsheet'
                    ? 'bg-white dark:bg-slate-950 text-[#0284C7] shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Spreadsheet (.CSV / .XLSX)</span>
              </button>
              <button
                type="button"
                onClick={() => setBulkMode('pdf_zip')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                  bulkMode === 'pdf_zip'
                    ? 'bg-white dark:bg-slate-950 text-[#0284C7] shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <FileArchive className="w-3.5 h-3.5" />
                <span>Unggah Sertifikat PDF Jadi (.ZIP / Multi-PDF)</span>
              </button>
            </div>
            {bulkMode === 'spreadsheet' && (
              <Button size="sm" variant="outline" onClick={loadSampleCsv}>
                Muat Contoh 3 Penerima
              </Button>
            )}
          </div>

          {bulkMode === 'pdf_zip' ? (
            <div className="space-y-4">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  Unggah Massal Sertifikat PDF Jadi (.ZIP atau Multi-PDF)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Unggah hingga 50 berkas PDF sertifikat atau 1 arsip .ZIP. Sistem memeriksa keabsahan PDF, mencocokkan
                  nama/nomor anggota ke database personalia, mendeteksi PDF hasil scan agar diisi manual dengan akurat,
                  serta menolak nomor sertifikat duplikat.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <Input
                  label="Kategori Kegiatan Default"
                  value={pdfDefaultCategory}
                  onChange={(e) => setPdfDefaultCategory(e.target.value)}
                  placeholder="Pelatihan & Kepemimpinan"
                />
                <Input
                  label="Tanggal Terbit Default"
                  type="date"
                  value={pdfDefaultIssuedDate}
                  onChange={(e) => setPdfDefaultIssuedDate(e.target.value)}
                />
              </div>

              <label className="flex flex-col items-center justify-center gap-2 px-4 py-6 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0284C7] cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors">
                <Upload className="w-5 h-5 text-[#0284C7]" />
                <span>
                  {inspectingPdfs
                    ? 'Memeriksa dan mencocokkan berkas PDF...'
                    : 'Pilih 1 Berkas .ZIP atau Beberapa Berkas .PDF (Maks. 50 File)'}
                </span>
                <input
                  type="file"
                  accept=".zip,.pdf"
                  multiple
                  onChange={handleInspectPdfUpload}
                  className="hidden"
                />
              </label>

              {pdfSummary && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs tabular-nums">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">Total Berkas</p>
                    <p className="font-mono text-base font-bold text-slate-900 dark:text-white">{pdfSummary.totalFiles}</p>
                  </div>
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 p-3">
                    <p className="text-emerald-700 dark:text-emerald-300">Terpetakan</p>
                    <p className="font-mono text-base font-bold text-emerald-700 dark:text-emerald-300">{pdfSummary.mappedCount}</p>
                  </div>
                  <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 p-3">
                    <p className="text-amber-700 dark:text-amber-300">Perlu Tinjauan</p>
                    <p className="font-mono text-base font-bold text-amber-700 dark:text-amber-300">{pdfSummary.needsReviewCount + pdfSummary.unmappedCount}</p>
                  </div>
                  <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/20 p-3">
                    <p className="text-rose-700 dark:text-rose-300">Duplikat</p>
                    <p className="font-mono text-base font-bold text-rose-700 dark:text-rose-300">{pdfSummary.duplicateCount}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">File Tidak Valid</p>
                    <p className="font-mono text-base font-bold text-slate-900 dark:text-white">{pdfSummary.invalidCount}</p>
                  </div>
                </div>
              )}

              {pdfItems.length > 0 && (
                <div className="space-y-3">
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                    <table className="w-full text-left text-xs tabular-nums">
                      <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                        <tr>
                          <th className="py-2.5 px-3">Pilih</th>
                          <th className="py-2.5 px-3">Nama File &amp; Status</th>
                          <th className="py-2.5 px-3">Nama Penerima *</th>
                          <th className="py-2.5 px-3">Nomor Sertifikat</th>
                          <th className="py-2.5 px-3">Kategori</th>
                          <th className="py-2.5 px-3">Tanggal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {pdfItems.map((item, idx) => {
                          const disabledRow = item.mappingStatus === 'invalid_file' || !item.stagedFileId;
                          return (
                            <tr key={item.itemKey} className={disabledRow ? 'opacity-60 bg-rose-50/30 dark:bg-rose-950/10' : ''}>
                              <td className="py-2.5 px-3 align-top">
                                <input
                                  type="checkbox"
                                  disabled={disabledRow}
                                  checked={item.included}
                                  onChange={(e) =>
                                    setPdfItems((prev) =>
                                      prev.map((row, rIdx) => (rIdx === idx ? { ...row, included: e.target.checked } : row))
                                    )
                                  }
                                />
                              </td>
                              <td className="py-2.5 px-3 align-top space-y-1 min-w-[200px]">
                                <p className="font-semibold text-slate-900 dark:text-white break-all">{item.fileName}</p>
                                <p className="text-[11px] font-semibold">
                                  <span
                                    className={
                                      item.mappingStatus === 'mapped'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : item.mappingStatus === 'duplicate' || item.mappingStatus === 'invalid_file'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                    }
                                  >
                                    {item.mappingStatus === 'mapped'
                                      ? `Terpetakan (${item.confidenceScore}%)`
                                      : item.mappingStatus === 'duplicate'
                                      ? 'Duplikat Nomor'
                                      : item.mappingStatus === 'invalid_file'
                                      ? 'Bukan PDF Valid'
                                      : item.mappingStatus === 'needs_review'
                                      ? 'Perlu Pemeriksaan'
                                      : 'Isi Manual'}
                                  </span>
                                  {item.matchedMemberNumber ? ` · ${item.matchedMemberNumber}` : ''}
                                </p>
                                {(item.isScanned || item.errorReason) && (
                                  <p className="text-[11px] text-amber-700 dark:text-amber-300 flex items-start gap-1">
                                    <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                                    <span>{item.errorReason || 'PDF scan; isi nama & nomor sertifikat manual.'}</span>
                                  </p>
                                )}
                              </td>
                              <td className="py-2.5 px-3 align-top min-w-[180px]">
                                <input
                                  disabled={disabledRow}
                                  value={item.recipientName}
                                  placeholder="Nama lengkap penerima *"
                                  onChange={(e) =>
                                    setPdfItems((prev) =>
                                      prev.map((row, rIdx) => (rIdx === idx ? { ...row, recipientName: e.target.value } : row))
                                    )
                                  }
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                                />
                              </td>
                              <td className="py-2.5 px-3 align-top min-w-[180px]">
                                <input
                                  disabled={disabledRow}
                                  value={item.certificateNumber || ''}
                                  placeholder="Opsional / isi nomor surat"
                                  onChange={(e) =>
                                    setPdfItems((prev) =>
                                      prev.map((row, rIdx) =>
                                        rIdx === idx ? { ...row, certificateNumber: e.target.value } : row
                                      )
                                    )
                                  }
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                                />
                              </td>
                              <td className="py-2.5 px-3 align-top min-w-[150px]">
                                <input
                                  disabled={disabledRow}
                                  value={item.category}
                                  onChange={(e) =>
                                    setPdfItems((prev) =>
                                      prev.map((row, rIdx) => (rIdx === idx ? { ...row, category: e.target.value } : row))
                                    )
                                  }
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                                />
                              </td>
                              <td className="py-2.5 px-3 align-top min-w-[130px]">
                                <input
                                  type="date"
                                  disabled={disabledRow}
                                  value={item.issuedDate}
                                  onChange={(e) =>
                                    setPdfItems((prev) =>
                                      prev.map((row, rIdx) => (rIdx === idx ? { ...row, issuedDate: e.target.value } : row))
                                    )
                                  }
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setPdfItems([]);
                        setPdfSummary(null);
                      }}
                    >
                      Bersihkan Daftar
                    </Button>
                    <Button
                      type="button"
                      loading={committingPdfs}
                      disabled={selectedPdfCount === 0}
                      onClick={handleCommitPdfUpload}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Simpan &amp; Terbitkan {selectedPdfCount} Sertifikat PDF</span>
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  Impor &amp; Generator Sertifikat Massal (.CSV / .XLSX)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Format penomoran resmi: <span className="font-mono">DPBI/SERT/[JENIS]/[ANGKATAN]/[TAHUN]/[001]</span>.
                  Setiap sertifikat mendapat ID Verifikasi &amp; QR berlogo DPBI unik, lalu dibungkus ZIP privat setelah
                  disetujui Super Admin.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex items-center justify-center gap-2 px-4 py-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0284C7] cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors">
                  <Upload className="w-4 h-4 text-[#0284C7]" />
                  {parsing ? 'Membaca Spreadsheet...' : 'Unggah Daftar Penerima (.csv atau .xlsx)'}
                  <input type="file" accept=".csv,.xlsx" onChange={handleUploadSpreadsheet} className="hidden" />
                </label>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3.5 text-xs space-y-1">
                  <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <FileSpreadsheet className="w-4 h-4 text-[#0284C7]" />
                    {parsedFileName ? `Berkas Aktif: ${parsedFileName}` : 'Belum ada file dipilih'}
                  </p>
                  <p className="text-slate-500 tabular-nums">
                    {rawRows.length > 0
                      ? `${validation.validRows.length} valid · ${validation.duplicateRows.length} duplikat · ${validation.invalidRows.length} tidak valid`
                      : 'Unggah CSV/XLSX atau klik tombol "Muat Contoh 3 Penerima" untuk simulasi langsung.'}
                  </p>
                </div>
              </div>

              <form onSubmit={handleCreateBatch} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <Input
                    label="Judul Batch / Kegiatan Sertifikat *"
                    required
                    value={batchForm.title}
                    onChange={(e) => setBatchForm({ ...batchForm, title: e.target.value })}
                  />
                  <Select
                    label="Templat Sertifikat Resmi"
                    value={batchForm.templateId}
                    onChange={(e) => setBatchForm({ ...batchForm, templateId: e.target.value })}
                  >
                    {certTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} (v{t.version})
                      </option>
                    ))}
                  </Select>
                  <Select
                    label="Kode Jenis Sertifikat"
                    value={batchForm.certTypeCode}
                    onChange={(e) => setBatchForm({ ...batchForm, certTypeCode: e.target.value })}
                  >
                    {certTypeOptions.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {c.label}
                      </option>
                    ))}
                  </Select>
                  <Input
                    label="Kode Angkatan / Batch *"
                    required
                    value={batchForm.batchCode}
                    onChange={(e) => setBatchForm({ ...batchForm, batchCode: e.target.value.toUpperCase() })}
                    placeholder="Mis. A4"
                  />
                  <Input
                    label="Tahun Terbit"
                    type="number"
                    value={batchForm.year}
                    onChange={(e) => setBatchForm({ ...batchForm, year: Number(e.target.value) || jakarta.year })}
                  />
                  <Select
                    label="Pejabat Penandatangan"
                    value={batchForm.signerUserId}
                    onChange={(e) => {
                      const found = signerCandidates.find((s) => s.userId === e.target.value);
                      setBatchForm({
                        ...batchForm,
                        signerUserId: e.target.value,
                        signerName: found?.fullName || batchForm.signerName,
                        signerTitle: found?.positionTitle || batchForm.signerTitle,
                      });
                    }}
                  >
                    {signerCandidates.map((s) => (
                      <option key={s.userId} value={s.userId}>
                        {s.fullName} — {s.positionTitle}
                      </option>
                    ))}
                  </Select>
                </div>

                {headers.length > 0 && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                    <p className="text-xs font-bold text-slate-900 dark:text-white">Pemetaan Kolom Data Penerima</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <Select
                        label="Kolom Nama Penerima *"
                        value={mapping.recipientName}
                        onChange={(e) => setMapping({ ...mapping, recipientName: e.target.value })}
                      >
                        <option value="">-- Pilih Kolom --</option>
                        {headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </Select>
                      <Select
                        label="Kolom Nama Kegiatan (Opsional)"
                        value={mapping.activityName}
                        onChange={(e) => setMapping({ ...mapping, activityName: e.target.value })}
                      >
                        <option value="">Gunakan Judul Batch</option>
                        {headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </Select>
                      <Select
                        label="Kolom Angkatan (Opsional)"
                        value={mapping.batchCode}
                        onChange={(e) => setMapping({ ...mapping, batchCode: e.target.value })}
                      >
                        <option value="">Gunakan Default Batch ({batchForm.batchCode})</option>
                        {headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </Select>
                      <Select
                        label="Kolom Catatan / Keterangan (Opsional)"
                        value={mapping.notes}
                        onChange={(e) => setMapping({ ...mapping, notes: e.target.value })}
                      >
                        <option value="">Kosongkan</option>
                        {headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </Select>
                    </div>

                    {validation.validRows.length > 0 && (
                      <div className="overflow-x-auto pt-2">
                        <table className="w-full text-left text-xs tabular-nums">
                          <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                            <tr>
                              <th className="py-2 pr-3">Baris</th>
                              <th className="py-2 pr-3">Nama Penerima</th>
                              <th className="py-2 pr-3">Jenis · Angkatan</th>
                              <th className="py-2 pr-3">Kegiatan</th>
                              <th className="py-2">Pratinjau Nomor Sertifikat</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {validation.validRows.slice(0, 6).map((r, i) => (
                              <tr key={`${r.rowIndex}-${r.recipientName}`}>
                                <td className="py-2 pr-3 font-mono">{r.rowIndex}</td>
                                <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">
                                  {r.recipientName}
                                </td>
                                <td className="py-2 pr-3 font-mono">
                                  {r.certTypeCode} · {r.batchCode}
                                </td>
                                <td className="py-2 pr-3 max-w-xs truncate">{r.activityName}</td>
                                <td className="py-2 font-mono text-[#0284C7]">
                                  DPBI/SERT/{r.certTypeCode}/{r.batchCode}/{r.year}/{String(i + 1).padStart(3, '0')}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={batchForm.submitImmediately}
                      onChange={(e) => setBatchForm({ ...batchForm, submitImmediately: e.target.checked })}
                    />
                    <span>Langsung ajukan ke Super Admin untuk persetujuan penerbitan massal</span>
                  </label>
                  <Button type="submit" loading={creating} disabled={validation.validRows.length === 0}>
                    <CheckCircle2 className="w-4 h-4" /> Buat Batch Sertifikat ({validation.validRows.length} Penerima)
                  </Button>
                </div>
              </form>
            </>
          )}
        </Card>
      )}

      {/* Batch List */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
            Daftar Batch Sertifikat Massal ({batches.length})
          </h3>
          <Button size="sm" variant="outline" onClick={loadBatches} loading={loadingBatches}>
            <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
          </Button>
        </div>

        {batches.length === 0 ? (
          <EmptyState
            variant="document"
            title="Belum ada batch sertifikat massal"
            description="Buat batch baru dengan mengunggah CSV/XLSX daftar penerima untuk penerbitan sertifikat terverifikasi."
          />
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
            {batches.map((b) => (
              <div key={b.id} className="py-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#0284C7]">
                      {b.certTypeCode} · {b.batchCode} · {b.year}
                    </span>
                    <StatusIndicator status={b.status} />
                  </div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">{b.title}</p>
                  <p className="text-slate-500 tabular-nums">
                    Valid: <strong>{b.validRows}</strong> · Terbit: <strong>{b.issuedCount}</strong> · Gagal:{' '}
                    <strong>{b.failedCount}</strong> · Dibuat oleh {b.createdByName} (
                    {formatTanggalIndonesia(b.createdAt, true)})
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => openBatchDetail(b.id)}>
                    Lihat Baris ({b.validRows})
                  </Button>
                  {b.status === 'draft' && canCreateBatch && (
                    <Button
                      size="sm"
                      variant="primary"
                      loading={busyBatchId === b.id}
                      onClick={() => handleSubmitBatch(b.id)}
                    >
                      Ajukan Super Admin
                    </Button>
                  )}
                  {b.status === 'menunggu_persetujuan_super_admin' && canApproveBatch && (
                    <Button
                      size="sm"
                      variant="primary"
                      loading={busyBatchId === b.id}
                      onClick={() => handleApproveBatch(b.id)}
                    >
                      <Play className="w-3.5 h-3.5" /> Setujui &amp; Terbitkan Massal
                    </Button>
                  )}
                  {b.failedCount > 0 && canApproveBatch && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyBatchId === b.id}
                      onClick={() => handleRetryFailed(b.id)}
                    >
                      Ulangi Gagal ({b.failedCount})
                    </Button>
                  )}
                  {b.zipFileId && (
                    <a
                      href={apiUrl(`/api/doc-center/batches/${b.id}/download-zip`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" /> Unduh Arsip ZIP
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {detailModalOpen && selectedBatchDetail && (
        <Card className="p-5 space-y-4 border-sky-200 dark:border-sky-800/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Rincian Penerima Batch — {String(selectedBatchDetail.batch?.title || '')}
              </h3>
              <p className="text-xs text-slate-500">
                Total {selectedBatchDetail.items.length} baris penerima terdaftar pada batch ini.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setDetailModalOpen(false);
                setSelectedBatchDetail(null);
              }}
            >
              Tutup Rincian
            </Button>
          </div>
          <div className="overflow-x-auto max-h-[65vh]">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">#</th>
                  <th className="py-2 pr-3">Nama Penerima</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Nomor Sertifikat Resmi</th>
                  <th className="py-2">Verifikasi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {selectedBatchDetail.items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 pr-3 font-mono">{item.rowIndex}</td>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-white">
                      {item.recipientName}
                    </td>
                    <td className="py-2.5 pr-3">
                      <StatusIndicator status={item.status} />
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{item.assignedDocumentNumber || '-'}</td>
                    <td className="py-2.5">
                      {item.assignedVerificationId ? (
                        <button
                          type="button"
                          onClick={() => {
                            setDetailModalOpen(false);
                            onOpenVerify(item.assignedVerificationId!);
                          }}
                          className="inline-flex items-center gap-1 text-[#0284C7] font-mono font-semibold hover:underline"
                        >
                          {item.assignedVerificationId} <ExternalLink className="w-3 h-3" />
                        </button>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
