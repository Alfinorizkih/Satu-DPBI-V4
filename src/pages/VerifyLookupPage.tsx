import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  BookOpen,
  Camera,
  CameraOff,
  FileCheck2,
  FileSearch,
  FileText,
  HelpCircle,
  Lock,
  QrCode,
  Search,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet, apiUrl } from '../lib/api';
import { extractVerificationIdFromInput, toSafeDocumentSlug, validateVerifyQrContent } from '../lib/documentVerify';
import type { PublicVerifyApiResponse } from '../lib/types';
import { PublicFooter, PublicNavbar } from '../components/public/PublicChrome';
import { AlertBanner, Button, Card } from '../components/ui';
import { stashVerifyResult, VerifyHeroHeader } from '../components/verify/VerifyShared';

const SAMPLE_LOOKUPS = [
  { id: 'DPBI-VRF-2026-SK0001', label: 'SK Sah (Valid)' },
  { id: 'DPBI-VRF-2026-CRT001', label: 'Sertifikat Sah' },
  { id: 'DPBI-VRF-2026-PRO001', label: 'Proposal Disetujui' },
  { id: 'DPBI-VRF-2026-PND001', label: 'Belum Diterbitkan' },
  { id: 'DPBI-VRF-2026-REV001', label: 'Dicabut (Revoked)' },
];

