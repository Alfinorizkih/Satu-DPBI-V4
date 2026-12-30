import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  Award,
  BarChart3,
  Bell,
  Building2,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FolderOpen,
  Globe,
  GraduationCap,
  HelpCircle,
  Home,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  ListTodo,
  LogOut,
  Mail,
  Map as MapIcon,
  Megaphone,
  Menu,
  MessageSquare,
  Moon,
  Search,
  ServerCog,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Trash2,
  UserCheck,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet, apiPost, apiUrl } from '../lib/api';
import { flushLklSyncQueue, loadLklSyncQueue, usePwaInstall } from '../lib/pwa';
import type { ModuleCode, NotificationRecord, PermissionAction } from '../lib/types';
import { getRouteTitle, resolveBaseNavPath } from '../lib/routes';
import { resolveMobileBottomTabs, type MobileTabIcon } from '../lib/navigation';
import { CommandPalette } from './CommandPalette';
import { ContextualHelpDrawer, RoleTourModal } from './HelpTourDrawer';
import { OfflineBanner } from './ui';
import { OfflineSyncStatusStrip } from './ui/PageScaffold';
import { formatWibRelative } from '../lib/wib';

const MOBILE_TAB_ICONS: Record<MobileTabIcon, React.ComponentType<{ className?: string }>> = {
  home: Home,
  dashboard: LayoutDashboard,
  tasks: CheckSquare,
  proposal: FileCheck2,
  lkl: ClipboardCheck,
  approval: CheckCircle2,
  regions: MapIcon,
  personnel: Users,
  correspondence: FileSpreadsheet,
  archive: Archive,
  documents: FolderOpen,
  chat: MessageSquare,
  settings: Settings,
};

