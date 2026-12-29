import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileCheck2,
  FileSearch,
  FileText,
  FileWarning,
  HelpCircle,
  Lock,
  QrCode,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet, apiUrl } from '../lib/api';
import {
  buildCanonicalVerifyPath,
  extractVerificationIdFromInput,
  toSafeDocumentSlug,
  validateVerifyQrContent,
} from '../lib/documentVerify';
import { formatTanggalIndonesia } from '../lib/rbac';
import type { PublicVerifyApiResponse } from '../lib/types';
import { PublicFooter, PublicNavbar } from '../components/public/PublicChrome';
import { AlertBanner, Button, Card, Modal } from '../components/ui';

type VerifyPageMode = 'lookup' | 'valid' | 'invalid' | 'terverifikasi';

interface VerifyPublicPageProps {
  initialId?: string;
  initialMode?: VerifyPageMode;
}

type GranularStatusKey = NonNullable<PublicVerifyApiResponse['verificationStatus']>;

interface StatusPresentation {
  tone: 'success' | 'danger' | 'warning' | 'neutral';
  badgeLabel: string;
  headline: string;
  nextSteps: string[];
  Icon: React.ComponentType<{ className?: string }>;
}

const STATUS_PRESENTATION: Record<GranularStatusKey, StatusPresentation> = {
  valid: {
    tone: 'success',
    badgeLabel: 'STATUS: VALID & TERDAFTAR RESMI',
    headline: 'Dokumen Resmi Sah & Aktif',
    nextSteps: [
      'Dokumen ini tercatat sah dalam registri dokumen resmi SATU DPBI dan tidak sedang dicabut.',
      'Pastikan nomor dokumen, judul, nama pejabat pengesah, dan tautan QR pada lembar cetak sama dengan data di bawah.',
    ],
    Icon: CheckCircle2,
  },
  dicabut: {
    tone: 'danger',
    badgeLabel: 'STATUS: DICABUT',
    headline: 'Keabsahan Dokumen Telah Dicabut',
    nextSteps: [
      'Dokumen ini pernah diterbitkan oleh organisasi, namun masa berlakunya telah dicabut secara resmi dan tidak lagi berlaku.',
      'Hubungi unit penerbit atau Sekretariat Nasional DPBI untuk memperoleh dokumen pengganti yang aktif.',
    ],
    Icon: XCircle,
  },
  kedaluwarsa: {
    tone: 'warning',
    badgeLabel: 'STATUS: KEDALUWARSA',
    headline: 'Masa Berlaku Dokumen Telah Berakhir',
    nextSteps: [
      'Dokumen ini terdaftar di arsip organisasi, tetapi tanggal berlakunya telah melewati batas akhir administratif.',
      'Ajukan pembaruan atau penerbitan ulang melalui pengelola program atau Sekretariat Wilayah/Nasional DPBI.',
    ],
    Icon: Clock,
  },
  menunggu_persetujuan: {
    tone: 'warning',
    badgeLabel: 'STATUS: MENUNGGU PERSETUJUAN',
    headline: 'Dokumen Masih Dalam Proses Pengesahan',
    nextSteps: [
      'Pengajuan dokumen sudah tercatat, tetapi masih menunggu persetujuan pejabat berwenang sehingga belum berstatus resmi.',
      'Lakukan pemeriksaan ulang setelah penerbitan resmi diselesaikan.',
    ],
    Icon: Clock,
  },
  belum_diterbitkan: {
    tone: 'warning',
    badgeLabel: 'STATUS: BELUM DITERBITKAN',
    headline: 'Dokumen Masih Berupa Draf Internal',
    nextSteps: [
      'Dokumen masih dalam tahap penyusunan atau persiapan administrasi internal dan belum menjadi dokumen resmi DPBI.',
      'Dokumen baru akan memiliki nomor resmi dan QR sah setelah disetujui serta diterbitkan.',
    ],
    Icon: FileWarning,
  },
  perlu_revisi: {
    tone: 'warning',
    badgeLabel: 'STATUS: MEMERLUKAN REVISI',
    headline: 'Dokumen Dikembalikan untuk Perbaikan',
    nextSteps: [
      'Naskah dokumen dikembalikan ke pengaju untuk perbaikan administratif sehingga belum diterbitkan secara resmi.',
      'Tunggu pengajuan ulang disetujui sebelum menggunakan dokumen tersebut untuk kepentingan eksternal.',
    ],
    Icon: AlertTriangle,
  },
  ditolak: {
    tone: 'danger',
    badgeLabel: 'STATUS: DITOLAK',
    headline: 'Pengajuan Dokumen Tidak Disetujui',
    nextSteps: [
      'Pengajuan dokumen ini ditolak pada tahap peninjauan sehingga tidak berlaku sebagai dokumen resmi DPBI.',
      'Konfirmasi kembali kepada pengirim atau penyelenggara kegiatan terkait dokumen resmi yang menggantikannya.',
    ],
    Icon: XCircle,
  },
  perlu_pemeriksaan_manual: {
    tone: 'warning',
    badgeLabel: 'STATUS: PERLU PEMERIKSAAN MANUAL',
    headline: 'Dokumen Memerlukan Pemeriksaan Manual',
    nextSteps: [
      'Berkas atau pengajuan memerlukan verifikasi manual oleh petugas (misalnya PDF hasil pindaian gambar tanpa teks digital).',
      'Masukkan nomor dokumen secara manual pada kolom verifikasi atau hubungi Pusat Bantuan SATU DPBI.',
    ],
    Icon: FileSearch,
  },
  token_qr_tidak_valid: {
    tone: 'danger',
    badgeLabel: 'STATUS: TOKEN QR TIDAK VALID',
    headline: 'Token atau Tautan QR Code Tidak Diakui',
    nextSteps: [
      'QR Code yang dipindai tidak memuat token resmi SATU DPBI atau mengarah ke domain di luar satu.dutapelajarberbudaya.web.id.',
      'Hindari membuka tautan mencurigakan dan periksa keaslian dokumen langsung menggunakan nomor resmi pada halaman ini.',
    ],
    Icon: ShieldAlert,
  },
  file_tidak_dapat_diverifikasi: {
    tone: 'danger',
    badgeLabel: 'STATUS: BERKAS TIDAK DAPAT DIVERIFIKASI',
    headline: 'Berkas Tidak Dapat Dibaca oleh Sistem',
    nextSteps: [
      'Berkas PDF/DOCX yang diunggah rusak, terenkripsi kata sandi, atau tidak memenuhi standar struktur dokumen resmi.',
      'Coba unggah ulang salinan PDF asli yang tidak dikunci atau lakukan pengecekan menggunakan nomor dokumen.',
    ],
    Icon: FileWarning,
  },
  hash_tidak_cocok: {
    tone: 'warning',
    badgeLabel: 'STATUS: INTEGRITAS BERKAS BERBEDA',
    headline: 'Sidik Jari Digital Berkas PDF Tidak Cocok',
    nextSteps: [
      'Nomor dokumen terdaftar, tetapi nilai SHA-256 berkas PDF yang diunggah berbeda dari arsip final di server SATU DPBI.',
      'Perbedaan hash dapat terjadi karena pemindaian (scan), pencetakan ulang, atau kompresi PDF. Cocokkan isi naskah dengan pratinjau resmi atau hubungi penerbit jika ada perubahan isi.',
    ],
    Icon: ShieldAlert,
  },
  tidak_ditemukan: {
    tone: 'neutral',
    badgeLabel: 'STATUS: TIDAK DITEMUKAN',
    headline: 'Nomor atau Token Tidak Terdaftar di Registri',
    nextSteps: [
      'Periksa kembali penulisan nomor dokumen, garis miring (/), angka romawi bulan, serta tahun penerbitan.',
      'Apabila dokumen berasal dari arsip sebelum migrasi digital atau Anda menduga kekeliruan pencatatan, hubungi Sekretariat Nasional DPBI.',
    ],
    Icon: ShieldAlert,
  },
  dihapus: {
    tone: 'neutral',
    badgeLabel: 'STATUS: DIHAPUS / TIDAK TERSEDIA',
    headline: 'Dokumen Dihapus atau Tidak Tersedia',
    nextSteps: [
      'Dokumen ini telah dipindahkan ke Tempat Sampah atau dihapus secara permanen oleh administrator berwenang dan tidak tersedia untuk verifikasi publik.',
      'Hubungi unit penerbit atau Sekretariat Nasional DPBI apabila Anda memerlukan dokumen pengganti yang sah.',
    ],
    Icon: ShieldAlert,
  },
};