export function VerifyLookupPage({ initialQuery }: { initialQuery?: string }) {
  const { user, isDemoMode, navigate, notify } = useAuth();
  const [queryInput, setQueryInput] = useState(initialQuery || '');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [hashChecking, setHashChecking] = useState(false);
  const [qrReading, setQrReading] = useState(false);
  const [qrScanNotice, setQrScanNotice] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameraDevices, setCameraDevices] = useState<{ deviceId: string; label: string }[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [activeUploadTab, setActiveUploadTab] = useState<'qr' | 'pdf' | 'docx'>('qr');

  const lookupInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const performLookupAndRedirect = useCallback(
    async (rawInput: string, source?: 'qr' | 'manual') => {
      const cleaned = extractVerificationIdFromInput(rawInput) || rawInput.trim();
      if (!cleaned) {
        setErrorMsg('Masukkan Nomor Dokumen Resmi, Token Verifikasi, atau tautan QR terlebih dahulu.');
        return;
      }
      setErrorMsg('');
      setLoading(true);
      try {
        const sourceQs = source === 'qr' ? '&source=qr' : '';
        const res = await apiGet<PublicVerifyApiResponse>(
          `/api/public/verify?q=${encodeURIComponent(cleaned)}${sourceQs}`
        );
        const route = stashVerifyResult(res, cleaned);
        stopCamera();
        navigate(route);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal menghubungi layanan verifikasi dokumen.');
      } finally {
        setLoading(false);
      }
    },
    [navigate, stopCamera]
  );

  useEffect(() => {
    if (initialQuery && initialQuery.trim()) {
      void performLookupAndRedirect(initialQuery, 'manual');
    }
  }, [initialQuery, performLookupAndRedirect]);

  const handleDecodedQrPayload = useCallback(
    async (rawQrText: string, sourceLabel: string) => {
      const check = validateVerifyQrContent(rawQrText, window.location.host);
      if (!check.allowed) {
        const invalidRes: PublicVerifyApiResponse = {
          status: 'tidak_ditemukan',
          verificationStatus: 'token_qr_tidak_valid',
          valid: false,
          found: false,
          title: 'Token QR Code Tidak Valid',
          statusDescription:
            check.reason || 'QR Code tidak memuat tautan atau token verifikasi resmi SATU DPBI.',
          verificationId: null,
          verifyUrl: null,
          canonicalSlug: 'token-qr-tidak-valid',
          suggestedRoute: '/verify/invalid/token-qr-tidak-valid',
          checkedInput: rawQrText.slice(0, 120),
          checkedAt: new Date().toISOString(),
          documentNumber: null,
          documentKindLabel: null,
          documentTitle: null,
          issuedAt: null,
          signedAt: null,
          revokedAt: null,
          revocationReasonPublic: null,
          expiresAt: null,
          signerName: null,
          signerTitle: null,
          signatureTrustLevel: null,
          signatureMethodLabel: null,
          unitOrRegion: null,
          integrityHashSha256: null,
          publicPdfAvailable: false,
          issuerOrganization: 'Duta Pelajar Berbudaya Indonesia (DPBI)',
        };
        const route = stashVerifyResult(invalidRes, 'token-qr-tidak-valid');
        notify('Token QR Code tidak valid untuk portal resmi SATU DPBI.', 'warning');
        navigate(route);
        return false;
      }
      setQrScanNotice(`${sourceLabel}: ${check.verificationId}`);
      await performLookupAndRedirect(check.verificationId, 'qr');
      return true;
    },
    [navigate, notify, performLookupAndRedirect]
  );

  const startCamera = useCallback(
    async (preferredDeviceId?: string) => {
      setCameraError('');
      setQrScanNotice('');
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'Peramban atau perangkat ini tidak menyediakan akses kamera. Gunakan unggah gambar QR atau masukkan nomor dokumen.'
        );
        return;
      }
      stopCamera();
      try {
        const videoConstraints: MediaTrackConstraints = preferredDeviceId
          ? { deviceId: { exact: preferredDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };

        const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
        streamRef.current = stream;
        setCameraActive(true);

        try {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          const cams = allDevices
            .filter((d) => d.kind === 'videoinput')
            .map((d, idx) => ({ deviceId: d.deviceId, label: d.label || `Kamera ${idx + 1}` }));
          setCameraDevices(cams);
          const activeTrackDevice = stream.getVideoTracks()[0]?.getSettings()?.deviceId;
          if (activeTrackDevice) setSelectedCameraId(activeTrackDevice);
          else if (cams[0] && !preferredDeviceId) setSelectedCameraId(cams[0].deviceId);
        } catch {
          // optional
        }

        const attachAndScan = async () => {
          const videoEl = videoRef.current;
          if (!videoEl || !streamRef.current) return;
          videoEl.srcObject = streamRef.current;
          try {
            await videoEl.play();
          } catch {
            // Safari fallback
          }
          const scanFrame = async () => {
            if (!streamRef.current || !videoRef.current) return;
            const v = videoRef.current;
            if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
              const canvas = scanCanvasRef.current || document.createElement('canvas');
              scanCanvasRef.current = canvas;
              const maxDim = 720;
              const scale = Math.min(1, maxDim / Math.max(v.videoWidth, v.videoHeight));
              const w = Math.max(1, Math.round(v.videoWidth * scale));
              const h = Math.max(1, Math.round(v.videoHeight * scale));
              if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
              }
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(v, 0, 0, w, h);
                const imgData = ctx.getImageData(0, 0, w, h);
                const decoded = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
                if (decoded?.data) {
                  stopCamera();
                  await handleDecodedQrPayload(decoded.data, 'QR kamera terbaca');
                  return;
                }
              }
            }
            if (streamRef.current) {
              scanTimerRef.current = window.setTimeout(() => void scanFrame(), 160);
            }
          };
          scanTimerRef.current = window.setTimeout(() => void scanFrame(), 220);
        };

        window.setTimeout(() => void attachAndScan(), 40);
      } catch (err) {
        stopCamera();
        const errName = err instanceof DOMException ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraError('Izin kamera ditolak. Gunakan unggah gambar QR atau masukkan nomor dokumen.');
        } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setCameraError('Kamera tidak terdeteksi pada perangkat ini.');
        } else {
          setCameraError('Kamera tidak dapat dimulai pada sesi ini.');
        }
      }
    },
    [handleDecodedQrPayload, stopCamera]
  );

  const handleDocumentIntegrityUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    expectedExt?: '.pdf' | '.docx'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    if (expectedExt && !lowerName.endsWith(expectedExt)) {
      notify(`Silakan unggah berkas berformat ${expectedExt.toUpperCase()} pada tab ini.`, 'error');
      return;
    }
    setHashChecking(true);
    setErrorMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (queryInput.trim()) fd.append('query', queryInput.trim());
      const res = await fetch(apiUrl('/api/public/verify/check-hash'), {
        method: 'POST',
        headers: { 'X-Requested-With': 'SATU-DPBI' },
        body: fd,
      });
      const json = (await res.json()) as PublicVerifyApiResponse & { error?: string };
      if (!res.ok) {
        const failedVerify: PublicVerifyApiResponse = {
          status: 'tidak_ditemukan',
          verificationStatus: 'file_tidak_dapat_diverifikasi',
          valid: false,
          found: false,
          title: 'Berkas Tidak Dapat Diverifikasi',
          statusDescription: json.error || 'Pemeriksaan berkas PDF/DOCX gagal diproses oleh sistem.',
          verificationId: null,
          verifyUrl: null,
          canonicalSlug: toSafeDocumentSlug(file.name),
          suggestedRoute: `/verify/invalid/${encodeURIComponent(toSafeDocumentSlug(file.name))}`,
          checkedInput: file.name,
          checkedAt: new Date().toISOString(),
          documentNumber: null,
          documentKindLabel: null,
          documentTitle: null,
          issuedAt: null,
          signedAt: null,
          revokedAt: null,
          revocationReasonPublic: null,
          expiresAt: null,
          signerName: null,
          signerTitle: null,
          signatureTrustLevel: null,
          signatureMethodLabel: null,
          unitOrRegion: null,
          integrityHashSha256: null,
          publicPdfAvailable: false,
          issuerOrganization: 'Duta Pelajar Berbudaya Indonesia (DPBI)',
        };
        const route = stashVerifyResult(failedVerify, file.name);
        navigate(route);
        return;
      }
      const route = stashVerifyResult(json, file.name);
      navigate(route);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memeriksa berkas PDF/DOCX.');
    } finally {
      setHashChecking(false);
    }
  };

  const handleQrImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQrReading(true);
    setQrScanNotice('');
    setCameraError('');
    let objectUrl: string | null = null;
    try {
      let rawVal = '';
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Gambar QR tidak dapat dibuka.'));
        el.src = objectUrl as string;
      });
      const maxDim = 1200;
      const w0 = img.naturalWidth || img.width || 480;
      const h0 = img.naturalHeight || img.height || 480;
      const scale = Math.min(1, maxDim / Math.max(w0, h0));
      const w = Math.max(1, Math.round(w0 * scale));
      const h = Math.max(1, Math.round(h0 * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const qrResult = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
        if (qrResult?.data) rawVal = qrResult.data.trim();
      }
      if (!rawVal) {
        setQrScanNotice('QR Code tidak terdeteksi pada gambar. Pastikan gambar jelas atau ketik nomor dokumen.');
        return;
      }
      await handleDecodedQrPayload(rawVal, 'QR gambar terbaca');
    } catch {
      setQrScanNotice('Tidak dapat membaca QR dari gambar ini. Masukkan nomor dokumen pada kolom pencarian.');
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setQrReading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />

      <main className="flex-1 pb-16" data-testid="verify-lookup-page">
        <VerifyHeroHeader
          title="Pusat Verifikasi Dokumen"
          subtitle="Periksa keabsahan dan status terkini Surat Keputusan, Surat Tugas, Proposal, serta Sertifikat resmi DPBI secara langsung terhadap registri pusat."
          actionSlot={
            user ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate('/pusat-dokumen')}
              >
                Kelola Pusat Dokumen
              </Button>
            ) : undefined
          }
        />

        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void performLookupAndRedirect(queryInput, 'manual');
            }}
            className="rounded-xl bg-white/90 dark:bg-[#111318]/90 backdrop-blur-md border border-slate-900/[0.08] dark:border-white/[0.10] p-3 sm:p-4 flex flex-col sm:flex-row gap-2.5 shadow-sm"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={lookupInputRef}
                type="text"
                aria-label="Masukkan nomor dokumen resmi, token verifikasi, atau tautan QR"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder="Contoh: 001/DPBI/PM-SOS/VIII/2026 atau DPBI-VRF-2026-SK0001"
                className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-lg bg-[#F8FAFC] dark:bg-white/[0.05] border border-slate-900/[0.10] dark:border-white/[0.12] text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0284C7]"
              />
            </div>
            <Button type="submit" size="lg" loading={loading} className="sm:px-6 min-h-[44px]">
              <ShieldCheck className="w-4 h-4" /> Verifikasi Dokumen
            </Button>
          </form>

          {isDemoMode && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569] dark:text-[#CBD5E1]">
              <span className="font-medium text-[#64748B] dark:text-[#94A3B8]">Uji cepat simulasi:</span>
              {SAMPLE_LOOKUPS.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => void performLookupAndRedirect(sample.id, 'manual')}
                  className="px-2.5 py-1.5 rounded-lg bg-white/85 dark:bg-white/[0.06] border border-slate-900/[0.10] dark:border-white/[0.12] hover:border-[#0284C7] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] transition-colors"
                >
                  {sample.label}
                </button>
              ))}
            </div>
          )}

          {errorMsg && (
            <AlertBanner tone="danger" title="Permintaan Verifikasi Gagal">
              {errorMsg}
            </AlertBanner>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 sm:p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] border border-sky-200 dark:border-sky-800/70 flex items-center justify-center shrink-0">
                  <QrCode className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Pindai QR Code atau Unggah Gambar QR
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Pemindaian berjalan lokal di perangkat Anda dan memvalidasi tautan resmi SATU DPBI.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {!cameraActive ? (
                  <Button type="button" size="sm" onClick={() => void startCamera(selectedCameraId || undefined)}>
                    <Camera className="w-4 h-4" /> Pindai QR Kamera
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="danger" onClick={stopCamera}>
                    <CameraOff className="w-4 h-4" /> Hentikan Kamera
                  </Button>
                )}

                <label className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0284C7] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer min-h-[36px]">
                  <Upload className="w-4 h-4 text-[#0284C7]" />
                  {qrReading ? 'Memindai QR...' : 'Unggah Gambar QR'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={handleQrImageUpload}
                    className="hidden"
                  />
                </label>
              </div>

              {cameraActive && (
                <div className="space-y-2">
                  {cameraDevices.length > 1 && (
                    <select
                      aria-label="Pilih kamera perangkat"
                      value={selectedCameraId}
                      onChange={(e) => {
                        setSelectedCameraId(e.target.value);
                        void startCamera(e.target.value);
                      }}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                    >
                      {cameraDevices.map((dev) => (
                        <option key={dev.deviceId} value={dev.deviceId}>
                          {dev.label}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-700 aspect-video max-h-60 w-full">
                    <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                  </div>
                </div>
              )}

              {cameraError && (
                <AlertBanner tone="danger" title="Kendala Kamera">
                  {cameraError}
                </AlertBanner>
              )}
              {qrScanNotice && (
                <AlertBanner tone="info" title="Status Pemindaian QR">
                  {qrScanNotice}
                </AlertBanner>
              )}
            </Card>

            <Card className="p-5 sm:p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] border border-sky-200 dark:border-sky-800/70 flex items-center justify-center shrink-0">
                  <FileSearch className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Verifikasi Lewat Unggah Berkas (PDF / DOCX)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Cocokkan sidik jari SHA-256 berkas PDF atau metadata naskah DOCX resmi.
                  </p>
                </div>
              </div>

              <div className="flex border-b border-slate-200 dark:border-slate-800 gap-4">
                {(
                  [
                    { id: 'pdf', label: 'Unggah PDF (.pdf)' },
                    { id: 'docx', label: 'Unggah DOCX (.docx)' },
                    { id: 'qr', label: 'Unggah Gambar QR' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveUploadTab(t.id)}
                    className={`pb-2 text-xs font-semibold border-b-2 -mb-px transition-colors ${
                      activeUploadTab === t.id
                        ? 'border-[#0284C7] text-[#0284C7] dark:text-sky-400'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {activeUploadTab === 'pdf' && (
                <label className="w-full inline-flex items-center justify-center gap-2 px-4 py-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0284C7] bg-slate-50/70 dark:bg-slate-900/50 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                  <FileCheck2 className="w-4 h-4 text-[#0284C7]" />
                  {hashChecking ? 'Memeriksa integritas PDF...' : 'Pilih & Verifikasi Berkas PDF (.pdf)'}
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) => handleDocumentIntegrityUpload(e, '.pdf')}
                    className="hidden"
                  />
                </label>
              )}

              {activeUploadTab === 'docx' && (
                <label className="w-full inline-flex items-center justify-center gap-2 px-4 py-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0284C7] bg-slate-50/70 dark:bg-slate-900/50 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                  <FileText className="w-4 h-4 text-[#0284C7]" />
                  {hashChecking ? 'Memeriksa struktur DOCX...' : 'Pilih & Verifikasi Berkas Word (.docx)'}
                  <input
                    type="file"
                    accept="application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx"
                    onChange={(e) => handleDocumentIntegrityUpload(e, '.docx')}
                    className="hidden"
                  />
                </label>
              )}

              {activeUploadTab === 'qr' && (
                <label className="w-full inline-flex items-center justify-center gap-2 px-4 py-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0284C7] bg-slate-50/70 dark:bg-slate-900/50 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                  <QrCode className="w-4 h-4 text-[#0284C7]" />
                  {qrReading ? 'Membaca gambar QR...' : 'Pilih Gambar QR Code (.png, .jpg, .svg)'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={handleQrImageUpload}
                    className="hidden"
                  />
                </label>
              )}
            </Card>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <Card className="p-5 sm:p-6 space-y-2.5">
              <div className="flex items-center gap-2 text-[#0284C7] dark:text-sky-400">
                <BookOpen className="w-4 h-4" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Petunjuk Verifikasi</h3>
              </div>
              <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 list-decimal pl-4 leading-relaxed">
                <li>Masukkan nomor dokumen lengkap atau token QR yang tertera pada lembar resmi.</li>
                <li>Anda akan diarahkan ke halaman hasil verifikasi valid atau tidak valid secara terpisah.</li>
                <li>Cocokkan nomor, judul, penandatangan, serta tanggal terbit pada layar dengan dokumen fisik.</li>
              </ol>
            </Card>

            <Card className="p-5 sm:p-6 space-y-2.5">
              <div className="flex items-center gap-2 text-[#0284C7] dark:text-sky-400">
                <Lock className="w-4 h-4" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Keamanan &amp; Zero-PII</h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Sistem memeriksa registri tanpa cache (<code className="font-mono text-[11px]">no-store</code>) sehingga status pencabutan langsung berlaku dan
                tidak menampilkan data pribadi sensitif pelajar.
              </p>
            </Card>

            <Card className="p-5 sm:p-6 space-y-3">
              <div className="flex items-center gap-2 text-[#0284C7] dark:text-sky-400">
                <HelpCircle className="w-4 h-4" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Butuh Bantuan?</h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Jika dokumen tidak ditemukan atau Anda memerlukan klarifikasi resmi, hubungi Sekretariat Nasional
                melalui Pusat Bantuan.
              </p>
              <Button variant="outline" size="sm" onClick={() => navigate('/bantuan')}>
                Buka Pusat Bantuan
              </Button>
            </Card>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
