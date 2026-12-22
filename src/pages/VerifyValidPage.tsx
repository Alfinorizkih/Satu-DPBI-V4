import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock, Copy, Download, Eye, FileCheck2, FileText, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet, apiUrl } from '../lib/api';
import { buildCanonicalVerifyPath, extractVerificationIdFromInput, toSafeDocumentSlug } from '../lib/documentVerify';
import { formatTanggalIndonesia } from '../lib/rbac';
import type { PublicVerifyApiResponse } from '../lib/types';
import { PublicFooter, PublicNavbar } from '../components/public/PublicChrome';
import { AlertBanner, Button, Card, LoadingSkeleton, Modal } from '../components/ui';
import {
  consumeStashedVerifyResult,
  resolveGranularStatus,
  stashVerifyResult,
  STATUS_PRESENTATION,
  VerifyHeroHeader,
} from '../components/verify/VerifyShared';

export function VerifyValidPage({ documentId }: { documentId: string }) {
  const { navigate, notify } = useAuth();
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<PublicVerifyApiResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [pdfPreviewTab, setPdfPreviewTab] = useState<'facsimile' | 'embed'>('facsimile');

  const loadRecord = useCallback(async () => {
    const clean = extractVerificationIdFromInput(documentId) || documentId.trim();
    if (!clean) {
      navigate('/verify');
      return;
    }
    const stashed = consumeStashedVerifyResult(clean);
    if (stashed) {
      if (!stashed.valid || resolveGranularStatus(stashed) !== 'valid') {
        const target = stashVerifyResult(stashed, clean);
        navigate(target);
        return;
      }
      setResult(stashed);
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const res = await apiGet<PublicVerifyApiResponse>(`/api/public/verify?q=${encodeURIComponent(clean)}`);
      const granular = resolveGranularStatus(res);
      if (!res.valid || granular !== 'valid') {
        const invalidRoute = res.suggestedRoute || `/verify/invalid/${encodeURIComponent(toSafeDocumentSlug(clean))}`;
        stashVerifyResult(res, clean);
        navigate(invalidRoute);
        return;
      }
      setResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengambil status dokumen dari registri pusat.');
    } finally {
      setLoading(false);
    }
  }, [documentId, navigate]);

  useEffect(() => {
    void loadRecord();
  }, [loadRecord]);

  const copyDocumentNumber = async () => {
    if (!result?.documentNumber) return;
    try {
      await navigator.clipboard.writeText(result.documentNumber);
      notify('Nomor dokumen resmi disalin ke clipboard.', 'success');
    } catch {
      notify('Salin nomor dokumen secara manual dari halaman ini.', 'info');
    }
  };

  const copyVerifyLink = async () => {
    if (!result) return;
    const slug =
      result.canonicalSlug || toSafeDocumentSlug(result.documentNumber || result.verificationId || documentId);
    const shareUrl = `${window.location.origin}${buildCanonicalVerifyPath('valid', slug)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      notify('Tautan verifikasi resmi disalin ke clipboard.', 'success');
    } catch {
      notify('Salin tautan secara manual dari bilah alamat.', 'info');
    }
  };

  const presentation = STATUS_PRESENTATION.valid;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
      <PublicNavbar />

      <main className="flex-1 pb-16" data-testid="verify-valid-view">
        <VerifyHeroHeader
          title="Hasil Verifikasi: Dokumen Sah & Aktif"
          subtitle="Pemeriksaan real-time langsung terhadap registri penerbitan resmi SATU DPBI tanpa cache status."
          actionSlot={
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/verify')}
              className="!bg-white/10 !border-white/25 !text-white hover:!bg-white/20"
            >
              <ArrowLeft className="w-4 h-4" /> Pusat Verifikasi
            </Button>
          }
        />

        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 mt-6 space-y-6">
          {loading ? (
            <Card className="p-6">
              <LoadingSkeleton rows={5} />
            </Card>
          ) : errorMsg ? (
            <AlertBanner tone="danger" title="Gagal Memuat Verifikasi">
              {errorMsg}
            </AlertBanner>
          ) : result ? (
            <>
              <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/90 dark:bg-emerald-950/40 p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-4 min-w-0">
                  <div className="w-12 h-12 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="text-xs font-bold tracking-wider text-emerald-700 dark:text-emerald-300">
                      {presentation.badgeLabel}
                    </p>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                      {result.title}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed max-w-2xl">
                      {result.statusDescription}
                    </p>
                  </div>
                </div>
                {result.publicPdfAvailable && result.pdfPreviewUrl && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="md"
                      onClick={() => {
                        setPdfPreviewTab('facsimile');
                        setPdfModalOpen(true);
                      }}
                    >
                      <Eye className="w-4 h-4" /> Lihat Dokumen
                    </Button>
                    <a
                      href={apiUrl(`${result.pdfPreviewUrl}?download=1`)}
                      download={`${(result.documentNumber || result.verificationId || 'dokumen-dpbi').replace(/[^a-zA-Z0-9._-]+/g, '_')}.pdf`}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0284C7] text-xs font-semibold text-slate-800 dark:text-slate-100 min-h-[40px]"
                    >
                      <Download className="w-4 h-4 text-[#0284C7]" /> Unduh PDF
                    </a>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                <div className="lg:col-span-2 space-y-6">
                  <Card className="p-6 space-y-4">
                    <div className="pb-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                        Identitas Verifikasi Resmi
                      </h3>
                      <span className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-bold">
                        VALID · TERDAFTAR
                      </span>
                    </div>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-xs sm:text-sm">
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Nomor Dokumen Resmi</dt>
                        <dd className="font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5 text-sm sm:text-base">
                          {result.documentNumber || '-'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Token Verifikasi</dt>
                        <dd className="font-mono font-semibold tabular-nums text-[#0284C7] dark:text-sky-400 mt-0.5 break-all">
                          {result.verificationId || '-'}
                        </dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Judul Dokumen</dt>
                        <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                          {result.documentTitle || '-'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Jenis Dokumen</dt>
                        <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.documentKindLabel || '-'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Unit / Wilayah Penerbit</dt>
                        <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.unitOrRegion || 'Nasional'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Instansi Penerbit</dt>
                        <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.issuerOrganization}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Pejabat Pengesah (Publik)</dt>
                        <dd className="font-medium text-slate-900 dark:text-white mt-0.5">
                          {result.signerName || '-'}
                          {result.signerTitle ? (
                            <span className="block text-xs text-slate-500 dark:text-slate-400">
                              {result.signerTitle}
                            </span>
                          ) : null}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Status Pengesahan</dt>
                        <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.signatureMethodLabel || 'TTE Internal SATU DPBI'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Tanggal Penerbitan (WIB)</dt>
                        <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.issuedAt ? formatTanggalIndonesia(result.issuedAt, true) : '-'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Waktu Pemeriksaan Terakhir (WIB)</dt>
                        <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200 mt-0.5">
                          {formatTanggalIndonesia(result.checkedAt || new Date().toISOString(), true)}
                        </dd>
                      </div>
                    </dl>

                    {result.signers && result.signers.length > 0 && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-bold text-slate-900 dark:text-white">
                            Rantai Penandatangan TTE Internal ({result.signers.length} Pejabat ·{' '}
                            {result.signingMode === 'parallel' ? 'Paralel' : 'Berurutan'})
                          </p>
                          <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 font-semibold">
                            Terverifikasi SHA-256
                          </span>
                        </div>
                        <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                          {result.signers.map((sig) => (
                            <div
                              key={`${sig.signerOrder}-${sig.signerName}`}
                              className="py-2 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 dark:text-white">
                                  #{sig.signerOrder} · {sig.signerName}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">{sig.signerTitle}</p>
                              </div>
                              <div className="text-right shrink-0">
                                <p
                                  className={`font-semibold text-[11px] ${
                                    sig.signingStatus === 'sudah_ttd'
                                      ? 'text-emerald-700 dark:text-emerald-300'
                                      : 'text-amber-700 dark:text-amber-300'
                                  }`}
                                >
                                  {sig.signingStatus === 'sudah_ttd' ? 'Sudah Ditandatangani' : 'Menunggu TTE'}
                                </p>
                                {sig.signedAt && (
                                  <p className="font-mono text-[10px] tabular-nums text-slate-500">
                                    {formatTanggalIndonesia(sig.signedAt, true)}
                                  </p>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 p-3.5 text-xs text-sky-900 dark:text-sky-100 space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-[#0284C7]" /> Ketentuan Keabsahan Real-Time
                      </p>
                      <p className="leading-relaxed">
                        Status valid ini hanya berlaku tepat pada saat pemeriksaan dilakukan ({formatTanggalIndonesia(result.checkedAt || new Date().toISOString(), true)}). Apabila dokumen dicabut di kemudian hari, hasil pemeriksaan berikutnya langsung memperbarui statusnya.
                      </p>
                      <p className="text-[11px] text-sky-800/90 dark:text-sky-200/80 pt-1">
                        {result.psreDisclaimer ||
                          'Catatan: Verifikasi ini memeriksa keabsahan TTE Internal & QR Organisasi SATU DPBI (bukan sertifikat PSrE tersertifikasi Komdigi/BSrE eksternal).'}
                      </p>
                    </div>
                  </Card>

                  <Card className="p-6 space-y-4">
                    <div className="pb-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[#0284C7]" /> Integritas Kriptografis &amp; Berkas
                      </h3>
                      <span className="text-xs font-mono tabular-nums text-slate-500">
                        Versi v{result.documentVersion || 1}
                      </span>
                    </div>
                    {result.integrityHashSha256 && (
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-4 space-y-1 text-xs">
                        <p className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-[#0284C7]" /> Sidik Jari Integritas SHA-256
                        </p>
                        <p className="font-mono tabular-nums text-[11px] break-all text-slate-600 dark:text-slate-300">
                          {result.integrityHashSha256}
                        </p>
                      </div>
                    )}
                    {result.statusHistory && result.statusHistory.length > 0 && (
                      <div className="space-y-2 text-xs">
                        <p className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-[#0284C7]" /> Riwayat Penerbitan Publik
                        </p>
                        <ol className="space-y-1.5 border-l-2 border-sky-200 dark:border-sky-800 pl-3.5">
                          {result.statusHistory.map((item, idx) => (
                            <li key={`${item.occurredAt}-${idx}`} className="flex flex-wrap justify-between gap-2">
                              <span className="font-medium text-slate-800 dark:text-slate-200">{item.label}</span>
                              <span className="font-mono text-[11px] tabular-nums text-slate-500">
                                {formatTanggalIndonesia(item.occurredAt, true)}
                              </span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
                      {result.documentNumber && (
                        <Button variant="outline" size="sm" onClick={copyDocumentNumber}>
                          <Copy className="w-3.5 h-3.5" /> Salin Nomor
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={copyVerifyLink}>
                        <Copy className="w-3.5 h-3.5" /> Salin Tautan Verifikasi
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => navigate('/verify')}>
                        <ArrowLeft className="w-3.5 h-3.5" /> Periksa Dokumen Lain
                      </Button>
                    </div>
                  </Card>
                </div>

                <div className="space-y-4">
                  <Card className="p-6 flex flex-col items-center text-center gap-4">
                    {result.qrSvgUrl && (
                      <div className="p-3 rounded-xl bg-white border border-slate-200 shadow-xs">
                        <img
                          src={apiUrl(result.qrSvgUrl)}
                          alt={`QR Verifikasi ${result.documentNumber || result.verificationId}`}
                          referrerPolicy="no-referrer"
                          className="w-44 h-44 object-contain"
                        />
                      </div>
                    )}
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        QR Verifikasi Resmi SATU DPBI
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Halaman publik ini dilindungi Zero-PII (tidak mengekspos NIK, email pribadi, atau nomor telepon).
                      </p>
                    </div>
                    {(result.qrPngUrl || result.qrSvgUrl) && (
                      <div className="flex flex-wrap justify-center gap-2">
                        {result.qrPngUrl && (
                          <a
                            href={apiUrl(`${result.qrPngUrl}?download=1`)}
                            download={`qr-${(result.verificationId || 'dpbi').replace(/[^a-zA-Z0-9._-]+/g, '_')}.png`}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0284C7] text-[11px] font-semibold"
                          >
                            <Download className="w-3 h-3 text-[#0284C7]" /> QR PNG
                          </a>
                        )}
                        {result.qrSvgUrl && (
                          <a
                            href={apiUrl(`${result.qrSvgUrl}?download=1`)}
                            download={`qr-${(result.verificationId || 'dpbi').replace(/[^a-zA-Z0-9._-]+/g, '_')}.svg`}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0284C7] text-[11px] font-semibold"
                          >
                            <Download className="w-3 h-3 text-[#0284C7]" /> QR SVG
                          </a>
                        )}
                      </div>
                    )}
                  </Card>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </main>

      <Modal
        open={pdfModalOpen}
        onClose={() => setPdfModalOpen(false)}
        title={`Pratinjau Dokumen Resmi — ${result?.documentNumber || result?.verificationId || ''}`}
        subtitle={result?.documentTitle || undefined}
        maxWidth="max-w-4xl"
      >
        {result?.pdfPreviewUrl ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
              <div className="flex gap-4">
                <button
                  type="button"
                  onClick={() => setPdfPreviewTab('facsimile')}
                  className={`pb-2 text-xs font-semibold border-b-2 -mb-[9px] ${
                    pdfPreviewTab === 'facsimile' ? 'border-[#0284C7] text-[#0284C7]' : 'border-transparent text-slate-500'
                  }`}
                >
                  Salinan Ringkas Terverifikasi
                </button>
                <button
                  type="button"
                  onClick={() => setPdfPreviewTab('embed')}
                  className={`pb-2 text-xs font-semibold border-b-2 -mb-[9px] ${
                    pdfPreviewTab === 'embed' ? 'border-[#0284C7] text-[#0284C7]' : 'border-transparent text-slate-500'
                  }`}
                >
                  Penampil PDF Bawaan Browser
                </button>
              </div>
              <a
                href={apiUrl(`${result.pdfPreviewUrl}?download=1`)}
                download={`${(result.documentNumber || result.verificationId || 'dokumen-resmi').replace(/[^a-zA-Z0-9._-]+/g, '_')}.pdf`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" /> Unduh PDF Resmi
              </a>
            </div>
            {pdfPreviewTab === 'facsimile' ? (
              <div className="rounded-xl border border-slate-300 bg-white text-slate-900 p-6 space-y-5 max-h-[60vh] overflow-y-auto">
                <div className="flex items-center justify-between border-b-2 border-slate-800 pb-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#0284C7]">{result.issuerOrganization}</p>
                    <h3 className="font-display text-base font-bold">{result.documentKindLabel || 'Dokumen Resmi'}</h3>
                    <p className="text-xs font-mono text-slate-600">{result.documentNumber || '-'}</p>
                  </div>
                  <FileCheck2 className="w-6 h-6 text-emerald-600" />
                </div>
                <p className="text-sm font-bold">{result.documentTitle || result.title}</p>
                <div className="text-xs text-slate-600 space-y-1">
                  <p>Unit Penerbit: {result.unitOrRegion || 'Nasional'}</p>
                  <p>Pengesah: {result.signerName || '-'} ({result.signerTitle || '-'})</p>
                  {result.integrityHashSha256 && <p className="font-mono text-[10px] break-all">SHA-256: {result.integrityHashSha256}</p>}
                </div>
              </div>
            ) : (
              <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 h-[60vh]">
                <iframe title="Pratinjau PDF" src={apiUrl(result.pdfPreviewUrl)} className="w-full h-full border-0" />
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500">Pratinjau PDF publik tidak tersedia.</p>
        )}
      </Modal>

      <PublicFooter />
    </div>
  );
}