const SAMPLE_LOOKUPS = [
  { id: 'DPBI-VRF-2026-SK0001', label: 'SK Sah (Valid)' },
  { id: 'DPBI-VRF-2026-CRT001', label: 'Sertifikat Sah' },
  { id: 'DPBI-VRF-2026-PRO001', label: 'Proposal Disetujui' },
  { id: 'DPBI-VRF-2026-PND001', label: 'Belum Diterbitkan' },
  { id: 'DPBI-VRF-2026-REV001', label: 'Dicabut (Revoked)' },
];

function resolveGranularStatus(res: PublicVerifyApiResponse): GranularStatusKey {
  if (res.verificationStatus && res.verificationStatus in STATUS_PRESENTATION) {
    return res.verificationStatus;
  }
  if (res.status === 'valid') return 'valid';
  if (res.status === 'dicabut') return 'dicabut';
  if (res.status === 'dihapus') return 'dihapus';
  if (res.status === 'kedaluwarsa') return 'kedaluwarsa';
  if (res.status === 'hash_mismatch') return 'hash_tidak_cocok';
  if (res.status === 'belum_resmi') return 'menunggu_persetujuan';
  return 'tidak_ditemukan';
}

export function VerifyPublicPage({ initialId, initialMode = 'lookup' }: VerifyPublicPageProps) {
  const { user, isDemoMode, navigate, notify } = useAuth();
  const [queryInput, setQueryInput] = useState(initialId || '');
  const [loading, setLoading] = useState(Boolean(initialId && initialId.trim()));
  const [result, setResult] = useState<PublicVerifyApiResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [hashChecking, setHashChecking] = useState(false);
  const [qrReading, setQrReading] = useState(false);
  const [qrScanNotice, setQrScanNotice] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameraDevices, setCameraDevices] = useState<{ deviceId: string; label: string }[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [pdfPreviewTab, setPdfPreviewTab] = useState<'facsimile' | 'embed'>('facsimile');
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
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const syncCanonicalUrl = useCallback(
    (res: PublicVerifyApiResponse, fallbackQuery?: string) => {
      const granular = resolveGranularStatus(res);
      const idForSlug =
        res.canonicalSlug ||
        toSafeDocumentSlug(res.documentNumber || res.verificationId || fallbackQuery || 'dokumen');
      const targetPath = res.suggestedRoute || buildCanonicalVerifyPath(granular, idForSlug);
      if (window.location.pathname !== targetPath) {
        window.history.replaceState(null, '', targetPath);
      }
    },
    []
  );

  const performLookup = useCallback(
    async (rawInput: string, options?: { updateUrl?: boolean; source?: 'qr' | 'manual' }) => {
      const trimmed = rawInput.trim();
      if (!trimmed) {
        setErrorMsg('Masukkan Nomor Dokumen Resmi, ID Verifikasi, atau tautan QR terlebih dahulu.');
        return;
      }
      setErrorMsg('');
      setLoading(true);
      try {
        const sourceQs = options?.source === 'qr' ? '&source=qr' : '';
        const res = await apiGet<PublicVerifyApiResponse>(
          `/api/public/verify?q=${encodeURIComponent(trimmed)}${sourceQs}`
        );
        setResult(res);
        if (options?.updateUrl !== false) {
          syncCanonicalUrl(res, trimmed);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal menghubungi layanan verifikasi dokumen.');
      } finally {
        setLoading(false);
      }
    },
    [syncCanonicalUrl]
  );

  useEffect(() => {
    if (initialId && initialId.trim()) {
      const cleaned = extractVerificationIdFromInput(initialId);
      setQueryInput(cleaned || initialId);
      void performLookup(cleaned || initialId, { updateUrl: true });
    } else {
      setResult(null);
      setLoading(false);
    }
  }, [initialId, initialMode, performLookup]);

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
        setQrScanNotice(invalidRes.statusDescription);
        setResult(invalidRes);
        syncCanonicalUrl(invalidRes, 'token-qr-tidak-valid');
        notify('Token QR Code tidak valid untuk portal resmi SATU DPBI.', 'warning');
        return false;
      }
      setQueryInput(check.verificationId);
      setQrScanNotice(`${sourceLabel}: ${check.verificationId}`);
      await performLookup(check.verificationId, { updateUrl: true, source: 'qr' });
      return true;
    },
    [notify, performLookup, syncCanonicalUrl]
  );

  const startCamera = useCallback(
    async (preferredDeviceId?: string) => {
      setCameraError('');
      setQrScanNotice('');
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'Peramban atau perangkat ini tidak menyediakan akses kamera. Gunakan unggah gambar QR atau masukkan nomor dokumen secara manual.'
        );
        return;
      }
      stopCamera();
      try {
        const videoConstraints: MediaTrackConstraints = preferredDeviceId
          ? { deviceId: { exact: preferredDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
        streamRef.current = stream;
        setCameraActive(true);

        try {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          const cams = allDevices
            .filter((d) => d.kind === 'videoinput')
            .map((d, idx) => ({
              deviceId: d.deviceId,
              label: d.label || `Kamera ${idx + 1}`,
            }));
          setCameraDevices(cams);
          const activeTrackDevice = stream.getVideoTracks()[0]?.getSettings()?.deviceId;
          if (activeTrackDevice) {
            setSelectedCameraId(activeTrackDevice);
          } else if (cams[0] && !preferredDeviceId) {
            setSelectedCameraId(cams[0].deviceId);
          }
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
            // Safari autoplay fallback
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
              scanTimerRef.current = window.setTimeout(() => {
                void scanFrame();
              }, 160);
            }
          };

          scanTimerRef.current = window.setTimeout(() => {
            void scanFrame();
          }, 220);
        };

        window.setTimeout(() => {
          void attachAndScan();
        }, 40);
      } catch (err) {
        stopCamera();
        const errName = err instanceof DOMException ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraError(
            'Izin kamera ditolak oleh pengguna. Izinkan akses kamera pada pengaturan peramban atau gunakan unggah gambar QR.'
          );
        } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setCameraError(
            'Kamera tidak terdeteksi pada perangkat ini. Silakan unggah gambar QR Code atau masukkan nomor dokumen.'
          );
        } else {
          setCameraError(
            'Kamera tidak dapat dimulai pada sesi ini. Gunakan unggah gambar QR Code atau masukkan nomor dokumen.'
          );
        }
      }
    },
    [handleDecodedQrPayload, stopCamera]
  );

  const handleSubmitLookup = (e: React.FormEvent) => {
    e.preventDefault();
    void performLookup(queryInput, { updateUrl: true });
  };

  const handleResetToVerifyHome = (focusInput = true) => {
    stopCamera();
    setResult(null);
    setErrorMsg('');
    setQrScanNotice('');
    setCameraError('');
    setQueryInput('');
    if (window.location.pathname !== '/verify') {
      window.history.replaceState(null, '', '/verify');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (focusInput) {
      window.setTimeout(() => lookupInputRef.current?.focus(), 80);
    }
  };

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
    if (!lowerName.endsWith('.pdf') && !lowerName.endsWith('.docx')) {
      notify('Unggah berkas dengan format .pdf atau .docx untuk pemeriksaan verifikasi.', 'error');
      return;
    }
    setHashChecking(true);
    setErrorMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (queryInput.trim()) {
        fd.append('query', queryInput.trim());
      }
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
        setResult(failedVerify);
        syncCanonicalUrl(failedVerify, file.name);
        notify(failedVerify.statusDescription, 'warning');
        return;
      }
      setResult(json);
      syncCanonicalUrl(json, file.name);
      const granular = resolveGranularStatus(json);
      if (granular === 'valid' && json.hashMatchesUploadedFile) {
        notify('Berkas cocok 100% dengan arsip resmi di server SATU DPBI.', 'success');
      } else if (granular === 'valid' && json.matchedArtifactType === 'metadata_only') {
        notify('Dokumen terdaftar sah berdasarkan metadata naskah.', 'info');
      } else {
        notify(json.title, 'info');
      }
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
        if (qrResult?.data) {
          rawVal = qrResult.data.trim();
        }
      }

      if (!rawVal) {
        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts?: { formats?: string[] }) => {
              detect: (src: ImageBitmap) => Promise<{ rawValue?: string }[]>;
            };
          }
        ).BarcodeDetector;
        if (DetectorCtor) {
          const bitmap = await createImageBitmap(file);
          const detector = new DetectorCtor({ formats: ['qr_code'] });
          const codes = await detector.detect(bitmap);
          bitmap.close?.();
          rawVal = codes.find((c) => c.rawValue)?.rawValue?.trim() || '';
        }
      }

      if (!rawVal) {
        setQrScanNotice(
          'QR Code tidak terdeteksi pada gambar. Pastikan QR terlihat jelas atau ketik nomor dokumen secara manual.'
        );
        return;
      }

      await handleDecodedQrPayload(rawVal, 'QR gambar terbaca');
    } catch {
      setQrScanNotice(
        'Tidak dapat membaca QR dari gambar ini. Silakan unggah gambar QR yang jelas atau masukkan nomor dokumen pada kolom pencarian.'
      );
    } finally {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      setQrReading(false);
    }
  };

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
    const granular = resolveGranularStatus(result);
    const slug =
      result.canonicalSlug ||
      toSafeDocumentSlug(result.documentNumber || result.verificationId || queryInput || 'dokumen');
    const canonicalPath = buildCanonicalVerifyPath(granular, slug);
    const shareUrl = `${window.location.origin}${canonicalPath}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      notify('Tautan verifikasi resmi disalin ke clipboard.', 'success');
    } catch {
      notify('Salin tautan secara manual dari bilah alamat.', 'info');
    }
  };

  const granularStatus: GranularStatusKey | null = result ? resolveGranularStatus(result) : null;
  const presentation = granularStatus ? STATUS_PRESENTATION[granularStatus] : null;
  const isResultPage = Boolean(result && granularStatus);
  const isValidResult = granularStatus === 'valid' && Boolean(result?.valid);

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />

      <main className="flex-1 pb-16">
        {/* Institutional Glass Sub-Header */}
        <section className="bg-[#F8FAFC]/90 dark:bg-[#111318]/90 backdrop-blur-md text-[#0F172A] dark:text-[#F8FAFC] border-b border-slate-900/[0.08] dark:border-white/[0.08]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-9 sm:py-12 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2.5 max-w-3xl">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/assets/optimized/logotp_bf31c116.webp"
                    alt="Lambang DPBI"
                    width={32}
                    height={32}
                    decoding="async"
                    className="w-8 h-8 object-contain rounded-lg bg-white p-1 border border-slate-900/[0.08] dark:border-white/[0.14]"
                  />
                  <p className="text-xs font-semibold tracking-wide text-[#0284C7] dark:text-sky-400">
                    Duta Pelajar Berbudaya Indonesia · Portal Verifikasi Resmi
                  </p>
                </div>
                <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] [text-wrap:balance]">
                  Pusat Verifikasi Dokumen
                </h1>
                <p className="text-sm text-[#475569] dark:text-[#CBD5E1] leading-relaxed max-w-2xl">
                  Periksa keabsahan dan status terbaru Surat Keputusan, Surat Tugas, Proposal, serta Sertifikat resmi
                  DPBI secara langsung terhadap registri penerbitan pusat.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isResultPage && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleResetToVerifyHome(true)}
                  >
                    <ArrowLeft className="w-4 h-4" /> Pusat Verifikasi
                  </Button>
                )}
                {user && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigate('/pusat-dokumen')}
                  >
                    Kelola Pusat Dokumen
                  </Button>
                )}
              </div>
            </div>

            {/* Primary Search Form — Focus on /verify home or quick re-verify */}
            <form
              onSubmit={handleSubmitLookup}
              className="rounded-xl bg-white/90 dark:bg-[#111318]/90 backdrop-blur-md border border-slate-900/[0.08] dark:border-white/[0.10] p-2.5 sm:p-3 flex flex-col sm:flex-row gap-2.5 shadow-sm"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={lookupInputRef}
                  type="text"
                  aria-label="Masukkan nomor dokumen resmi, token verifikasi, atau tautan QR"
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  placeholder="Contoh: 001/DPBI/PM-SOS/VIII/2026 atau dpbi-doc-..."
                  className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-lg bg-[#F8FAFC] dark:bg-white/[0.05] border border-slate-900/[0.10] dark:border-white/[0.12] text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0284C7]"
                />
              </div>
              <Button type="submit" size="lg" loading={loading} className="sm:px-6 min-h-[44px]">
                <ShieldCheck className="w-4 h-4" /> Verifikasi Dokumen
              </Button>
            </form>

            {isDemoMode && !isResultPage && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569] dark:text-[#CBD5E1]">
                <span className="text-[#64748B] dark:text-[#94A3B8] font-medium">Uji cepat simulasi:</span>
                {SAMPLE_LOOKUPS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => {
                      setQueryInput(sample.id);
                      void performLookup(sample.id, { updateUrl: true });
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/85 dark:bg-white/[0.06] hover:border-[#0284C7] border border-slate-900/[0.10] dark:border-white/[0.12] text-[#0F172A] dark:text-[#F8FAFC] transition-colors font-medium whitespace-nowrap"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 mt-6 space-y-6">
          {errorMsg && (
            <AlertBanner tone="danger" title="Permintaan Verifikasi Gagal">
              {errorMsg}
            </AlertBanner>
          )}

          {loading && !result && (
            <Card className="p-8 text-center space-y-3">
              <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] mx-auto flex items-center justify-center animate-pulse">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Memeriksa status langsung ke registri resmi SATU DPBI...
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sistem selalu memvalidasi status penerbitan, pencabutan, dan masa berlaku terkini tanpa cache lama.
              </p>
            </Card>
          )}

          {/* =================================================================
              VIEW 1: VALID RESULT (/verify/valid/:id-dokumen)
             ================================================================= */}
          {isResultPage && isValidResult && result && presentation && (
            <div className="space-y-6" data-testid="verify-valid-view">
              {/* Banner Status VALID */}
              <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/90 dark:bg-emerald-950/40 p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-4 min-w-0">
                  <div className="w-12 h-12 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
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
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0284C7] text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors min-h-[40px]"
                    >
                      <Download className="w-4 h-4 text-[#0284C7]" /> Unduh Dokumen
                    </a>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                {/* Left 2 cols: Identitas Verifikasi + Bagian Dokumen + Informasi Tambahan */}
                <div className="lg:col-span-2 space-y-6">
                  {/* Bagian 1: Identitas Verifikasi */}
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
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Referensi / Token Verifikasi</dt>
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
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Kategori Administrasi</dt>
                        <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.administrativeCategory || 'Persuratan & Penetapan Resmi'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Organisasi Penerbit</dt>
                        <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.issuerOrganization}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Wilayah / Unit Penerbit</dt>
                        <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.unitOrRegion || 'Nasional'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Pejabat Pengesah</dt>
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
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Metode Pengesahan</dt>
                        <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.signatureMethodLabel || 'TTE Internal SATU DPBI'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Tanggal Penerbitan</dt>
                        <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.issuedAt ? formatTanggalIndonesia(result.issuedAt, true) : '-'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Tanggal Persetujuan</dt>
                        <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200 mt-0.5">
                          {result.approvedAt
                            ? formatTanggalIndonesia(result.approvedAt, true)
                            : result.signedAt
                            ? formatTanggalIndonesia(result.signedAt, true)
                            : '-'}
                        </dd>
                      </div>
                      {result.expiresAt && (
                        <div>
                          <dt className="text-xs text-slate-500 dark:text-slate-400">Berlaku Hingga</dt>
                          <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200 mt-0.5">
                            {formatTanggalIndonesia(result.expiresAt)}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </Card>

                  {/* Bagian 2: Dokumen & Integritas */}
                  <Card className="p-6 space-y-4">
                    <div className="pb-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[#0284C7]" />
                        Berkas Dokumen &amp; Integritas
                      </h3>
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        Versi Dokumen: v{result.documentVersion || 1}
                      </span>
                    </div>

                    {result.integrityHashSha256 && (
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-4 space-y-1.5 text-xs">
                        <p className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-[#0284C7]" />
                          Sidik Jari Integritas SHA-256
                        </p>
                        <p className="font-mono tabular-nums text-[11px] break-all text-slate-600 dark:text-slate-300">
                          {result.integrityHashSha256}
                        </p>
                        {result.computedSha256 && (
                          <p
                            className={`font-mono tabular-nums text-[11px] break-all ${
                              result.hashMatchesUploadedFile
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            Hash Berkas Unggahan: {result.computedSha256} (
                            {result.matchedArtifactType === 'final_pdf'
                              ? 'Cocok 100% dengan PDF Resmi'
                              : result.matchedArtifactType === 'source_docx'
                              ? 'Cocok 100% dengan DOCX Sumber'
                              : 'Cocok Berdasarkan Metadata'}
                            )
                          </p>
                        )}
                      </div>
                    )}

                    {result.publicPdfAvailable && result.pdfPreviewUrl ? (
                      <div className="space-y-3">
                        <div className="rounded-xl border border-sky-200/80 dark:border-sky-800/60 bg-sky-50/60 dark:bg-sky-950/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <div className="w-10 h-10 rounded-lg bg-[#0284C7]/12 text-[#0284C7] dark:text-sky-300 flex items-center justify-center shrink-0">
                              <FileCheck2 className="w-5 h-5" />
                            </div>
                            <div className="space-y-0.5 text-xs">
                              <p className="font-bold text-slate-900 dark:text-white">
                                Salinan PDF Resmi Tersedia (Versi v{result.documentVersion || 1})
                              </p>
                              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                                Buka pratinjau salinan ringkas terverifikasi atau unduh berkas PDF bertanda tangan elektronik langsung tanpa pengunduhan otomatis.
                              </p>
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2.5">
                          <Button
                            size="sm"
                            onClick={() => {
                              setPdfPreviewTab('facsimile');
                              setPdfModalOpen(true);
                            }}
                          >
                            <Eye className="w-3.5 h-3.5" /> Lihat Dokumen Lengkap
                          </Button>
                          <a
                            href={apiUrl(`${result.pdfPreviewUrl}?download=1`)}
                            download={`${(result.documentNumber || result.verificationId || 'dokumen-dpbi').replace(/[^a-zA-Z0-9._-]+/g, '_')}.pdf`}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0284C7] text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5 text-[#0284C7]" /> Unduh Dokumen PDF
                          </a>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Pratinjau PDF publik dibatasi oleh kebijakan privasi dokumen, namun keabsahan metadata resmi
                        terjamin aktif.
                      </p>
                    )}
                  </Card>

                  {/* Bagian 3: Informasi Tambahan */}
                  <Card className="p-6 space-y-4">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white pb-3 border-b border-slate-200 dark:border-slate-800">
                      Informasi Tambahan &amp; Jejak Penerbitan
                    </h3>

                    {result.notesPublic && (
                      <div className="space-y-1 text-xs sm:text-sm">
                        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Keterangan Dokumen</p>
                        <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{result.notesPublic}</p>
                      </div>
                    )}

                    {result.statusHistory && result.statusHistory.length > 0 && (
                      <div className="space-y-2.5 text-xs">
                        <p className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-[#0284C7]" />
                          Riwayat Penerbitan Publik
                        </p>
                        <ol className="space-y-2 border-l-2 border-sky-200 dark:border-sky-800/80 pl-3.5">
                          {result.statusHistory.map((item, idx) => (
                            <li
                              key={`${item.occurredAt}-${idx}`}
                              className="flex flex-wrap items-baseline justify-between gap-2"
                            >
                              <span className="font-medium text-slate-800 dark:text-slate-200">{item.label}</span>
                              <span className="font-mono text-[11px] tabular-nums text-slate-500">
                                {formatTanggalIndonesia(item.occurredAt, true)}
                              </span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}

                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Waktu pemeriksaan: {formatTanggalIndonesia(result.checkedAt || new Date().toISOString(), true)}
                    </p>

                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2.5">
                      {result.documentNumber && (
                        <Button variant="outline" size="sm" onClick={copyDocumentNumber}>
                          <Copy className="w-3.5 h-3.5" /> Salin Nomor
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={copyVerifyLink}>
                        <Copy className="w-3.5 h-3.5" /> Salin Tautan
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => handleResetToVerifyHome(true)}>
                        <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Pusat Verifikasi
                      </Button>
                    </div>
                  </Card>
                </div>

                {/* Right Column: QR Code & Security Assurance */}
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
                        Halaman ini hanya menampilkan metadata publik resmi tanpa data pribadi (NIK, nomor telepon,
                        atau alamat pribadi).
                      </p>
                    </div>
                    {(result.qrPngUrl || result.qrSvgUrl) && (
                      <div className="flex flex-wrap justify-center gap-2">
                        {result.qrPngUrl && (
                          <a
                            href={apiUrl(`${result.qrPngUrl}?download=1`)}
                            download={`qr-${(result.verificationId || 'dpbi').replace(/[^a-zA-Z0-9._-]+/g, '_')}.png`}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0284C7] text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                          >
                            <Download className="w-3 h-3 text-[#0284C7]" /> Unduh QR PNG
                          </a>
                        )}
                        {result.qrSvgUrl && (
                          <a
                            href={apiUrl(`${result.qrSvgUrl}?download=1`)}
                            download={`qr-${(result.verificationId || 'dpbi').replace(/[^a-zA-Z0-9._-]+/g, '_')}.svg`}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0284C7] text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                          >
                            <Download className="w-3 h-3 text-[#0284C7]" /> Unduh QR SVG
                          </a>
                        )}
                      </div>
                    )}
                  </Card>

                  <AlertBanner tone="info" title="Verifikasi Berbasis Registri Langsung">
                    Status dokumen diambil langsung dari server tanpa menyimpan cache persetujuan. Jika suatu saat
                    dokumen dicabut, tautan ini otomatis berubah ke halaman status pencabutan.
                  </AlertBanner>
                </div>
              </div>
            </div>
          )}

          {/* =================================================================
              VIEW 2: INVALID / NON-VALID RESULT (/verify/invalid/:id-dokumen)
             ================================================================= */}
          {isResultPage && !isValidResult && result && granularStatus && presentation && (
            <div className="space-y-6" data-testid="verify-invalid-view">
              {/* Distinct Status Banner per Granular Reason */}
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
                    <presentation.Icon className="w-7 h-7" aria-hidden="true" />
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
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Nomor / Masukan Diperiksa</dt>
                        <dd className="font-mono font-bold text-slate-900 dark:text-white mt-0.5 break-all">
                          {result.checkedInput || result.documentNumber || result.verificationId || queryInput || '-'}
                        </dd>
                      </div>
                      <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                        <dt className="text-xs text-slate-500 dark:text-slate-400">Waktu Pemeriksaan</dt>
                        <dd className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white mt-0.5">
                          {formatTanggalIndonesia(result.checkedAt || new Date().toISOString(), true)}
                        </dd>
                      </div>
                    </dl>

                    {/* For issued-historic records (dicabut / kedaluwarsa / hash_mismatch), expose safe public registry metadata only */}
                    {(granularStatus === 'dicabut' ||
                      granularStatus === 'kedaluwarsa' ||
                      granularStatus === 'hash_tidak_cocok') &&
                      result.found && (
                        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
                          <p className="font-semibold text-slate-800 dark:text-slate-200">
                            Catatan Arsip Terkait
                          </p>
                          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <dt className="text-slate-500">Nomor Dokumen Tercatat</dt>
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
                          {granularStatus === 'dicabut' && result.revocationReasonPublic && (
                            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                              <p className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                                Alasan Pencabutan Resmi Publik
                              </p>
                              <p className="text-slate-700 dark:text-slate-200 mt-0.5">
                                {result.revocationReasonPublic}
                              </p>
                            </div>
                          )}
                        </div>
                      )}

                    {result.computedSha256 && (
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3.5 text-xs">
                        <span className="text-slate-500 block">SHA-256 Berkas yang Diperiksa</span>
                        <span className="font-mono text-[11px] break-all text-slate-700 dark:text-slate-300">
                          {result.computedSha256}
                        </span>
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
                      <Button size="sm" onClick={() => handleResetToVerifyHome(true)}>
                        <RotateCcw className="w-3.5 h-3.5" /> Coba Nomor Lain
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => handleResetToVerifyHome(false)}>
                        <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Pusat Verifikasi
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => navigate('/bantuan')}>
                        <HelpCircle className="w-3.5 h-3.5" /> Hubungi Bantuan
                      </Button>
                    </div>
                  </Card>
                </div>

                <div className="space-y-4">
                  <Card className="p-5 space-y-3">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <HelpCircle className="w-4 h-4 text-[#0284C7]" />
                      Merasa Terjadi Kekeliruan?
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      Apabila Anda menerima dokumen cetak/digital berkop resmi DPBI namun hasil pemeriksaan menyatakan{' '}
                      <strong>{result.title}</strong>, jangan mengubah berkas secara manual. Mintalah klarifikasi dari
                      penyelenggara kegiatan atau buka halaman bantuan kami.
                    </p>
                    <Button variant="outline" size="sm" className="w-full" onClick={() => navigate('/bantuan')}>
                      Buka Pusat Bantuan DPBI
                    </Button>
                  </Card>
                </div>
              </div>
            </div>
          )}

          {/* =================================================================
              VIEW 3: HOME /VERIFY — PUSAT VERIFIKASI DOKUMEN TOOLS & GUIDANCE
             ================================================================= */}
          {!isResultPage && !loading && (
            <div className="space-y-6">
              {/* Tool Panel: Pindai QR Kamera & Unggah QR / PDF / DOCX */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Card A: Camera QR & QR Image */}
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
                        Pemindaian berjalan lokal di perangkat Anda dan memvalidasi tautan resmi{' '}
                        <span className="font-mono break-words">satu.dutapelajarberbudaya.web.id</span>.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    {!cameraActive ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void startCamera(selectedCameraId || undefined)}
                      >
                        <Camera className="w-4 h-4" /> Pindai QR Code
                      </Button>
                    ) : (
                      <Button type="button" size="sm" variant="danger" onClick={stopCamera}>
                        <CameraOff className="w-4 h-4" /> Hentikan Kamera
                      </Button>
                    )}

                    <label className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0284C7] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer transition-colors min-h-[36px]">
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
                        <div className="flex items-center gap-2">
                          <label htmlFor="verify-camera-select" className="text-[11px] font-medium text-slate-500 shrink-0">
                            Kamera:
                          </label>
                          <select
                            id="verify-camera-select"
                            value={selectedCameraId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setSelectedCameraId(nextId);
                              void startCamera(nextId);
                            }}
                            className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                          >
                            {cameraDevices.map((dev) => (
                              <option key={dev.deviceId} value={dev.deviceId}>
                                {dev.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-700 aspect-video max-h-64 w-full">
                        <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                          <div className="w-40 h-40 rounded-xl border-2 border-sky-400/90 shadow-[0_0_0_9999px_rgba(15,23,42,0.42)]" />
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Arahkan QR Code dokumen ke dalam bingkai. Umpan kamera tidak dikirim ke server.
                      </p>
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

                {/* Card B: Upload PDF & Upload DOCX */}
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
                        Unggah salinan PDF untuk pencocokan sidik jari SHA-256 atau dokumen Word DOCX untuk pencocokan
                        naskah &amp; nomor dokumen otomatis.
                      </p>
                    </div>
                  </div>

                  {/* Underline Method Tabs */}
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
                            : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {activeUploadTab === 'pdf' && (
                    <label className="w-full inline-flex items-center justify-center gap-2 px-4 py-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0284C7] bg-slate-50/70 dark:bg-slate-900/50 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer transition-colors">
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
                    <label className="w-full inline-flex items-center justify-center gap-2 px-4 py-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0284C7] bg-slate-50/70 dark:bg-slate-900/50 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer transition-colors">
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
                    <label className="w-full inline-flex items-center justify-center gap-2 px-4 py-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0284C7] bg-slate-50/70 dark:bg-slate-900/50 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer transition-colors">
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

              {/* Petunjuk Penggunaan, Informasi Keamanan, Bantuan */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <Card className="p-5 sm:p-6 space-y-2.5">
                  <div className="flex items-center gap-2 text-[#0284C7] dark:text-sky-400">
                    <BookOpen className="w-4 h-4" />
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Petunjuk Penggunaan</h3>
                  </div>
                  <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 list-decimal pl-4 leading-relaxed">
                    <li>Masukkan nomor dokumen lengkap (mis. <span className="font-mono">001/DPBI/SK/VIII/2026</span>) atau pindai QR Code.</li>
                    <li>Sistem mencocokkan data secara langsung ke registri pusat dan mengarahkan ke halaman status resmi.</li>
                    <li>Cocokkan nomor, judul, penandatangan, serta tanggal terbit pada layar dengan dokumen yang Anda pegang.</li>
                  </ol>
                </Card>

                <Card className="p-5 sm:p-6 space-y-2.5">
                  <div className="flex items-center gap-2 text-[#0284C7] dark:text-sky-400">
                    <Lock className="w-4 h-4" />
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Informasi Keamanan</h3>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Halaman verifikasi SATU DPBI menerapkan prinsip privasi Zero-PII (tidak menampilkan NIK, nomor telepon,
                    atau email pribadi) serta memeriksa integritas kriptografis SHA-256 pada PDF terbitan resmi tanpa
                    menyimpan cache status lama.
                  </p>
                </Card>

                <Card className="p-5 sm:p-6 space-y-3">
                  <div className="flex items-center gap-2 text-[#0284C7] dark:text-sky-400">
                    <HelpCircle className="w-4 h-4" />
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Dokumen Tidak Ditemukan?
                    </h3>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Pastikan tidak ada salah ketik pada kode surat atau bulan romawi. Untuk arsip sebelum digitalisasi
                    atau bantuan klarifikasi dokumen, hubungi Sekretariat Nasional DPBI.
                  </p>
                  <Button variant="outline" size="sm" onClick={() => navigate('/bantuan')}>
                    Lihat Pusat Bantuan
                  </Button>
                </Card>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* PDF & Official Summary Facsimile Viewer Modal */}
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
                  className={`pb-2 text-xs font-semibold border-b-2 -mb-[9px] transition-colors ${
                    pdfPreviewTab === 'facsimile'
                      ? 'border-[#0284C7] text-[#0284C7] dark:text-sky-400'
                      : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Salinan Ringkas Terverifikasi
                </button>
                <button
                  type="button"
                  onClick={() => setPdfPreviewTab('embed')}
                  className={`pb-2 text-xs font-semibold border-b-2 -mb-[9px] transition-colors ${
                    pdfPreviewTab === 'embed'
                      ? 'border-[#0284C7] text-[#0284C7] dark:text-sky-400'
                      : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Penampil PDF Bawaan Browser
                </button>
              </div>
              <a
                href={apiUrl(`${result.pdfPreviewUrl}?download=1`)}
                download={`${(result.documentNumber || result.verificationId || 'dokumen-resmi').replace(/[^a-zA-Z0-9._-]+/g, '_')}.pdf`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold transition-colors"
              >
                <Download className="w-3.5 h-3.5" /> Unduh PDF Resmi
              </a>
            </div>

            {pdfPreviewTab === 'facsimile' ? (
              <div className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white text-slate-900 p-6 sm:p-8 space-y-6 max-h-[65vh] overflow-y-auto">
                <div className="flex items-center justify-between gap-4 pb-4 border-b-2 border-slate-800">
                  <div className="flex items-center gap-3.5">
                    <img
                      src="/assets/optimized/logotp_bf31c116.webp"
                      alt="Logo DPBI"
                      width={48}
                      height={48}
                      loading="lazy"
                      decoding="async"
                      className="w-12 h-12 object-contain shrink-0"
                    />
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#0284C7]">
                        {result.issuerOrganization}
                      </p>
                      <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                        {result.documentKindLabel || 'Dokumen Resmi Terverifikasi'}
                      </h3>
                      <p className="text-xs font-mono text-slate-600 tabular-nums">
                        Nomor: {result.documentNumber || '-'}
                      </p>
                    </div>
                  </div>
                  <div className="text-right hidden sm:block">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Terdaftar Sah
                    </span>
                    <p className="text-[10px] font-mono text-slate-500 mt-1 tabular-nums">
                      {result.verificationId}
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-1">
                    <p className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                      Judul / Perihal Dokumen
                    </p>
                    <p className="text-sm sm:text-base font-bold text-slate-900">
                      {result.documentTitle || result.title}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-lg border border-slate-200">
                      <span className="text-slate-500 block text-[11px]">Unit / Wilayah Penerbit</span>
                      <span className="font-semibold text-slate-900">{result.unitOrRegion || 'Nasional'}</span>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200">
                      <span className="text-slate-500 block text-[11px]">Tanggal Terbit Resmi</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {result.issuedAt ? formatTanggalIndonesia(result.issuedAt, true) : '-'}
                      </span>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200">
                      <span className="text-slate-500 block text-[11px]">Metode Pengesahan</span>
                      <span className="font-semibold text-slate-900">
                        {result.signatureMethodLabel || 'TTE Internal SATU DPBI'}
                      </span>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200">
                      <span className="text-slate-500 block text-[11px]">Tanggal Persetujuan</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {result.signedAt ? formatTanggalIndonesia(result.signedAt, true) : '-'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-start sm:items-end justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    {result.qrSvgUrl && (
                      <div className="p-2 rounded-lg border border-slate-200 bg-white shrink-0">
                        <img
                          src={apiUrl(result.qrSvgUrl)}
                          alt={`QR ${result.verificationId}`}
                          className="w-20 h-20 object-contain"
                        />
                      </div>
                    )}
                    <div className="space-y-1 text-[11px] text-slate-600 max-w-sm">
                      <p className="font-bold text-slate-900 flex items-center gap-1">
                        <FileText className="w-3.5 h-3.5 text-[#0284C7]" />
                        Salinan Terverifikasi SATU DPBI
                      </p>
                      <p className="leading-relaxed">
                        Pratinjau ringkas tanpa data pribadi (Zero-PII). Untuk tata letak cetak penuh, unduh berkas PDF
                        asli pada tombol di atas.
                      </p>
                      {result.integrityHashSha256 && (
                        <p className="font-mono text-[10px] break-all text-slate-500">
                          SHA-256: {result.integrityHashSha256}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-4 py-3 text-left sm:text-right shrink-0">
                    <p className="text-[10px] uppercase tracking-wider font-bold text-[#0284C7]">
                      Disahkan Secara Elektronik
                    </p>
                    <p className="text-xs font-bold text-slate-900 mt-1">{result.signerName || '-'}</p>
                    <p className="text-[11px] text-slate-600">{result.signerTitle || '-'}</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Catatan: sebagian peramban ponsel mengunduh PDF secara otomatis alih-alih menampilkannya di bingkai.
                </p>
                <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 h-[60vh]">
                  <iframe
                    title={`Pratinjau PDF ${result.verificationId || ''}`}
                    src={apiUrl(result.pdfPreviewUrl)}
                    className="w-full h-full border-0"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => setPdfModalOpen(false)}>
                Tutup Pratinjau
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">Pratinjau PDF publik tidak tersedia.</p>
        )}
      </Modal>

      <PublicFooter />
    </div>
  );
}