interface NavItem {
  label: string;
  path: string;
  module?: ModuleCode;
  action?: PermissionAction;
  canShow?: (user: { role: string; bidang?: string | null } | null, can: (m: ModuleCode, a: PermissionAction) => boolean) => boolean;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavGroup {
  id: string;
  group: string;
  collapsible?: boolean;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'utama',
    group: 'Utama',
    items: [
      { label: 'Beranda Saya', path: '/beranda', module: 'dashboard', icon: Home },
      { label: 'Dashboard', path: '/dashboard', module: 'dashboard', icon: LayoutDashboard },
      { label: 'Analitik Dampak', path: '/analitik', module: 'dashboard', icon: BarChart3 },
      { label: 'Aktivitas Saya', path: '/aktivitas-saya', module: 'dashboard', icon: Activity },
      { label: 'Tugas Saya', path: '/tugas-saya', module: 'tugas', icon: CheckSquare },
    ],
  },
  {
    id: 'organisasi',
    group: 'Organisasi',
    collapsible: true,
    items: [
      { label: 'Personalia', path: '/personalia', module: 'personalia', icon: Users },
      { label: 'Wilayah', path: '/wilayah', module: 'wilayah', icon: MapIcon },
      { label: 'Angkatan', path: '/angkatan', module: 'angkatan', icon: Award },
      { label: 'Alumni', path: '/alumni', module: 'arsip', icon: GraduationCap },
      { label: 'Struktur Organisasi', path: '/organisasi', module: 'organisasi', icon: Building2 },
      {
        label: 'Pengurus Wilayah',
        path: '/pengurus-wilayah',
        icon: UserCheck,
        canShow: (u) =>
          Boolean(
            u &&
              ['koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'wakil_super_admin', 'super_admin'].includes(u.role)
          ),
      },
    ],
  },
  {
    id: 'operasional',
    group: 'Operasional',
    collapsible: true,
    items: [
      { label: 'Pusat Persetujuan', path: '/persetujuan', module: 'persetujuan', icon: CheckCircle2 },
      { label: 'Program Unggulan', path: '/program', module: 'program', icon: Sparkles },
      { label: 'Proposal', path: '/proposal', module: 'proposal', icon: FileCheck2 },
      { label: 'Laporan Kegiatan', path: '/laporan-kegiatan', module: 'lkl', icon: ClipboardCheck },
      { label: 'Laporan Koordinator', path: '/laporan-koordinator', module: 'laporan_koordinator', icon: FileSpreadsheet },
      { label: 'Tugas', path: '/tugas', module: 'tugas', icon: ListTodo },
      { label: 'Kalender', path: '/kalender', module: 'kalender', icon: Calendar },
    ],
  },
  {
    id: 'informasi',
    group: 'Informasi',
    collapsible: true,
    items: [
      { label: 'Persuratan & Disposisi', path: '/persuratan', module: 'persuratan', icon: FileSpreadsheet },
      { label: 'Pusat Email', path: '/email', module: 'email', icon: Mail },
      { label: 'Pengumuman', path: '/pengumuman', module: 'pengumuman', icon: Megaphone },
      {
        label: 'Konten & Publikasi',
        path: '/studio-konten',
        icon: Sparkles,
        canShow: (u) =>
          Boolean(
            u &&
              ['duta', 'koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'wakil_super_admin', 'super_admin'].includes(u.role)
          ),
      },
      {
        label: 'Kalender Editorial',
        path: '/kalendar-editorial',
        icon: Calendar,
        canShow: (u) =>
          Boolean(
            u &&
              ['duta', 'koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'wakil_super_admin', 'super_admin'].includes(u.role)
          ),
      },
      {
        label: 'Pustaka Media',
        path: '/pustaka-media',
        icon: FolderOpen,
        canShow: (u) =>
          Boolean(
            u &&
              ['duta', 'koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'wakil_super_admin', 'super_admin'].includes(u.role)
          ),
      },
      {
        label: 'Analitik Konten',
        path: '/analitik-konten',
        icon: BarChart3,
        canShow: (u) =>
          Boolean(
            u &&
              ['koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'wakil_super_admin', 'super_admin'].includes(u.role)
          ),
      },
      {
        label: 'Formulir Builder',
        path: '/formulir-builder',
        icon: ClipboardCheck,
        canShow: (u) =>
          Boolean(
            u &&
              ['koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'wakil_super_admin', 'super_admin'].includes(u.role)
          ),
      },
      {
        label: 'Galeri Nusantara',
        path: '/galeri-admin',
        icon: Globe,
        canShow: (u) =>
          Boolean(
            u &&
              ['koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'wakil_super_admin', 'super_admin'].includes(u.role)
          ),
      },
      {
        label: 'Portal Kemitraan',
        path: '/mitra-kelola',
        icon: Building2,
        canShow: (u) =>
          Boolean(
            u &&
              ['koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'wakil_super_admin', 'super_admin'].includes(u.role)
          ),
      },
      { label: 'Notifikasi', path: '/notifikasi', icon: Bell },
      { label: 'Ruang Obrolan', path: '/obrolan', icon: MessageSquare },
      { label: 'Pusat Dokumen Resmi & TTE', path: '/pusat-dokumen', module: 'dokumen', icon: FileCheck2 },
      { label: 'Pustaka Dokumen & SOP', path: '/dokumen', module: 'dokumen', icon: FolderOpen },
      { label: 'Arsip', path: '/arsip', module: 'arsip', icon: Archive },
      { label: 'Pusat Bantuan', path: '/bantuan', icon: HelpCircle },
      { label: 'Pusat Kendala', path: '/kendala', icon: LifeBuoy },
    ],
  },
  {
    id: 'pengelolaan',
    group: 'Pengelolaan',
    collapsible: true,
    items: [
      { label: 'Pengguna', path: '/pengaturan/pengguna', module: 'pengaturan', action: 'manage', icon: Users },
      { label: 'Hak Akses', path: '/pengaturan/hak-akses', module: 'pengaturan', icon: KeyRound },
      { label: 'Pengaturan', path: '/pengaturan', module: 'pengaturan', icon: Settings },
      {
        label: 'CMS & Website Publik',
        path: '/pengaturan/cms',
        icon: Globe,
        canShow: (u, checkCan) =>
          checkCan('pengaturan', 'manage') ||
          u?.role === 'sekretariat_nasional' ||
          (u?.role === 'pengurus_nasional' && (u.bidang || '').toLowerCase().includes('media')),
      },
      {
        label: 'Pusat Infrastruktur API',
        path: '/admin/api',
        icon: ServerCog,
        canShow: (u) => u?.role === 'super_admin',
      },
      {
        label: 'API Integration Center',
        path: '/pengaturan/integrasi',
        icon: KeyRound,
        canShow: (u) => u?.role === 'super_admin',
      },
      { label: 'Pusat Otomatisasi', path: '/otomatisasi', module: 'sistem', icon: Workflow },
      { label: 'Sampah & Hapus Massal', path: '/sampah', module: 'sistem', icon: Trash2 },
      { label: 'Audit Log', path: '/audit-log', module: 'sistem', icon: ShieldCheck },
      { label: 'Status Sistem', path: '/status-sistem', module: 'sistem', icon: ServerCog },
      { label: 'Perlindungan', path: '/perlindungan', module: 'perlindungan', icon: ShieldAlert },
      { label: 'Evaluasi', path: '/evaluasi', module: 'evaluasi', icon: Award },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    user,
    currentPath,
    navigate,
    theme,
    toggleTheme,
    logout,
    can,
    isDemoMode,
    offline,
    refreshUser,
    idleWarningSecondsLeft,
    extendSession,
    appVersion,
    maintenanceMode,
    maintenanceMessage,
    preferences,
    toggleFavoritePath,
    setHelpDrawerOpen,
  } = useAuth();

  const { canInstall, online: pwaOnline, promptInstall } = usePwaInstall();
  const [lklQueueCount, setLklQueueCount] = useState(0);
  const [syncingLkl, setSyncingLkl] = useState(false);

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [chatUnreadCount, setChatUnreadCount] = useState(0);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!user?.id) {
      setLklQueueCount(0);
      return;
    }
    setLklQueueCount(loadLklSyncQueue(user.id).length);
  }, [user?.id, currentPath, offline, pwaOnline]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (notifOpen && notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (profileOpen && profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [notifOpen, profileOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    let blurTimer: number | undefined;
    const isTextControl = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName.toLowerCase();
      if (tag === 'textarea' || tag === 'select') return true;
      if (tag === 'input') {
        const type = (el as HTMLInputElement).type.toLowerCase();
        return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color'].includes(type);
      }
      return el.isContentEditable;
    };
    const onFocusIn = (e: FocusEvent) => {
      if (blurTimer) window.clearTimeout(blurTimer);
      if (window.innerWidth < 1024 && isTextControl(e.target)) {
        setKeyboardFocused(true);
      }
    };
    const onFocusOut = () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        if (!isTextControl(document.activeElement)) {
          setKeyboardFocused(false);
        }
      }, 90);
    };
    window.addEventListener('focusin', onFocusIn);
    window.addEventListener('focusout', onFocusOut);
    return () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      window.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const fetchCounters = () => {
      apiGet<{ notifications: NotificationRecord[] }>('/api/notifications')
        .then((d) => {
          if (active) setNotifications(d.notifications);
        })
        .catch(() => {});
      apiGet<{ totalUnread: number }>('/api/chat/unread-summary')
        .then((c) => {
          if (active) setChatUnreadCount(Number(c?.totalUnread || 0));
        })
        .catch(() => {});
    };
    fetchCounters();
    const onUnreadRefresh = () => {
      apiGet<{ totalUnread: number }>('/api/chat/unread-summary')
        .then((c) => {
          if (active) setChatUnreadCount(Number(c?.totalUnread || 0));
        })
        .catch(() => {});
    };
    window.addEventListener('dpbi:chat-unread-refresh', onUnreadRefresh);
    const timer = window.setInterval(fetchCounters, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('dpbi:chat-unread-refresh', onUnreadRefresh);
    };
  }, [user, currentPath]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const markAllRead = async () => {
    try {
      await apiPost('/api/notifications/read-all');
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    } catch {
      // ignore
    }
  };

  const toggleGroup = (id: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const baseActivePath = resolveBaseNavPath(currentPath);
  const activeGroup = NAV_GROUPS.find((g) => g.items.some((i) => i.path === baseActivePath));
  const pageTitle = getRouteTitle(currentPath);

  const initials = (user?.fullName || 'DP')
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || '')
    .join('');

  const visibleNavItems = NAV_GROUPS.flatMap((g) =>
    g.items.filter((item) => {
      if (item.canShow) return item.canShow(user, can);
      return !item.module || can(item.module, item.action || 'view');
    })
  );
  const favoriteItems = preferences.favoritePaths
    .map((fp) => visibleNavItems.find((item) => item.path === fp))
    .filter((x): x is NavItem => Boolean(x));
  const mobileBottomTabs = resolveMobileBottomTabs(user, can);

  const SidebarBody = (
    <div className="flex flex-col h-full">
      {/* Brand header */}
      <div
        className={`border-b border-slate-200/80 dark:border-slate-800 shrink-0 ${
          collapsed
            ? 'flex flex-col items-center justify-center gap-2 px-2 py-2.5'
            : 'flex items-center justify-between gap-2 px-3.5 h-14'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            navigate('/beranda');
            setMobileOpen(false);
          }}
          title="SATU DPBI"
          aria-label="Ke Beranda SATU DPBI"
          className="flex items-center gap-2.5 min-w-0 text-left focus-visible:outline-2 focus-visible:outline-[#0284C7] rounded-xl"
        >
          {collapsed ? (
            <div className="w-9 h-9 aspect-square shrink-0 rounded-xl bg-white/85 dark:bg-white/[0.08] border border-slate-900/[0.10] dark:border-white/[0.14] flex items-center justify-center p-1 shadow-2xs">
              <img
                src="/assets/optimized/icon-app-sd_f7fda3a9.webp"
                alt="Ikon SATU DPBI"
                width={36}
                height={36}
                decoding="async"
                referrerPolicy="no-referrer"
                className="w-full h-full aspect-square object-contain rounded-lg"
              />
            </div>
          ) : (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 aspect-square shrink-0 rounded-xl bg-white/85 dark:bg-white/[0.08] border border-slate-900/[0.10] dark:border-white/[0.14] flex items-center justify-center p-1 shadow-2xs">
                <img
                  src="/assets/optimized/icon-utama_7bb14cc7.webp"
                  alt="Logo Utama SATU DPBI"
                  width={28}
                  height={28}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full aspect-square object-contain rounded-lg"
                />
              </div>
              <span className="font-display text-sm font-extrabold tracking-tight text-slate-900 dark:text-white truncate">
                SATU DPBI
              </span>
            </div>
          )}
          <span className="sr-only">SATU DPBI</span>
        </button>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
          title={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
          className="hidden lg:inline-flex w-8 h-8 aspect-square items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Tutup menu navigasi"
          title="Tutup menu navigasi"
          className="lg:hidden min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Grouped navigation with Menu Favorit & collapsible submenus */}
      <nav aria-label="Navigasi Portal Internal" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-3">
        {!collapsed && favoriteItems.length > 0 && (
          <div>
            <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Menu Favorit
            </p>
            <div className="space-y-0.5 mt-0.5">
              {favoriteItems.map((item) => {
                const Icon = item.icon;
                const active = baseActivePath === item.path;
                return (
                  <div key={`fav-${item.path}`} className="flex items-center gap-1 group">
                    <button
                      type="button"
                      onClick={() => {
                        navigate(item.path);
                        setMobileOpen(false);
                      }}
                      aria-current={active ? 'page' : undefined}
                      className={`flex-1 min-w-0 flex items-center gap-2.5 px-3 min-h-[36px] py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#0284C7] text-white'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleFavoritePath(item.path)}
                      aria-label={`Hapus ${item.label} dari favorit`}
                      title="Lepas dari Favorit"
                      className="p-1.5 rounded-lg text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                    >
                      <Star className="w-3 h-3 fill-amber-500" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {NAV_GROUPS.map((grp) => {
          const visibleItems = grp.items.filter((item) => {
            if (item.canShow) return item.canShow(user, can);
            return !item.module || can(item.module, item.action || 'view');
          });
          if (visibleItems.length === 0) return null;
          const isGroupCollapsed = Boolean(collapsedGroups[grp.id]) && !collapsed;

          return (
            <div key={grp.id}>
              {!collapsed && (
                grp.collapsible ? (
                  <button
                    type="button"
                    onClick={() => toggleGroup(grp.id)}
                    aria-expanded={!isGroupCollapsed}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 rounded-lg transition-colors"
                  >
                    <span>{grp.group}</span>
                    {isGroupCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                ) : (
                  <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {grp.group}
                  </p>
                )
              )}

              {!isGroupCollapsed && (
                <div className="space-y-0.5 mt-0.5">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    const active = baseActivePath === item.path;
                    const isFav = preferences.favoritePaths.includes(item.path);
                    return (
                      <div key={item.path} className="flex items-center gap-1 group">
                        <button
                          type="button"
                          onClick={() => {
                            navigate(item.path);
                            setMobileOpen(false);
                          }}
                          title={collapsed ? item.label : undefined}
                          aria-current={active ? 'page' : undefined}
                          className={`flex-1 min-w-0 flex items-center ${collapsed ? 'justify-center px-2' : 'gap-2.5 px-3'} min-h-[44px] lg:min-h-[38px] py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-[#0284C7] text-white'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                          {!collapsed && <span className="truncate">{item.label}</span>}
                          {!collapsed && item.path === '/obrolan' && chatUnreadCount > 0 && (
                            <span
                              className={`ml-auto px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                                active ? 'bg-white text-[#0284C7]' : 'bg-[#0284C7] text-white'
                              }`}
                            >
                              {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                            </span>
                          )}
                        </button>
                        {!collapsed && (
                          <button
                            type="button"
                            onClick={() => toggleFavoritePath(item.path)}
                            aria-label={isFav ? `Hapus ${item.label} dari favorit` : `Sematkan ${item.label} ke favorit`}
                            title={isFav ? 'Hapus dari Favorit' : 'Sematkan ke Favorit'}
                            className={`p-1.5 rounded-lg transition-opacity shrink-0 ${
                              isFav
                                ? 'text-amber-500 opacity-100'
                                : 'text-slate-400 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-amber-500'
                            }`}
                          >
                            <Star className={`w-3 h-3 ${isFav ? 'fill-amber-500' : ''}`} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Compact User Footer */}
      {user && (
        <div className="p-2.5 border-t border-slate-200/80 dark:border-slate-800 shrink-0 space-y-2">
          {!collapsed && isDemoMode && (
            <div className="sm:hidden px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800 text-[10px] font-semibold text-amber-800 dark:text-amber-200 text-center">
              Mode Simulasi Aktif
            </div>
          )}
          <div className={`flex items-center ${collapsed ? 'justify-center' : 'justify-between gap-2'}`}>
            {!collapsed && (
              <button
                type="button"
                onClick={() => {
                  navigate('/profil');
                  setMobileOpen(false);
                }}
                className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-85 transition-opacity"
              >
                {user.avatarFileId ? (
                  <img
                    src={apiUrl(`/api/files/${user.avatarFileId}/preview`)}
                    alt={`Avatar ${user.fullName}`}
                    className="w-8 h-8 rounded-lg object-cover border border-slate-900/[0.10] dark:border-white/[0.15] shrink-0"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-lg bg-[#0284C7]/12 dark:bg-sky-500/20 border border-[#0284C7]/20 dark:border-sky-400/25 text-[#0284C7] dark:text-sky-300 font-bold text-xs flex items-center justify-center shrink-0">
                    {initials}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user.fullName}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {user.roleLabel}{user.provinceName ? ` · ${user.provinceName}` : ''}
                  </p>
                </div>
              </button>
            )}
            <button
              type="button"
              onClick={logout}
              aria-label="Keluar dari portal"
              title="Keluar"
              className="p-2 min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#FFFFFF] dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-r border-slate-900/[0.08] dark:border-white/[0.10] glass-sidebar sticky top-0 h-screen transition-all duration-200 no-print ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {SidebarBody}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full bg-white/95 dark:bg-[#111318]/95 backdrop-blur-xl border-r border-slate-900/[0.08] dark:border-white/[0.10] z-10">
            {SidebarBody}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {offline && <OfflineBanner onRetry={refreshUser} />}
        {(offline || !pwaOnline || lklQueueCount > 0) && (
          <div className="px-4 lg:px-6 pt-2 no-print">
            <OfflineSyncStatusStrip
              offline={offline || !pwaOnline}
              queueCount={lklQueueCount}
              syncing={syncingLkl}
              onSyncNow={async () => {
                if (!user?.id) return;
                setSyncingLkl(true);
                try {
                  const res = await flushLklSyncQueue(user.id);
                  setLklQueueCount(res.remainingQueue.length);
                } finally {
                  setSyncingLkl(false);
                }
              }}
            />
          </div>
        )}

        {isDemoMode && (
          <div className="hidden sm:flex bg-amber-50/90 dark:bg-amber-950/70 border-b border-amber-200 dark:border-amber-800 px-4 py-1 text-[11px] text-amber-900 dark:text-amber-200 items-center justify-between gap-2 no-print">
            <span className="truncate">
              <strong>Mode Simulasi Aktif</strong> — Database demo terpisah untuk evaluasi fitur & peran.
            </span>
            <span className="font-semibold shrink-0">Simulasi Internal</span>
          </div>
        )}

        {maintenanceMode && (
          <div
            role="status"
            className="bg-rose-600 text-white border-b border-rose-700 px-4 py-1.5 text-[11px] flex items-center justify-between gap-2 no-print"
          >
            <span className="truncate font-medium">
              <strong>Mode Pemeliharaan Aktif:</strong>{' '}
              {maintenanceMessage || 'Perubahan data ditangguhkan sementara oleh Super Admin.'}
            </span>
            <span className="hidden sm:inline font-semibold shrink-0">Mode Baca-Saja</span>
          </div>
        )}

        {/* Compact Top Header */}
        <header className="sticky top-0 z-30 glass-sidebar border-b border-slate-900/[0.08] dark:border-white/[0.10] px-4 lg:px-6 h-14 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Buka menu navigasi"
              title="Buka menu navigasi"
              className="lg:hidden min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav aria-label="Breadcrumb" className="min-w-0 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="hidden sm:inline whitespace-nowrap hover:text-[#0284C7]"
              >
                SATU DPBI
              </button>
              {activeGroup && (
                <>
                  <span className="hidden md:inline" aria-hidden="true">/</span>
                  <span className="hidden md:inline whitespace-nowrap text-slate-500 dark:text-slate-400">
                    {activeGroup.group}
                  </span>
                </>
              )}
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <span className="truncate font-semibold text-slate-900 dark:text-white">{pageTitle}</span>
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Buka pencarian global"
              title="Pencarian cepat (Ctrl+K)"
              className="motion-cta cursor-pointer inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 min-h-[36px] rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.06] text-xs text-slate-500 dark:text-slate-300 hover:border-[#0284C7] transition-colors"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline whitespace-nowrap">Cari cepat...</span>
              <kbd className="hidden md:inline font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.08]">
                Ctrl+K
              </kbd>
            </button>

            {canInstall && (
              <button
                type="button"
                onClick={() => promptInstall()}
                aria-label="Pasang aplikasi SATU DPBI"
                title="Pasang aplikasi SATU DPBI ke perangkat"
                className="motion-cta cursor-pointer hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-xs font-semibold text-[#0284C7] hover:border-[#0284C7] transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Pasang Aplikasi</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setHelpDrawerOpen(true)}
              aria-label="Buka panduan halaman ini"
              title="Bantuan halaman ini (pintasan ?)"
              className="motion-cta cursor-pointer hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.06] text-xs font-medium text-slate-600 dark:text-slate-200 hover:border-[#0284C7] transition-colors whitespace-nowrap"
            >
              <HelpCircle className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>Panduan</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Aktifkan mode gelap' : 'Aktifkan mode terang'}
              title={theme === 'light' ? 'Aktifkan mode gelap' : 'Aktifkan mode terang'}
              className="motion-cta cursor-pointer p-2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.06] text-slate-600 dark:text-slate-200 hover:border-[#0284C7] transition-colors"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            {/* Notifications popover */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setProfileOpen(false);
                }}
                aria-label="Pusat Notifikasi"
                title="Notifikasi terbaru"
                aria-haspopup="true"
                aria-expanded={notifOpen}
                className="motion-cta cursor-pointer relative p-2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.06] text-slate-600 dark:text-slate-200 hover:border-[#0284C7] transition-colors"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-md bg-[#0284C7] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-5.5rem)] overflow-y-auto rounded-xl glass-overlay motion-dropdown-enter p-3 z-40">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">Notifikasi Terbaru</span>
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="text-[11px] font-medium text-[#0284C7] hover:underline"
                    >
                      Tandai semua dibaca
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500">Belum ada notifikasi baru.</p>
                    ) : (
                      notifications.slice(0, 6).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            navigate(n.targetPath);
                          }}
                          className="w-full text-left py-2.5 px-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-lg transition-colors"
                        >
                          <p className={`text-xs font-semibold ${n.isRead ? 'text-slate-600 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                            {n.title}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">{n.message}</p>
                          <p className="text-[10px] text-slate-400 mt-1 tabular-nums">{formatWibRelative(n.createdAt)}</p>
                        </button>
                      ))
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setNotifOpen(false);
                      navigate('/notifikasi');
                    }}
                    className="w-full mt-2 py-1.5 text-center text-xs font-semibold text-[#0284C7] hover:bg-sky-50 dark:hover:bg-slate-800 rounded-lg"
                  >
                    Lihat Semua Notifikasi
                  </button>
                </div>
              )}
            </div>

            {/* User Profile Dropdown */}
            {user && (
              <div ref={profileRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen((v) => !v);
                    setNotifOpen(false);
                  }}
                  aria-label="Menu profil pengguna"
                  title="Menu akun & pengaturan pribadi"
                  aria-haspopup="menu"
                  aria-expanded={profileOpen}
                  className="motion-cta cursor-pointer inline-flex items-center gap-2 pl-2 pr-2.5 py-1 min-h-[36px] rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.06] hover:border-[#0284C7] transition-colors"
                >
                  {user.avatarFileId ? (
                    <img
                      src={apiUrl(`/api/files/${user.avatarFileId}/preview`)}
                      alt=""
                      className="w-6 h-6 rounded-md object-cover border border-slate-200 dark:border-white/15 shrink-0"
                    />
                  ) : (
                    <span className="w-6 h-6 rounded-md bg-[#0284C7] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                      {initials}
                    </span>
                  )}
                  <span className="hidden md:inline text-xs font-medium text-slate-800 dark:text-slate-200 max-w-[120px] truncate">
                    {user.fullName.split(' ')[0]}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 hidden md:inline" />
                </button>

                {profileOpen && (
                  <div className="absolute right-0 mt-2 w-64 max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-5.5rem)] overflow-y-auto rounded-xl glass-overlay motion-dropdown-enter p-2 z-40">
                    <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800">
                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{user.fullName}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {user.roleLabel}{user.provinceName ? ` · ${user.provinceName}` : ''}
                      </p>
                    </div>
                    <div className="py-1 space-y-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          navigate('/profil');
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left font-medium"
                      >
                        <UserCheck className="w-3.5 h-3.5 text-[#0284C7]" />
                        <span>Profil Pribadi & Foto</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          navigate('/pengaturan');
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                      >
                        <Settings className="w-3.5 h-3.5 text-slate-500" />
                        <span>Pengaturan Akun & Keamanan</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          navigate('/bantuan');
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                      >
                        <HelpCircle className="w-3.5 h-3.5 text-slate-500" />
                        <span>Pusat Bantuan Internal</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          navigate(`/kendala?from=${encodeURIComponent(currentPath)}`);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                      >
                        <LifeBuoy className="w-3.5 h-3.5 text-slate-500" />
                        <span>Laporkan Kendala</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          navigate('/tentang');
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                      >
                        <Globe className="w-3.5 h-3.5 text-slate-500" />
                        <span>Website Publik DPBI</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          logout();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 text-left font-medium"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Keluar dari Portal</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 p-4 pb-24 lg:p-6 lg:pb-6 max-w-[1440px] w-full mx-auto">
          <div key={baseActivePath} className="motion-page-enter min-w-0 w-full">
            {children}
          </div>
        </main>

        {/* Quiet Institutional Footer */}
        <footer className="border-t border-slate-900/[0.08] dark:border-white/[0.10] px-4 lg:px-6 pt-3.5 pb-24 lg:pb-3.5 text-xs text-slate-500 dark:text-slate-400 no-print">
          <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p>
              © {new Date().getFullYear()} Duta Pelajar Berbudaya Indonesia (DPBI) ·{' '}
              <span className="font-medium text-slate-700 dark:text-slate-300">SATU DPBI v{appVersion}</span>
            </p>
            <div className="flex flex-wrap items-center gap-4 font-medium shrink-0">
              <button
                type="button"
                onClick={() => navigate('/privasi')}
                className="hover:text-[#0284C7] transition-colors whitespace-nowrap"
              >
                Kebijakan Privasi
              </button>
              <button
                type="button"
                onClick={() => navigate('/ketentuan')}
                className="hover:text-[#0284C7] transition-colors whitespace-nowrap"
              >
                Ketentuan Penggunaan
              </button>
              <button
                type="button"
                onClick={() => navigate('/bantuan')}
                className="hover:text-[#0284C7] transition-colors whitespace-nowrap"
              >
                Pusat Bantuan
              </button>
              <button
                type="button"
                onClick={() => navigate(`/kendala?from=${encodeURIComponent(currentPath)}`)}
                className="hover:text-[#0284C7] transition-colors whitespace-nowrap"
              >
                Pusat Kendala
              </button>
            </div>
          </div>
        </footer>
      </div>

      {/* Idle Timeout Pre-Expiry Warning Dialog */}
      {idleWarningSecondsLeft !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
          role="alertdialog"
          aria-modal="true"
          aria-label="Peringatan Batas Waktu Tidak Aktif"
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === 'Escape') extendSession();
          }}
        >
          <div className="max-w-md w-full rounded-xl glass-overlay motion-modal-enter p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Sesi Akan Segera Berakhir</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Tidak ada aktivitas terdeteksi di portal.
                </p>
              </div>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Demi keamanan data DPBI, sesi Anda akan otomatis berakhir dalam{' '}
              <span className="font-mono font-bold text-amber-600 tabular-nums">{idleWarningSecondsLeft} detik</span>.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={logout}
                className="px-4 py-2.5 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Keluar Sekarang
              </button>
              <button
                type="button"
                autoFocus
                onClick={extendSession}
                className="px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold cursor-pointer"
              >
                Perpanjang Sesi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Docked Institutional Mobile Bottom Bar */}
      {user && !keyboardFocused && !mobileOpen && (
        <nav
          aria-label="Navigasi Cepat Seluler"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-900/[0.08] dark:border-white/[0.10] glass-nav pb-[env(safe-area-inset-bottom)] no-print"
        >
          <div
            className="max-w-lg mx-auto grid items-center px-1.5 py-1 gap-1"
            style={{ gridTemplateColumns: `repeat(${mobileBottomTabs.length + 1}, minmax(0, 1fr))` }}
          >
            {mobileBottomTabs.map((tab) => {
              const Icon = MOBILE_TAB_ICONS[tab.icon] || Home;
              const isActive = baseActivePath === resolveBaseNavPath(tab.path);
              return (
                <button
                  key={tab.path}
                  type="button"
                  onClick={() => navigate(tab.path)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`motion-cta min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 transition-colors ${
                    isActive
                      ? 'bg-[#0284C7] text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-[17px] h-[17px] shrink-0" aria-hidden="true" />
                  <span className="text-[10px] leading-tight truncate max-w-full px-0.5">{tab.shortLabel}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Buka seluruh menu portal"
              className="motion-cta min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white"
            >
              <Menu className="w-[17px] h-[17px] shrink-0" aria-hidden="true" />
              <span className="text-[10px] leading-tight">Menu</span>
            </button>
          </div>
        </nav>
      )}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <ContextualHelpDrawer />
      <RoleTourModal />
    </div>
  );
}
