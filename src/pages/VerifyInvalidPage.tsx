import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, HelpCircle, RotateCcw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet } from '../lib/api';
import { extractVerificationIdFromInput, toSafeDocumentSlug } from '../lib/documentVerify';
import { formatTanggalIndonesia } from '../lib/rbac';
import type { PublicVerifyApiResponse } from '../lib/types';
import { PublicFooter, PublicNavbar } from '../components/public/PublicChrome';
import { AlertBanner, Button, Card, LoadingSkeleton } from '../components/ui';
import {
  consumeStashedVerifyResult,
  type GranularStatusKey,
  resolveGranularStatus,
  stashVerifyResult,
  STATUS_PRESENTATION,
  VerifyHeroHeader,
} from '../components/verify/VerifyShared';

export function VerifyInvalidPage({ documentId }: { documentId: string }) {
  const { navigate } = useAuth();
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<PublicVerifyApiResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const loadRecord = useCallback(async () => {
    const clean = extractVerificationIdFromInput(documentId) || documentId.trim();
    if (!clean) {
      navigate('/verify');
      return;
    }
    const stashed = consumeStashedVerifyResult(clean);
    if (stashed) {
      if (stashed.valid && resolveGranularStatus(stashed) === 'valid') {
        const validRoute = stashVerifyResult(stashed, clean);
        navigate(validRoute);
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
      if (res.valid && granular === 'valid') {
        const validRoute = res.suggestedRoute || `/verify/valid/${encodeURIComponent(toSafeDocumentSlug(clean))}`;
        stashVerifyResult(res, clean);
        navigate(validRoute);
        return;
      }
      setResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghubungi registri verifikasi pusat.');
    } finally {
      setLoading(false);
    }
  }, [documentId, navigate]);

  useEffect(() => {
    void loadRecord();
  }, [loadRecord]);

  const granularStatus: GranularStatusKey = result ? resolveGranularStatus(result) : 'tidak_ditemukan';
  const presentation = STATUS_PRESENTATION[granularStatus] || STATUS_PRESENTATION.tidak_ditemukan;
  const Icon = presentation.Icon;

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />

      <main className="flex-1 pb-16" data-testid="verify-invalid-view">
        <VerifyHeroHeader
          title="Hasil Verifikasi: Dokumen Tidak Valid / Belum Berlaku"
          subtitle="Pemeriksaan real-time langsung terhadap registri pusat SATU DPBI."
          actionSlot={
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/verify')}
            >
              <ArrowLeft className="w-4 h-4" /> Pusat Verifikasi
            </Button>
          }
        />

        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 mt-6 space-y-6">
          {loading ? (
            <Card className="p-6">
              <LoadingSkeleton rows={4} />
            </Card>
          ) : errorMsg ? (
            <AlertBanner tone="danger" title="Gagal Memeriksa Dokumen">
              {errorMsg}
            </AlertBanner>
          ) : result ? (
            <>
              <div
                className={`rounded-xl border p-5 sm:p-6 flex flex-wrap items-start justify-between gap-4 ${
                  presentation.tone === 'danger'
                    ? 'border-rose-300 dark:border-rose-800 bg-rose-50/90 dark:bg-rose-950/35'
                    : presentation.tone === 'warning'
                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/35'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-100/90 dark:bg-slate-800/70'
                }`}
              >
                <div className="flex items-start gap-4 min-w-0">
                  <div
                    className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 text-white ${
                      presentation.tone === 'danger'
                        ? 'bg-rose-600'
                        : presentation.tone === 'warning'
                        ? 'bg-amber-600'
                        : 'bg-slate-700'
                    }`}
                  >
                    <Icon className="w-7 h-7" aria-hidden="true" />
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <p
                      className={`text-xs font-bold tracking-wider ${
                        presentation.tone === 'danger'
                          ? 'text-rose-700 dark:text-rose-300'
                          : presentation.tone === 'warning'
                          ? 'text-amber-800 dark:text-amber-300'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {presentation.badgeLabel}
                    </p>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                      {presentation.headline}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed max-w-2xl">
                      {result.statusDescription}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                <div className="lg:col-span-2 space-y-6">
                  <Card className="p-6 space-y-5">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white pb-3 border-b border-slate-200 dark:border-slate-800">
                      Ringkasan Hasil Pemeriksaan
                    </h3>

                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs sm:text-sm">
                      <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Masukan Diperiksa</dt>
                        <dd className="font-mono font-bold text-slate-900 dark:text-white mt-0.5 break-all">
                          {result.checkedInput || result.documentNumber || result.verificationId || documentId}
                        </dd>
                      </div>
                      <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Waktu Pemeriksaan Terakhir</dt>
                        <dd className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white mt-0.5">
                          {formatTanggalIndonesia(result.checkedAt || new Date().toISOString(), true)}
                        </dd>
                      </div>
                    </dl>

                    {(granularStatus === 'dicabut' ||
                      granularStatus === 'kedaluwarsa' ||
                      granularStatus === 'hash_tidak_cocok') &&
                      result.found && (
                        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
                          <p className="font-semibold text-slate-800 dark:text-slate-200">
                            Catatan Registri Publik (Zero-PII)
                          </p>
                          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <dt className="text-slate-500">Nomor Dokumen</dt>
                              <dd className="font-mono font-semibold text-slate-900 dark:text-white">
                                {result.documentNumber || '-'}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">Judul Dokumen</dt>
                              <dd className="font-semibold text-slate-900 dark:text-white">
                                {result.documentTitle || '-'}
                              </dd>
                            </div>
                            {result.revokedAt && (
                              <div>
                                <dt className="text-slate-500">Tanggal Pencabutan</dt>
                                <dd className="font-mono tabular-nums text-rose-700 dark:text-rose-300 font-semibold">
                                  {formatTanggalIndonesia(result.revokedAt, true)}
                                </dd>
                              </div>
                            )}
                            {result.expiresAt && (
                              <div>
                                <dt className="text-slate-500">Tanggal Berakhir</dt>
                                <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                  {formatTanggalIndonesia(result.expiresAt)}
                                </dd>
                              </div>
                            )}
                          </dl>
                          {granularStatus === 'dicabut' && (
                            <div
                              data-testid="verify-revoked-notice"
                              className="pt-2.5 border-t border-rose-200 dark:border-rose-800 space-y-2 bg-rose-50/70 dark:bg-rose-950/30 rounded-lg p-3"
                            >
                              <p className="text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                                DOKUMEN TELAH DICABUT / TIDAK BERLAKU
                              </p>
                              <p className="text-slate-800 dark:text-slate-100 font-medium">
                                Alasan Pencabutan: {result.revocationReasonPublic || 'Dicabut melalui keputusan pengesah resmi DPBI.'}
                              </p>
                              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                                Dokumen yang dicabut tetap tersimpan sebagai arsip audit organisasi, dan nomornya tidak pernah dipakai ulang untuk dokumen lain.
                              </p>
                              {result.replacedByVerificationId && (
                                <div className="pt-1 flex flex-wrap items-center gap-2">
                                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                                    Dokumen Pengganti Resmi: {result.replacedByNumber || result.replacedByVerificationId}
                                  </span>
                                  <Button
                                    size="sm"
                                    onClick={() =>
                                      navigate(
                                        `/verify/valid/${encodeURIComponent(
                                          toSafeDocumentSlug(result.replacedByNumber || result.replacedByVerificationId || '')
                                        )}`
                                      )
                                    }
                                  >
                                    Verifikasi Dokumen Pengganti
                                  </Button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                    {granularStatus === 'dihapus' && (
                      <div
                        data-testid="verify-deleted-notice"
                        className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 text-xs space-y-1"
                      >
                        <p className="font-bold text-rose-700 dark:text-rose-300 uppercase tracking-wider">
                          DOKUMEN DIHAPUS ATAU TIDAK TERSEDIA
                        </p>
                        <p className="text-slate-700 dark:text-slate-200">
                          Isi naskah, pratinjau berkas PDF, dan identitas penerima tidak ditampilkan karena dokumen telah ditarik atau dihapus dari registri aktif.
                        </p>
                      </div>
                    )}

                    <div className="space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Petunjuk Langkah Selanjutnya
                      </h4>
                      <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300 list-disc pl-5">
                        {presentation.nextSteps.map((step, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {step}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2.5">
                      <Button size="sm" onClick={() => navigate('/verify')}>
                        <RotateCcw className="w-3.5 h-3.5" /> Coba Nomor Lain
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => navigate('/bantuan')}>
                        <HelpCircle className="w-3.5 h-3.5" /> Hubungi Bantuan
                      </Button>
                    </div>
                  </Card>
                </div>

                <Card className="p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-[#0284C7]" /> Merasa Terjadi Kekeliruan?
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Jangan mengubah berkas dokumen secara manual. Mintalah klarifikasi resmi kepada unit penerbit atau Sekretariat Nasional DPBI melalui Pusat Bantuan.
                  </p>
                  <Button variant="outline" size="sm" className="w-full" onClick={() => navigate('/bantuan')}>
                    Buka Pusat Bantuan DPBI
                  </Button>
                </Card>
              </div>
            </>
          ) : null}
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
