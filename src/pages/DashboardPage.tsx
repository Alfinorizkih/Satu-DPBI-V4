import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Award,
  BarChart3,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  Inbox,
  ListTodo,
  MapPin,
  MessageSquare,
  Printer,
  ShieldCheck,
  Trash2,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet, apiUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import {
  Avatar,
  Badge,
  CharacterHeroCard,
  GlassCard,
  SkeletonCard,
  SkeletonStats,
  StatusIndicator,
} from '../components/ui';
import { IndonesiaMap } from '../components/IndonesiaMap';
import { formatTanggalIndonesia } from '../lib/rbac';
import {
  formatPersonalizedGreeting,
  formatWibDateOnly,
  formatWibRelative,
  formatWibTimeOnly,
  getRoleCompanionMessage,
} from '../lib/wib';
import type { ModuleCode, ProvinceRecord, TaskRecord } from '../lib/types';

const MODULE_LINKS: Record<ModuleCode, { label: string; path: string }> = {
  dashboard: { label: 'Dashboard', path: '/dashboard' },
  command_center: { label: 'Command Center', path: '/dashboard' },
  organisasi: { label: 'Struktur & Bidang', path: '/organisasi' },
  personalia: { label: 'Personalia', path: '/personalia' },
  wilayah: { label: 'Wilayah 38 Provinsi', path: '/wilayah' },
  angkatan: { label: 'Angkatan', path: '/angkatan' },
  proposal: { label: 'Proposal Kegiatan', path: '/proposal' },
  persetujuan: { label: 'Pusat Persetujuan', path: '/persetujuan' },
  lkl: { label: 'Laporan LKL', path: '/laporan-kegiatan' },
  laporan_koordinator: { label: 'Laporan Koordinator', path: '/laporan-koordinator' },
  tugas: { label: 'Tugas', path: '/tugas' },
  dokumen: { label: 'Dokumen & SOP', path: '/dokumen' },
  pengumuman: { label: 'Pengumuman', path: '/pengumuman' },
  kalender: { label: 'Kalender Kerja', path: '/kalender' },
  perlindungan: { label: 'Perlindungan', path: '/perlindungan' },
  evaluasi: { label: 'Evaluasi', path: '/evaluasi' },
  email: { label: 'Pusat Email', path: '/email' },
  program: { label: 'Program Unggulan', path: '/program' },
  persuratan: { label: 'Persuratan & Disposisi', path: '/persuratan' },
  arsip: { label: 'Arsip & Alumni', path: '/arsip' },
  sistem: { label: 'Sistem', path: '/sistem' },
  pengaturan: { label: 'Pengaturan', path: '/pengaturan' },
};

interface DashboardData {
  summary: {
    totalPersonnel: number;
    activeDuta: number;
    activeProvinces: number;
    totalProvinces: number;
    pendingProposals: number;
    pendingLkl: number;
    overdueTasks: number;
    unreadNotifications: number;
    totalStorageBytes: number;
    openTicketsCount?: number;
    recentPublicationsCount?: number;
    recentDocsCount?: number;
    activeProgramsCount?: number;
    upcomingAgendaCount?: number;
    partnerProposalsPending?: number;
    myActiveTasksCount?: number;
  };
  bidangScope?: {
    code: string;
    label: string;
    description: string;
    primaryModules: ModuleCode[];
    scopedPendingProposals: number;
  } | null;
  roleWorkspace?: {
    mode?: string;
    personalStats?: {
      myProposalsTotal: number;
      myLklTotal: number;
      myCertificatesTotal: number;
      myActiveTasksCount: number;
    };
    korwilProvinceSummary?: {
      provinceCode: string;
      provinceName: string;
      personnelCount: number;
      activeDutaCount: number;
      proposalCount: number;
      lklCount: number;
      coordinatorReportsCount: number;
    };
    governanceSnapshot?: {
      openIncidents: number;
      whistlePending: number;
      twoPersonPending: number;
      openChatReports: number;
    };
    secretariatSnapshot?: {
      incomingCorrespondence: number;
      pendingAccountRequests: number;
      pendingPartnerAccounts: number;
      pendingPartnerProposals: number;
    };
  };
  attentionItems: { id: string; level: 'kritis' | 'perhatian' | 'info'; title: string; detail: string; path: string }[];
  earlySignals?: { id: string; level: 'kritis' | 'perhatian' | 'info'; ruleLabel: string; count: number; detail: string; path: string }[];
  charts: {
    personnelPerBatch: { name: string; jumlah: number }[];
    provinceStatusChart: { status: string; total: number }[];
    topProvinceActivities: { provinceName: string; proposalCount: number; lklCount: number }[];
  };
  recentActivities: {
    id: string;
    category: string;
    title: string;
    description: string;
    provinceName: string | null;
    actorName: string;
    relatedPath: string;
    createdAt: string;
  }[];
  upcomingEvents: {
    id: string;
    title: string;
    category: string;
    startAt: string;
    location: string;
  }[];
  recentDocuments?: {
    id: string;
    documentNumber: string;
    title: string;
    category: string;
    issuedDate: string;
    status: string;
  }[];
  recentPublications?: {
    id: string;
    contentType: string;
    title: string;
    slug: string;
    category: string;
    publishedAt: string | null;
    viewsCount: number;
  }[];
  analytics?: {
    daysWindow: 7 | 30 | 90;
    proposalsInWindow: number;
    approvedProposalsInWindow: number;
    lklInWindow: number;
    approvedLklInWindow: number;
    approvalPassRatePct: number;
    avgDecisionHours: number | null;
    overdueSlaCount: number;
    contributionBadges: { code: string; label: string; metric: string; detail: string }[];
  };
}

