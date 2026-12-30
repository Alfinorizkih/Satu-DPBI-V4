import React, { useState } from 'react';
import {
  Activity,
  AlertOctagon,
  BookOpen,
  ChevronDown,
  Database,
  FileDown,
  FileUp,
  HardDrive,
  KeyRound,
  Layers,
  ListChecks,
  Mail,
  RefreshCw,
  ScrollText,
  Server,
  ShieldCheck,
  Terminal,
  Users,
  Webhook,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ErrorView } from '../../components/ui';

export type AdminApiSection =
  | 'overview'
  | 'applications'
  | 'application_detail'
  | 'keys'
  | 'scopes'
  | 'database'
  | 'database_app'
  | 'storage'
  | 'storage_app'
  | 'email'
  | 'import'
  | 'export'
  | 'webhooks'
  | 'queues'
  | 'selection_sync'
  | 'monitoring'
  | 'backups'
  | 'incidents'
  | 'audit'
  | 'documentation';

interface NavGroup {
  label: string;
  items: Array<{
    section: AdminApiSection;
    matchSections?: AdminApiSection[];
    label: string;
    path: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}

const ADMIN_API_NAV: NavGroup[] = [
  {
    label: 'Tata Kelola',
    items: [
      { section: 'overview', label: 'Ringkasan Platform', path: '/admin/api', icon: Layers },
      {
        section: 'applications',
        matchSections: ['applications', 'application_detail'],
        label: 'Aplikasi Terdaftar',
        path: '/admin/api/applications',
        icon: Server,
      },
      { section: 'keys', label: 'API Key & Token', path: '/admin/api/keys', icon: KeyRound },
      { section: 'scopes', label: 'Scope & Izin', path: '/admin/api/scopes', icon: ShieldCheck },
    ],
  },
  {
    label: 'Data & Storage',
    items: [
      {
        section: 'database',
        matchSections: ['database', 'database_app'],
        label: 'DBaaS Terisolasi',
        path: '/admin/api/database',
        icon: Database,
      },
      {
        section: 'storage',
        matchSections: ['storage', 'storage_app'],
        label: 'Object Storage',
        path: '/admin/api/storage',
        icon: HardDrive,
      },
    ],
  },
  {
    label: 'Layanan Platform',
    items: [
      { section: 'email', label: 'Email Service', path: '/admin/api/email', icon: Mail },
      { section: 'import', label: 'Import Engine', path: '/admin/api/import', icon: FileUp },
      { section: 'export', label: 'Export Engine', path: '/admin/api/export', icon: FileDown },
      { section: 'webhooks', label: 'Webhooks 2-Arah', path: '/admin/api/webhooks', icon: Webhook },
      { section: 'queues', label: 'Antrean & Worker', path: '/admin/api/queues', icon: ListChecks },
      { section: 'selection_sync', label: 'Seleksi & Sinkron', path: '/admin/api/selection-sync', icon: Users },
    ],
  },
  {
    label: 'Reliabilitas',
    items: [
      { section: 'monitoring', label: 'Monitoring Server', path: '/admin/api/monitoring', icon: Activity },
      { section: 'backups', label: 'Backup & Restore', path: '/admin/api/backups', icon: RefreshCw },
      { section: 'incidents', label: 'Insiden & Alert', path: '/admin/api/incidents', icon: AlertOctagon },
      { section: 'audit', label: 'Audit & Log API', path: '/admin/api/audit', icon: ScrollText },
      { section: 'documentation', label: 'OpenAPI & Konsol', path: '/admin/api/documentation', icon: BookOpen },
    ],
  },
];

export function formatBytes(bytes: number | null | undefined): string {
  const b = Number(bytes || 0);
  if (!Number.isFinite(b) || b <= 0) return '0 B';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function DotStatus({
  state,
  label,
}: {
  state: 'ok' | 'warn' | 'bad' | 'muted';
  label: string;
}) {
  const dotColor =
    state === 'ok'
      ? 'bg-emerald-600 dark:bg-emerald-400'
      : state === 'warn'
      ? 'bg-amber-600 dark:bg-amber-400'
      : state === 'bad'
      ? 'bg-red-600 dark:bg-red-400'
      : 'bg-slate-400 dark:bg-slate-500';
  const textColor =
    state === 'ok'
      ? 'text-emerald-700 dark:text-emerald-300'
      : state === 'warn'
      ? 'text-amber-700 dark:text-amber-300'
      : state === 'bad'
      ? 'text-red-700 dark:text-red-300'
      : 'text-slate-600 dark:text-slate-400';

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${textColor}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function approvalStateKind(status: string): 'ok' | 'warn' | 'bad' | 'muted' {
  const s = String(status || '').toLowerCase();
  if (s === 'aktif' || s === 'disetujui' || s === 'resolved' || s === 'completed' || s === 'accepted' || s === 'delivered' || s === 'lulus') {
    return 'ok';
  }
  if (s === 'menunggu_persetujuan' || s === 'menunggu' || s === 'retry_waiting' || s === 'queued' || s === 'investigating' || s === 'identified' || s === 'monitoring') {
    return 'warn';
  }
  if (s === 'ditangguhkan' || s === 'dicabut' || s === 'dead_lettered' || s === 'failed' || s === 'rejected_signature' || s === 'tidak_lulus' || s === 'kritis' || s === 'tinggi') {
    return 'bad';
  }
  return 'muted';
}

export function AdminApiShell({
  activeSection,
  title,
  subtitle,
  actions,
  children,
}: {
  activeSection: AdminApiSection;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { user, navigate } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (!user || user.role !== 'super_admin') {
    return (
      <ErrorView
        code={403}
        title="Akses Khusus Super Admin (403)"
        message="Pusat Infrastruktur API & Platform Terpusat hanya dapat diakses oleh akun Super Admin."
        onBack={() => navigate('/beranda')}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header & Breadcrumbs */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mb-1.5">
            <button
              type="button"
              onClick={() => navigate('/admin/api')}
              className="hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              Infrastruktur API
            </button>
            <span aria-hidden="true">/</span>
            <span className="text-slate-800 dark:text-slate-200 font-medium truncate">{title}</span>
          </nav>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            {title}
          </h1>
          {subtitle ? (
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">{subtitle}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/pengaturan/integrasi')}
            className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Gateway Legacy</span>
          </button>
          {actions}
        </div>
      </div>

      {/* Mobile Sub-Navigation Toggle */}
      <div className="lg:hidden">
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-expanded={mobileMenuOpen}
          className="w-full flex items-center justify-between px-4 py-2.5 text-sm font-medium bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
        >
          <span>Menu Infrastruktur API ({title})</span>
          <ChevronDown className={`w-4 h-4 transition-transform ${mobileMenuOpen ? 'rotate-180' : ''}`} />
        </button>
        {mobileMenuOpen ? (
          <div className="mt-2 p-3 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-lg grid grid-cols-2 gap-1.5">
            {ADMIN_API_NAV.flatMap((g) => g.items).map((item) => {
              const Icon = item.icon;
              const active =
                item.section === activeSection ||
                Boolean(item.matchSections?.includes(activeSection));
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    navigate(item.path);
                  }}
                  className={`flex items-center gap-2 px-2.5 py-2 text-xs font-medium rounded-md text-left transition-colors ${
                    active
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Desktop Split: Left Sub-Nav Rail + Main Content */}
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        <aside className="hidden lg:block w-56 shrink-0 sticky top-20 space-y-5 border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111318] rounded-xl p-3">
          {ADMIN_API_NAV.map((group) => (
            <div key={group.label}>
              <p className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 tracking-wide">
                {group.label}
              </p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    item.section === activeSection ||
                    Boolean(item.matchSections?.includes(activeSection));
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => navigate(item.path)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors text-left ${
                        active
                          ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </aside>

        <div className="flex-1 min-w-0 w-full space-y-6">{children}</div>
      </div>
    </div>
  );
}
