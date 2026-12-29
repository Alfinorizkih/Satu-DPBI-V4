import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileSearch,
  FileWarning,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { PublicVerifyApiResponse } from '../../lib/types';
import { buildCanonicalVerifyPath, toSafeDocumentSlug } from '../../lib/documentVerify';

export type GranularStatusKey = NonNullable<PublicVerifyApiResponse['verificationStatus']>;

export interface StatusPresentation {
  tone: 'success' | 'danger' | 'warning' | 'neutral';
  badgeLabel: string;
  headline: string;
  nextSteps: string[];
  Icon: React.ComponentType<{ className?: string }>;
}

export const STATUS_PRESENTATION: Record<GranularStatusKey, StatusPresentation> = {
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
  dihapus: {
    tone: 'danger',
    badgeLabel: 'STATUS: DIHAPUS ATAU TIDAK TERSEDIA',
    headline: 'Dokumen Telah Dihapus atau Tidak Tersedia',
    nextSteps: [
      'Dokumen ini telah dipindahkan ke Tempat Sampah atau dihapus secara permanen dari arsip aktif oleh administrator berwenang.',
      'Tautan dan QR Code dokumen yang telah dihapus tidak lagi valid untuk verifikasi publik maupun pratinjau berkas.',
    ],
    Icon: Trash2,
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
};

export function resolveGranularStatus(res: PublicVerifyApiResponse): GranularStatusKey {
  if (res.verificationStatus && res.verificationStatus in STATUS_PRESENTATION) {
    return res.verificationStatus;
  }
  if (res.status === 'valid') return 'valid';
  if (res.status === 'dicabut') return 'dicabut';
  if (res.status === 'kedaluwarsa') return 'kedaluwarsa';
  if (res.status === 'dihapus') return 'dihapus';
  if (res.status === 'hash_mismatch') return 'hash_tidak_cocok';
  if (res.status === 'belum_resmi') return 'menunggu_persetujuan';
  return 'tidak_ditemukan';
}

// Short-lived in-memory handoff for file-hash upload results before navigating to /verify/valid/:id or /verify/invalid/:id
let pendingVerifySnapshot: { slug: string; payload: PublicVerifyApiResponse } | null = null;

export function stashVerifyResult(payload: PublicVerifyApiResponse, fallbackQuery?: string): string {
  const granular = resolveGranularStatus(payload);
  const slug =
    payload.canonicalSlug ||
    toSafeDocumentSlug(payload.documentNumber || payload.verificationId || fallbackQuery || 'dokumen');
  const route = payload.suggestedRoute || buildCanonicalVerifyPath(granular, slug);
  pendingVerifySnapshot = { slug, payload };
  return route;
}

export function consumeStashedVerifyResult(idOrSlug: string): PublicVerifyApiResponse | null {
  if (!pendingVerifySnapshot) return null;
  const cleaned = idOrSlug.trim().toLowerCase();
  if (
    pendingVerifySnapshot.slug.toLowerCase() === cleaned ||
    (pendingVerifySnapshot.payload.verificationId || '').toLowerCase() === cleaned
  ) {
    const val = pendingVerifySnapshot.payload;
    pendingVerifySnapshot = null;
    return val;
  }
  return null;
}

export function VerifyHeroHeader({
  title,
  subtitle,
  actionSlot,
}: {
  title: string;
  subtitle: string;
  actionSlot?: React.ReactNode;
}) {
  return (
    <section className="relative bg-[#F8FAFC]/85 dark:bg-[#111318]/85 backdrop-blur-md border-b border-slate-900/[0.08] dark:border-white/[0.10] overflow-hidden">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-8 sm:pt-10 sm:pb-10 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2.5 max-w-3xl">
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/optimized/logotp_bf31c116.webp"
              alt="Lambang DPBI"
              width={32}
              height={32}
              decoding="async"
              className="w-8 h-8 object-contain rounded-lg bg-white p-1 border border-slate-900/10 dark:border-white/15"
            />
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0284C7] dark:text-sky-400">
              Duta Pelajar Berbudaya Indonesia · Portal Verifikasi Resmi
            </p>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] [text-wrap:balance]">
            {title}
          </h1>
          <p className="text-xs sm:text-sm text-[#475569] dark:text-[#CBD5E1] leading-relaxed max-w-2xl">{subtitle}</p>
        </div>
        {actionSlot && <div className="flex flex-wrap items-center gap-2 shrink-0">{actionSlot}</div>}
      </div>
    </section>
  );
}