interface DashboardActionItem {
  id: string;
  priority: 'kritis' | 'tinggi' | 'sedang' | 'info';
  title: string;
  detail: string;
  count: number;
  targetPath: string;
  ctaLabel: string;
}

export function DashboardPage() {
  const { user, navigate, can, onboardingDone, dismissOnboarding, recentlyViewed } = useAuth();
  const [now, setNow] = useState(() => new Date());
  const [data, setData] = useState<DashboardData | null>(null);
  const [provinces, setProvinces] = useState<ProvinceRecord[]>([]);
  const [tasksDue, setTasksDue] = useState<TaskRecord[]>([]);
  const [myTasks, setMyTasks] = useState<TaskRecord[]>([]);
  const [dashboardActions, setDashboardActions] = useState<DashboardActionItem[]>([]);
  const [selectedProv, setSelectedProv] = useState<ProvinceRecord | null>(null);
  const [daysWindow, setDaysWindow] = useState<7 | 30 | 90>(30);
  const [alumniWindow, setAlumniWindow] = useState<{ daysRemaining: number; expiresAtIso: string; expired: boolean } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const reqs: Promise<unknown>[] = [
      apiGet<DashboardData>(`/api/dashboard?days=${daysWindow}`),
      apiGet<{ provinces: ProvinceRecord[] }>('/api/provinces'),
      apiGet<{ actions: DashboardActionItem[] }>('/api/v47/dashboard-actions').catch(() => ({ actions: [] })),
    ];
    if (can('tugas', 'view')) {
      reqs.push(apiGet<{ tasks: TaskRecord[] }>('/api/tasks').catch(() => ({ tasks: [] })));
    }
    if (user?.role === 'alumni') {
      reqs.push(apiGet<{ alumniWindow?: { daysRemaining: number; expiresAtIso: string; expired: boolean } | null }>('/api/archive').catch(() => ({ alumniWindow: null })));
    }
    Promise.all(reqs)
      .then(([dash, provRes, actionsRes, thirdRes, fourthRes]) => {
        setData(dash as DashboardData);
        setProvinces((provRes as { provinces: ProvinceRecord[] }).provinces);
        setDashboardActions(((actionsRes as { actions?: DashboardActionItem[] })?.actions) || []);
        const taskRes = can('tugas', 'view') ? thirdRes : null;
        const archRes = user?.role === 'alumni' ? (can('tugas', 'view') ? fourthRes : thirdRes) : null;
        if (taskRes) {
          const allTasks = (taskRes as { tasks: TaskRecord[] }).tasks || [];
          const active = allTasks
            .filter((t) => t.status !== 'selesai' && t.status !== 'dibatalkan' && t.status !== 'diarsipkan')
            .sort((a, b) => a.deadline.localeCompare(b.deadline));
          setTasksDue(active.slice(0, 5));
          setMyTasks(
            active
              .filter((t) => t.assigneeId === user?.id || t.assigneeName === user?.fullName)
              .slice(0, 5)
          );
        }
        if (archRes && (archRes as { alumniWindow?: { daysRemaining: number; expiresAtIso: string; expired: boolean } | null }).alumniWindow) {
          setAlumniWindow((archRes as { alumniWindow: { daysRemaining: number; expiresAtIso: string; expired: boolean } }).alumniWindow);
        }
      })
      .finally(() => setLoading(false));
  }, [can, daysWindow, user?.id, user?.fullName, user?.role]);

  if (loading || !data || !user) {
    return (
      <div className="space-y-6">
        <SkeletonCard lines={2} />
        <SkeletonStats count={4} />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
      </div>
    );
  }

  const isCommandCenter = can('command_center', 'view');
  const isPersonalRole = user.role === 'duta' || user.role === 'alumni';
  const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

  const kpis = isPersonalRole
    ? [
        {
          label: 'Profil Saya',
          value: user.role === 'duta' ? 'Duta Aktif' : 'Alumni',
          sub: user.provinceName || 'Wilayah terdaftar',
          path: '/profil',
        },
        {
          label: 'Proposal & LKL Saya',
          value: `${data.roleWorkspace?.personalStats?.myProposalsTotal ?? data.summary.pendingProposals} / ${data.roleWorkspace?.personalStats?.myLklTotal ?? data.summary.pendingLkl}`,
          sub: `${data.summary.pendingProposals} proposal · ${data.summary.pendingLkl} LKL berjalan`,
          path: '/proposal',
        },
        {
          label: 'Tugas & Agenda Saya',
          value: data.roleWorkspace?.personalStats?.myActiveTasksCount ?? data.summary.myActiveTasksCount ?? 0,
          sub: `${data.summary.overdueTasks} lewat tenggat · ${data.upcomingEvents.length} agenda`,
          path: '/tugas-saya',
        },
        {
          label: 'Sertifikat & Dokumen',
          value: data.roleWorkspace?.personalStats?.myCertificatesTotal ?? data.summary.recentDocsCount ?? 0,
          sub: `${data.summary.unreadNotifications} notifikasi belum dibaca`,
          path: user.role === 'alumni' ? '/arsip' : '/dokumen',
        },
      ]
    : [
        {
          label: isCommandCenter ? 'Personel Terdaftar' : user.role === 'koordinator_wilayah' ? `Personel ${user.provinceName || 'Wilayah'}` : 'Profil & Personalia',
          value: data.summary.totalPersonnel,
          sub: `${data.summary.activeDuta} Duta aktif`,
          path: '/personalia',
        },
        {
          label: user.role === 'koordinator_wilayah' ? 'Wilayah Tugas' : 'Provinsi Aktif',
          value: user.role === 'koordinator_wilayah' ? user.provinceName || 'Provinsi' : `${data.summary.activeProvinces}/${data.summary.totalProvinces}`,
          sub: user.role === 'koordinator_wilayah' ? `${data.roleWorkspace?.korwilProvinceSummary?.coordinatorReportsCount ?? 0} laporan korwil` : 'Pemetaan nasional 38 provinsi',
          path: '/wilayah',
        },
        {
          label: 'Proposal Berjalan',
          value: data.summary.pendingProposals,
          sub: 'Menunggu keputusan / revisi',
          path: '/proposal',
        },
        {
          label: 'LKL & Tenggat Tugas',
          value: data.summary.pendingLkl,
          sub: `${data.summary.overdueTasks} tugas lewat tenggat · ${data.summary.unreadNotifications} notif baru`,
          path: '/laporan-kegiatan',
        },
      ];

  const dashCharSrc =
    user.role === 'koordinator_wilayah'
      ? '/assets/optimized/assets-koordinatorwilayah_afc5d36f.webp'
      : user.role === 'alumni'
      ? '/assets/optimized/assets-dokumen_524c5c68.webp'
      : isCommandCenter
      ? '/assets/optimized/assets-bersama_e0ffac58.webp'
      : '/assets/optimized/assets-sayhai_01bf1f0f.webp';

  const dashCharAlt =
    user.role === 'koordinator_wilayah'
      ? 'Ilustrasi Koordinator Wilayah DPBI'
      : user.role === 'alumni'
      ? 'Ilustrasi Arsip Alumni DPBI'
      : isCommandCenter
      ? 'Ilustrasi Komando Kolaborasi Nasional DPBI'
      : 'Ilustrasi Sambutan Dashboard SATU DPBI';

  const personalized = formatPersonalizedGreeting(user.fullName, now);
  const companionCopy = getRoleCompanionMessage(user.role, {
    provinceName: user.provinceName,
    bidang: user.bidang,
  });

  return (
    <div className="space-y-6">
      {/* Executive Role Header with bottom-anchored character */}
      <CharacterHeroCard
        variant="subtle"
        titleAs="h1"
        headerSlot={
          <>
            <Avatar
              name={user.fullName || user.roleLabel}
              src={user.avatarFileId ? apiUrl(`/api/files/${user.avatarFileId}/preview`) : null}
              size="md"
            />
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.14] bg-white/80 dark:bg-white/[0.06] text-[11px] font-mono font-semibold text-[#0F172A] dark:text-[#F8FAFC] tabular-nums">
              <Clock className="w-3.5 h-3.5 text-[#0284C7] dark:text-sky-400" aria-hidden="true" />
              <span>{formatWibTimeOnly(now)}</span>
            </span>
            <Badge tone="sky">{user.roleLabel}</Badge>
          </>
        }
        eyebrow={`${formatWibDateOnly(now, false)}${user.provinceName ? ` · Wilayah ${user.provinceName}` : ''}`}
        title={isCommandCenter ? 'National Command Center' : `Dashboard ${user.roleLabel}`}
        greetingLine={
          personalized.hasName
            ? `${personalized.headline} — ${personalized.greetingText}`
            : personalized.headline
        }
        subtitle={`${companionCopy}${user.bidang && user.bidang !== 'Umum' ? ` Fokus bidang aktif: ${user.bidang}.` : ''}`}
        characterSrc={dashCharSrc}
        characterAlt={dashCharAlt}
        actions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            {can('persetujuan', 'view') && (
              <button
                type="button"
                onClick={() => navigate('/persetujuan')}
                className="motion-cta cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 text-[#0369A1] dark:text-sky-300 text-xs font-semibold hover:border-[#0284C7] whitespace-nowrap"
              >
                <Inbox className="w-3.5 h-3.5" aria-hidden="true" /> Pusat Persetujuan
              </button>
            )}
            {can('proposal', 'create') && (
              <button
                type="button"
                onClick={() => navigate('/proposal')}
                className="motion-cta cursor-pointer px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold whitespace-nowrap"
              >
                Ajukan Proposal
              </button>
            )}
            {can('lkl', 'create') && (
              <button
                type="button"
                onClick={() => navigate('/laporan-kegiatan')}
                className="motion-cta cursor-pointer px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold hover:border-[#0284C7] dark:hover:bg-white/[0.10] whitespace-nowrap"
              >
                Kirim LKL
              </button>
            )}
            {can('tugas', 'create') && (
              <button
                type="button"
                onClick={() => navigate('/tugas')}
                className="motion-cta cursor-pointer px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold hover:border-[#0284C7] dark:hover:bg-white/[0.10] whitespace-nowrap"
              >
                Buat Tugas
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/obrolan')}
              className="motion-cta cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/85 dark:bg-white/[0.06] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7] dark:hover:bg-white/[0.10] whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#0284C7] dark:text-sky-400" aria-hidden="true" /> Ruang Obrolan
            </button>
            <button
              type="button"
              onClick={() => navigate('/analitik')}
              className="motion-cta cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/85 dark:bg-white/[0.06] text-xs font-semibold text-[#0284C7] dark:text-sky-400 hover:border-[#0284C7] dark:hover:bg-white/[0.10] whitespace-nowrap"
            >
              <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" /> Analitik Dampak
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              aria-label="Cetak ringkasan dashboard"
              title="Cetak ringkasan dashboard"
              className="motion-cta cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/85 dark:bg-white/[0.06] text-xs font-medium text-[#475569] dark:text-[#CBD5E1] hover:border-[#0284C7] dark:hover:bg-white/[0.10]"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" /> Cetak
            </button>
          </div>
        }
      />

      {/* Panel Komando Khusus Peran (8 Peran Operasional) */}
      <GlassCard className="p-4 sm:p-5 space-y-3 border-slate-200/90 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            <ShieldCheck className="w-4 h-4 text-[#0284C7]" />
            <span>Fokus Operasional Peran: {user.roleLabel}</span>
          </div>
          <span className="text-[11px] text-slate-500">
            {user.role === 'alumni' ? 'Mode Baca-Saja & Unduh Arsip' : 'Pintasan Modul Utama'}
          </span>
        </div>

        {user.role === 'alumni' && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5">
              <Archive className="w-4 h-4 text-amber-600 shrink-0" />
              <div>
                <p className="font-bold text-amber-900 dark:text-amber-200">
                  Akses Baca-Saja &amp; Jendela Arsip Purna Tugas
                </p>
                <p className="text-amber-800 dark:text-amber-300">
                  {alumniWindow
                    ? alumniWindow.expired
                      ? 'Masa akses 30 hari Anda telah berakhir. Hubungi Sekretariat Nasional untuk perpanjangan.'
                      : `Sisa jendela unduh arsip: ${alumniWindow.daysRemaining} hari (hingga ${formatTanggalIndonesia(alumniWindow.expiresAtIso, true)}).`
                    : 'Anda dapat mengunduh dokumen dan arsip resmi DPBI selama masa transisi alumni 30 hari.'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('/arsip')}
                className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
              >
                Buka Arsip Saya
              </button>
              <button
                type="button"
                onClick={() => navigate('/alumni')}
                className="motion-cta cursor-pointer px-3 py-1.5 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.14] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7] font-semibold"
              >
                Direktori Alumni
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          {user.role === 'super_admin' && (
            <>
              <button type="button" onClick={() => navigate('/otomatisasi')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7] transition-colors">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5"><Workflow className="w-3.5 h-3.5 text-[#0284C7]" /> Pusat Otomatisasi</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Scheduler WIB &amp; antrean digest email</p>
              </button>
              <button type="button" onClick={() => navigate('/sampah')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7] transition-colors">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5"><Trash2 className="w-3.5 h-3.5 text-rose-500" /> Sampah &amp; Hapus Massal</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Pulihkan data &amp; backup pra-hapus</p>
              </button>
              <button type="button" onClick={() => navigate('/audit-log')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7] transition-colors">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Audit Log &amp; Keamanan</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Jejak perubahan &amp; status sistem</p>
              </button>
              <button type="button" onClick={() => navigate('/obrolan')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7] transition-colors">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5"><MessageSquare className="w-3.5 h-3.5 text-[#0284C7]" /> Tata Kelola Obrolan</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{data.roleWorkspace?.governanceSnapshot?.openChatReports ?? 0} laporan moderasi terbuka</p>
              </button>
              <div className="col-span-2 sm:col-span-4 pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap gap-1.5">
                {[
                  ['Personalia & RBAC', '/personalia'],
                  ['Persetujuan', '/persetujuan'],
                  ['Mitra Eksternal', '/mitra-kelola'],
                  ['Studio Konten', '/studio-konten'],
                  ['Pusat Dokumen', '/pusat-dokumen'],
                  ['Email & Kampanye', '/email'],
                  ['Perlindungan', '/perlindungan'],
                  ['Formulir', '/formulir-admin'],
                  ['Galeri Media', '/galeri-admin'],
                  ['Backup & Storage', '/kendali-sistem'],
                  ['Kesehatan Sistem', '/kesehatan-sistem'],
                  ['Pengaturan & Sesi', '/pengaturan'],
                ].map(([label, path]) => (
                  <button
                    key={path}
                    type="button"
                    onClick={() => navigate(path)}
                    className="px-2.5 py-1 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/85 dark:bg-white/[0.06] text-[11px] font-medium text-[#0F172A] dark:text-[#CBD5E1] hover:border-[#0284C7] hover:text-[#0284C7] dark:hover:text-sky-400"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
          {(user.role === 'wakil_super_admin' || user.role === 'penanggung_jawab') && (
            <>
              <button type="button" onClick={() => navigate('/persetujuan')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Pusat Persetujuan</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{data.summary.pendingProposals} proposal · {data.roleWorkspace?.governanceSnapshot?.twoPersonPending ?? 0} dual-approval</p>
              </button>
              <button type="button" onClick={() => navigate('/evaluasi')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Monitoring &amp; Evaluasi</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Penilaian kinerja bidang &amp; provinsi</p>
              </button>
              <button type="button" onClick={() => navigate('/perlindungan')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Safeguarding &amp; Pengaduan</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{data.roleWorkspace?.governanceSnapshot?.openIncidents ?? 0} insiden · {data.roleWorkspace?.governanceSnapshot?.whistlePending ?? 0} pengaduan</p>
              </button>
              <button type="button" onClick={() => navigate('/obrolan')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Ruang Obrolan</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Koordinasi pimpinan &amp; pengumuman</p>
              </button>
            </>
          )}
          {user.role === 'sekretariat_nasional' && (
            <>
              <button type="button" onClick={() => navigate('/mitra-kelola')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5"><Building2 className="w-3.5 h-3.5 text-[#0284C7]" /> Antrean Verifikasi Mitra</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{data.roleWorkspace?.secretariatSnapshot?.pendingPartnerAccounts ?? 0} akun · {data.summary.partnerProposalsPending ?? 0} proposal</p>
              </button>
              <button type="button" onClick={() => navigate('/persuratan')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Persuratan &amp; Disposisi</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{data.roleWorkspace?.secretariatSnapshot?.incomingCorrespondence ?? 0} surat aktif / disposisi</p>
              </button>
              <button type="button" onClick={() => navigate('/personalia')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Personalia &amp; SK Duta</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{data.roleWorkspace?.secretariatSnapshot?.pendingAccountRequests ?? 0} permintaan akun menunggu</p>
              </button>
              <button type="button" onClick={() => navigate('/pusat-dokumen')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Pusat Dokumen &amp; Watermark</p>
                <p className="text-[11px] text-slate-500 mt-0.5">TTE internal &amp; PDF watermark logo</p>
              </button>
            </>
          )}
          {user.role === 'koordinator_wilayah' && (
            <>
              <button type="button" onClick={() => navigate('/wilayah')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Wilayah {user.provinceName || 'Provinsi'}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{data.roleWorkspace?.korwilProvinceSummary?.activeDutaCount ?? data.summary.activeDuta} Duta aktif di wilayah</p>
              </button>
              <button type="button" onClick={() => navigate('/laporan-koordinator')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Laporan Koordinator</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{data.roleWorkspace?.korwilProvinceSummary?.coordinatorReportsCount ?? 0} laporan dikirim</p>
              </button>
              <button type="button" onClick={() => navigate('/laporan-kegiatan')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Review LKL Wilayah</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{data.summary.pendingLkl} laporan menunggu telaah</p>
              </button>
              <button type="button" onClick={() => navigate('/obrolan')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Forum Korwil &amp; Obrolan</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Koordinasi provinsi &amp; chat langsung</p>
              </button>
            </>
          )}
          {user.role === 'duta' && (
            <>
              <button type="button" onClick={() => navigate('/proposal/baru')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Ajukan Proposal Baru</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Otomatisasi draf &amp; ekstrak PDF</p>
              </button>
              <button type="button" onClick={() => navigate('/laporan-kegiatan/baru')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Kirim LKL Kegiatan</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Dokumentasi &amp; koordinat wilayah</p>
              </button>
              <button type="button" onClick={() => navigate('/tugas-saya')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Tugas Saya</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{myTasks.length} tugas aktif Anda</p>
              </button>
              <button type="button" onClick={() => navigate('/obrolan')} className="p-3 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.04] text-left hover:border-[#0284C7]">
                <p className="font-bold text-slate-900 dark:text-white">Ruang Obrolan</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Chat pribadi, grup wilayah &amp; channel</p>
              </button>
            </>
          )}
        </div>
      </GlassCard>

      {dashboardActions.length > 0 && (
        <GlassCard className="p-4 sm:p-5 space-y-3 border-sky-200 dark:border-sky-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#0284C7]" /> Prioritas Hari Ini (Antrean Perlu Tindakan)
            </h2>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {dashboardActions.length} item prioritas
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {dashboardActions.map((act) => (
              <div
                key={act.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-3.5 flex flex-col justify-between gap-2.5 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        act.priority === 'kritis'
                          ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                          : act.priority === 'tinggi'
                          ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                          : 'bg-sky-50 dark:bg-sky-950/60 text-[#0284C7]'
                      }`}
                    >
                      {act.priority}
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">{act.count}</span>
                  </div>
                  <p className="font-bold text-slate-900 dark:text-white">{act.title}</p>
                  <p className="text-slate-600 dark:text-slate-300 leading-snug">{act.detail}</p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(act.targetPath)}
                  className="inline-flex items-center gap-1 font-semibold text-[#0284C7] hover:underline self-start"
                >
                  <span>{act.ctaLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* First-Time Onboarding Walkthrough (Dismissible) */}
      {!onboardingDone && (
        <GlassCard className="p-5 border-sky-200 dark:border-sky-800/80">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-3 flex-1">
              <div>
                <p className="text-xs font-semibold text-[#0284C7]">Panduan Memulai Portal SATU DPBI</p>
                <h2 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                  Tiga Langkah Cepat untuk Peran {user.roleLabel}
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <button
                  type="button"
                  onClick={() => navigate('/personalia')}
                  className="text-left p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <p className="font-semibold text-slate-900 dark:text-white">01. Periksa Data Profil</p>
                  <p className="text-slate-500 dark:text-slate-400 mt-1">
                    Pastikan identitas, sekolah, foto profil, dan status verifikasi Anda sudah mutakhir.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => navigate(can('proposal', 'view') ? '/proposal' : '/kalender')}
                  className="text-left p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <p className="font-semibold text-slate-900 dark:text-white">02. Kelola Alur Kerja</p>
                  <p className="text-slate-500 dark:text-slate-400 mt-1">
                    Ajukan atau tinjau Proposal, LKL, dan tenggat tugas melalui menu terstruktur di sidebar.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/pengaturan')}
                  className="text-left p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <p className="font-semibold text-slate-900 dark:text-white">03. Keamanan & Sesi</p>
                  <p className="text-slate-500 dark:text-slate-400 mt-1">
                    Pantau perangkat aktif dan perbarui kata sandi akun secara berkala di Pengaturan.
                  </p>
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissOnboarding}
              aria-label="Tutup panduan memulai"
              title="Tutup panduan memulai"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </GlassCard>
      )}

      {/* Recently Viewed Quick Strip */}
      {recentlyViewed.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-[#0284C7]" /> Terakhir dibuka:
          </span>
          {recentlyViewed.slice(0, 4).map((item, idx) => (
            <React.Fragment key={item.path}>
              {idx > 0 && <span aria-hidden="true">·</span>}
              <button
                type="button"
                onClick={() => navigate(item.path)}
                className="hover:text-[#0284C7] font-medium transition-colors"
              >
                {item.title}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}

      {data.earlySignals && data.earlySignals.length > 0 && (
        <GlassCard className="p-4 space-y-2.5 border border-amber-200/80 dark:border-amber-800/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              Sinyal Monitoring Otomatis (Berbasis Aturan — Memerlukan Verifikasi Pengurus)
            </h2>
            <span className="text-[11px] text-slate-500">Agregat non-PII</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            {data.earlySignals.map((sig) => (
              <div
                key={sig.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/50 p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {sig.ruleLabel} <span className="font-mono text-[#0284C7]">({sig.count})</span>
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 mt-0.5">{sig.detail}</p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(sig.path)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[#0284C7] font-semibold shrink-0"
                >
                  Periksa
                </button>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* 4 Clickable KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={() => navigate(kpi.path)}
            className="motion-card text-left glass-surface rounded-xl p-5 hover:border-[#0284C7] group"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</p>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#0284C7] transition-colors" />
            </div>
            <p className="font-mono text-3xl font-bold text-slate-900 dark:text-white mt-2 tabular-nums">
              {kpi.value}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{kpi.sub}</p>
          </button>
        ))}
      </div>

      {/* Widget Tugas Saya & Perlu Tindakan */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ListTodo className="w-4 h-4 text-[#0284C7]" /> Tugas Saya
            </h2>
            <button type="button" onClick={() => navigate('/tugas-saya')} className="text-xs font-semibold text-[#0284C7] hover:underline">
              Buka Tugas Saya
            </button>
          </div>
          {myTasks.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">
              Tidak ada tugas aktif yang tertaut langsung ke akun Anda saat ini.
            </p>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
              {myTasks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => navigate(`/tugas/${t.id}`)}
                  className="w-full text-left py-2 flex items-center justify-between gap-2 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg px-1"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate text-slate-900 dark:text-white">{t.title}</p>
                    <p className="text-[11px] text-slate-500">Tenggat {formatTanggalIndonesia(t.deadline)} · Prioritas {t.priority}</p>
                  </div>
                  <StatusIndicator status={t.status} />
                </button>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Inbox className="w-4 h-4 text-amber-500" /> Perlu Tindakan Cepat
            </h2>
            {can('persetujuan', 'view') && (
              <button type="button" onClick={() => navigate('/persetujuan')} className="text-xs font-semibold text-[#0284C7] hover:underline">
                Pusat Persetujuan
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => navigate('/proposal')}
              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-left hover:border-[#0284C7]"
            >
              <p className="text-[11px] text-slate-500">Proposal Berjalan</p>
              <p className="font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums">{data.summary.pendingProposals}</p>
              <span className="text-[11px] text-[#0284C7] font-semibold">Tinjau Proposal →</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/laporan-kegiatan')}
              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-left hover:border-[#0284C7]"
            >
              <p className="text-[11px] text-slate-500">LKL Menunggu</p>
              <p className="font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums">{data.summary.pendingLkl}</p>
              <span className="text-[11px] text-[#0284C7] font-semibold">Periksa LKL →</span>
            </button>
            <button
              type="button"
              onClick={() => navigate(can('program', 'view') ? '/program' : '/tugas')}
              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-left hover:border-[#0284C7]"
            >
              <p className="text-[11px] text-slate-500">Tugas Terlambat</p>
              <p className="font-mono text-lg font-bold text-amber-600 tabular-nums">{data.summary.overdueTasks}</p>
              <span className="text-[11px] text-[#0284C7] font-semibold">Selesaikan →</span>
            </button>
          </div>
        </GlassCard>
      </div>

      {/* Analitik Kinerja & Jejak Kontribusi Terverifikasi */}
      {data.analytics && (
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Award className="w-4 h-4 text-[#0284C7]" /> Analitik Kecepatan Layanan &amp; Jejak Kontribusi Terverifikasi
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Indikator kinerja operasional dalam rentang {data.analytics.daysWindow} hari terakhir berdasarkan rekam data sah.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.05] p-0.5 gap-0.5">
              {([7, 30, 90] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setDaysWindow(w)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold tabular-nums transition-colors ${
                    daysWindow === w
                      ? 'bg-[#0284C7] text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {w} Hari
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
              <p className="text-slate-500 dark:text-slate-400">Rasio Persetujuan &amp; Penerimaan</p>
              <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {data.analytics.approvalPassRatePct}%
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {data.analytics.approvedProposalsInWindow}/{data.analytics.proposalsInWindow} proposal · {data.analytics.approvedLklInWindow}/{data.analytics.lklInWindow} LKL
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
              <p className="text-slate-500 dark:text-slate-400">Rata-rata Waktu Keputusan</p>
              <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {data.analytics.avgDecisionHours === null
                  ? 'Belum ada'
                  : data.analytics.avgDecisionHours < 0.1
                    ? '< 0.1 jam'
                    : `${data.analytics.avgDecisionHours} jam`}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Target SLA persetujuan standar ≤ 72 jam</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
              <p className="text-slate-500 dark:text-slate-400">Antrean Lewat Tenggat SLA</p>
              <p
                className={`font-mono text-2xl font-bold mt-1 tabular-nums ${
                  data.analytics.overdueSlaCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {data.analytics.overdueSlaCount} item
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {can('persetujuan', 'view') ? (
                  <button type="button" onClick={() => navigate('/persetujuan')} className="text-[#0284C7] font-semibold hover:underline">
                    Pantau di Pusat Persetujuan
                  </button>
                ) : (
                  'Pemantauan ketepatan waktu layanan'
                )}
              </p>
            </div>
          </div>

          {data.analytics.contributionBadges.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
              {data.analytics.contributionBadges.map((b) => (
                <div
                  key={b.code}
                  className="rounded-xl border border-sky-200/80 dark:border-sky-800/70 bg-sky-50/50 dark:bg-sky-950/30 p-3.5 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">{b.label}</span>
                    <span className="font-mono text-[11px] font-bold text-[#0284C7] tabular-nums">{b.metric}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">{b.detail}</p>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {/* Fokus Bidang Saya (Pengurus Nasional) */}
      {user.role === 'pengurus_nasional' && data.bidangScope && (
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
                <Briefcase className="w-4 h-4 shrink-0" />
                <span>Fokus Bidang Saya · Pengurus Nasional</span>
              </div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {data.bidangScope.label}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {data.bidangScope.description}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/proposal')}
              className="text-left rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/50 hover:border-[#0284C7] px-4 py-3 transition-colors shrink-0"
            >
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Proposal Relevan Menunggu
              </p>
              <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {data.bidangScope.scopedPendingProposals}
              </p>
              <p className="text-[11px] font-semibold text-[#0284C7] mt-0.5">Buka daftar proposal</p>
            </button>
          </div>
          <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
              Modul Prioritas Bidang:
            </span>
            {data.bidangScope.primaryModules.map((mod) => {
              const target = MODULE_LINKS[mod];
              if (!target) return null;
              return (
                <button
                  key={mod}
                  type="button"
                  onClick={() => navigate(target.path)}
                  className="motion-cta cursor-pointer px-3 py-1.5 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/85 dark:bg-white/[0.06] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7] hover:text-[#0284C7] dark:hover:text-sky-300 transition-colors whitespace-nowrap shrink-0"
                >
                  {target.label}
                </button>
              );
            })}
          </div>
        </GlassCard>
      )}

      {/* Priority Attention Center + Tasks Due + Upcoming Agenda */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <GlassCard className="lg:col-span-5 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Pusat Perhatian</h2>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">{data.attentionItems.length} item</span>
          </div>
          {data.attentionItems.length === 0 ? (
            <div className="py-6 text-center space-y-1">
              <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
              <p className="text-xs text-slate-500">Seluruh proses administrasi berjalan tanpa tunggakan prioritas.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
              {data.attentionItems.map((item) => (
                <div key={item.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusIndicator status={item.level} />
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">{item.title}</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{item.detail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(item.path)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-[#0284C7] hover:text-white text-xs font-semibold shrink-0 transition-colors"
                  >
                    Buka
                  </button>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="lg:col-span-4 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <ListTodo className="w-4 h-4 text-[#0284C7]" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Tugas & Tenggat Waktu</h2>
            </div>
            <button type="button" onClick={() => navigate('/tugas')} className="text-xs font-semibold text-[#0284C7] hover:underline">
              Semua Tugas
            </button>
          </div>
          {tasksDue.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">Tidak ada tugas aktif yang mendekati tenggat.</p>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
              {tasksDue.map((task) => {
                const isOverdue = task.deadline < new Date().toISOString().slice(0, 10);
                return (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => navigate('/tugas')}
                    className="w-full text-left py-2.5 hover:bg-slate-50/60 dark:hover:bg-slate-800/40 rounded-lg px-1 transition-colors"
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{task.title}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      Prioritas {task.priority} · Tenggat{' '}
                      <span className={isOverdue ? 'text-rose-600 font-semibold' : ''}>
                        {formatTanggalIndonesia(task.deadline)}
                      </span>
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </GlassCard>

        <GlassCard className="lg:col-span-3 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#0284C7]" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Agenda Mendatang</h2>
            </div>
            <button type="button" onClick={() => navigate('/kalender')} className="text-xs font-semibold text-[#0284C7] hover:underline">
              Kalender
            </button>
          </div>
          {data.upcomingEvents.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">Belum ada agenda terjadwal.</p>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
              {data.upcomingEvents.map((ev) => (
                <div key={ev.id} className="py-2.5">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">{ev.title}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {ev.category} · {formatTanggalIndonesia(ev.startAt, true)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Interactive 38-Province Map (Shown for Command Center & Regional/National roles) */}
      {(isCommandCenter || can('wilayah', 'view')) && (
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Peta Persebaran 38 Provinsi Indonesia
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Visualisasi status kepengurusan dan aktivitas wilayah secara terpadu.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/wilayah')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7]"
            >
              <MapPin className="w-3.5 h-3.5 text-[#0284C7]" /> Kelola Daftar Wilayah
            </button>
          </div>

          <IndonesiaMap
            provinces={provinces}
            selectedCode={selectedProv?.code ?? null}
            onSelect={(prov) => setSelectedProv(prov)}
          />

          {selectedProv && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {selectedProv.name} ({selectedProv.island})
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  Koordinator: {selectedProv.coordinatorName || 'Belum ditetapkan'} · Catatan: {selectedProv.coachingNote || 'Tidak ada catatan khusus'}
                </p>
              </div>
              <div className="flex items-center gap-4 tabular-nums font-medium">
                <span><Users className="w-3.5 h-3.5 inline mr-1 text-[#0284C7]" />{selectedProv.activeDutaCount} Duta</span>
                <span><FileCheck2 className="w-3.5 h-3.5 inline mr-1 text-[#0284C7]" />{selectedProv.proposalCount} Proposal</span>
                <span>{selectedProv.lklCount} LKL</span>
              </div>
            </div>
          )}
        </GlassCard>
      )}

      {/* Charts + Activity Timeline (Cross-province charts hidden for personal Duta/Alumni workspaces) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {!isPersonalRole && data.charts.topProvinceActivities.length > 0 && (
          <GlassCard className="lg:col-span-6 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {user.role === 'koordinator_wilayah' ? `Aktivitas Proposal & LKL ${user.provinceName || 'Wilayah'}` : 'Aktivitas Proposal & LKL per Provinsi'}
              </h2>
              <span className="text-xs text-slate-500">Data langsung database</span>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.charts.topProvinceActivities} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b833" />
                  <XAxis dataKey="provinceName" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="proposalCount" name="Proposal" fill="#0284C7" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="lklCount" name="LKL" fill="#38BDF8" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </GlassCard>
        )}

        <GlassCard className={`${!isPersonalRole && data.charts.topProvinceActivities.length > 0 ? 'lg:col-span-6' : 'lg:col-span-12'} p-5 space-y-4`}>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {isPersonalRole ? 'Aktivitas & Pembaruan Terkini Saya' : 'Aktivitas Organisasi Terbaru'}
            </h2>
            {!isPersonalRole && data.summary.totalStorageBytes > 0 && (
              <span className="text-xs text-slate-500 tabular-nums">
                Storage: {formatMb(data.summary.totalStorageBytes)}
              </span>
            )}
          </div>
          <div className="divide-y divide-slate-200/60 dark:divide-slate-800 max-h-64 overflow-y-auto">
            {data.recentActivities.map((act) => (
              <div key={act.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{act.title}</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">{act.description}</p>
                  <p className="text-[10px] text-slate-400 mt-1 tabular-nums">
                    {act.category} · {act.actorName}{act.provinceName ? ` · ${act.provinceName}` : ''} · {formatWibRelative(act.createdAt, now)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(act.relatedPath)}
                  className="text-xs font-semibold text-[#0284C7] hover:underline shrink-0"
                >
                  Buka
                </button>
              </div>
            ))}
          </div>
        </GlassCard>
      </div>
      {/* Ringkasan Lintas Modul */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <button
          type="button"
          onClick={() => navigate('/program')}
          className="glass-surface rounded-xl p-4 text-left hover:border-[#0284C7] transition-colors"
        >
          <p className="text-slate-500">Program Aktif</p>
          <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {data.summary.activeProgramsCount ?? 0}
          </p>
        </button>
        <button
          type="button"
          onClick={() => navigate('/kendala')}
          className="glass-surface rounded-xl p-4 text-left hover:border-[#0284C7] transition-colors"
        >
          <p className="text-slate-500">{isPersonalRole ? 'Tiket Bantuan Saya' : 'Tiket Kendala Terbuka'}</p>
          <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {data.summary.openTicketsCount ?? 0}
          </p>
        </button>
        {!isPersonalRole ? (
          <button
            type="button"
            onClick={() => navigate('/mitra-kelola')}
            className="glass-surface rounded-xl p-4 text-left hover:border-[#0284C7] transition-colors"
          >
            <p className="text-slate-500">Usulan Mitra Menunggu</p>
            <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
              {data.summary.partnerProposalsPending ?? 0}
            </p>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => navigate('/obrolan')}
            className="glass-surface rounded-xl p-4 text-left hover:border-[#0284C7] transition-colors"
          >
            <p className="text-slate-500">Pusat Komunikasi</p>
            <p className="font-mono text-sm font-bold text-[#0284C7] mt-2">
              Buka Obrolan &amp; Channel
            </p>
          </button>
        )}
        <button
          type="button"
          onClick={() => navigate('/kalender')}
          className="glass-surface rounded-xl p-4 text-left hover:border-[#0284C7] transition-colors"
        >
          <p className="text-slate-500">Agenda Mendatang</p>
          <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {data.summary.upcomingAgendaCount ?? data.upcomingEvents.length}
          </p>
        </button>
      </div>

      {((data.recentDocuments && data.recentDocuments.length > 0) ||
        (data.recentPublications && data.recentPublications.length > 0)) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <GlassCard className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Dokumen Resmi Terbaru</h2>
              <button
                type="button"
                onClick={() => navigate('/dokumen')}
                className="text-xs font-semibold text-[#0284C7] hover:underline"
              >
                Semua Dokumen ({data.summary.recentDocsCount ?? 0})
              </button>
            </div>
            {!data.recentDocuments || data.recentDocuments.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">Belum ada dokumen terbaru.</p>
            ) : (
              <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                {data.recentDocuments.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => navigate(`/dokumen/${doc.id}`)}
                    className="w-full text-left py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg px-1"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{doc.title}</p>
                      <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {doc.documentNumber} · {doc.category} · {formatTanggalIndonesia(doc.issuedDate)}
                      </p>
                    </div>
                    <StatusIndicator status={doc.status} />
                  </button>
                ))}
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Publikasi Editorial Terbaru</h2>
              <button
                type="button"
                onClick={() => navigate('/studio-konten')}
                className="text-xs font-semibold text-[#0284C7] hover:underline"
              >
                Studio Konten ({data.summary.recentPublicationsCount ?? 0})
              </button>
            </div>
            {!data.recentPublications || data.recentPublications.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">Belum ada publikasi terbit.</p>
            ) : (
              <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                {data.recentPublications.map((pub) => {
                  const targetPath =
                    pub.contentType === 'opini'
                      ? `/opini/${pub.slug}`
                      : pub.contentType === 'artikel'
                      ? `/artikel/${pub.slug}`
                      : `/berita/${pub.slug}`;
                  return (
                    <button
                      key={pub.id}
                      type="button"
                      onClick={() => navigate(targetPath)}
                      className="w-full text-left py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg px-1"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{pub.title}</p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          {pub.contentType === 'opini' ? 'Opini Publik' : pub.contentType === 'artikel' ? 'Artikel' : 'Berita'} ·{' '}
                          {pub.category} · {pub.viewsCount} pembaca
                        </p>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </button>
                  );
                })}
              </div>
            )}
          </GlassCard>
        </div>
      )}
    </div>
  );
}
