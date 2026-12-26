import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { apiGet, apiPatch, apiPost, setApiHandlers } from '../lib/api';
import type { AuthUser, DisplayScale, ModuleCode, PermissionAction, ToastVariant, UserPreferences } from '../lib/types';
import { hasPermission } from '../lib/rbac';
import { getRouteTitle, matchPrivateRoute, normalizePathname } from '../lib/routes';
import { normalizeDisplayScale, sanitizeFavoritePaths } from '../lib/guidance';
import { clearAllUserDrafts } from '../lib/offlineDraft';
import { clearPwaUserCache, clearUserLklQueue } from '../lib/pwa';

interface ToastItem {
  id: string;
  type: ToastVariant;
  message: string;
}

export interface RecentRouteItem {
  path: string;
  title: string;
  visitedAt: string;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  startPage: '/beranda',
  displayScale: 'nyaman',
  favoritePaths: ['/beranda', '/proposal', '/tugas-saya'],
  notificationPrefs: {
    emailDokumen: true,
    emailProposal: true,
    emailTugas: true,
    emailKegiatan: true,
    emailPengingatAktif: true,
    pengingatSesi: true,
  },
  tourCompletedRoles: [],
};

export const ROUTE_TITLES: Record<string, string> = {
  '/beranda': 'Beranda Saya',
  '/dashboard': 'Dashboard & Ringkasan',
  '/aktivitas-saya': 'Aktivitas Saya',
  '/tugas-saya': 'Tugas Saya',
  '/organisasi': 'Organisasi & Delegasi',
  '/personalia': 'Personalia & Verifikasi Profil',
  '/wilayah': 'Wilayah 38 Provinsi & Peta Indonesia',
  '/angkatan': 'Angkatan & Siklus Masa Tugas',
  '/alumni': 'Direktori & Akses Alumni',
  '/proposal': 'Manajemen Proposal PDF',
  '/laporan-kegiatan': 'Laporan Kegiatan Lapangan (LKL)',
  '/laporan-koordinator': 'Laporan Koordinator Wilayah',
  '/tugas': 'Task Management Center',
  '/pusat-dokumen': 'Pusat Dokumen Resmi & TTE',
  '/dokumen': 'Pustaka Dokumen & SOP',
  '/verify': 'Verifikasi Dokumen Digital',
  '/pengumuman': 'Pusat Pengumuman',
  '/kalender': 'Kalender Organisasi',
  '/notifikasi': 'Pusat Notifikasi',
  '/perlindungan': 'Safeguarding & Perlindungan Peserta',
  '/evaluasi': 'Monitoring & Evaluasi Kinerja',
  '/arsip': 'Arsip Organisasi & Alumni',
  '/sistem': 'Kontrol Sistem, Storage, Backup & Audit',
  '/audit-log': 'Audit Log Keamanan',
  '/status-sistem': 'Status & Kesehatan Sistem',
  '/profil': 'Profil Pribadi',
  '/pengaturan': 'Pengaturan Akun & Hak Akses',
  '/pengaturan/keamanan': 'Keamanan & Kata Sandi',
  '/pengaturan/sesi': 'Perangkat & Sesi Aktif',
  '/pengaturan/pengguna': 'Manajemen Pengguna',
  '/pengaturan/hak-akses': 'Hak Akses & Peran (RBAC)',
  '/pengaturan/cms': 'CMS Portal Publik & Bantuan',
  '/persetujuan': 'Pusat Persetujuan Nasional',
  '/email': 'Pusat Email & Pengiriman Massal',
  '/program': 'Program Unggulan Nasional',
  '/persuratan': 'Persuratan & Disposisi',
  '/personalia/import': 'Import Excel Data Personel',
  '/pusat-dokumen/kop-surat': 'Editor Kop Surat & Watermark Resmi',
  '/pusat-dokumen/sertifikat': 'Inventaris Sertifikat & Nomor Verifikasi',
  '/analitik': 'Analitik Dampak & Business Intelligence',
  '/bantuan': 'Pusat Bantuan & Panduan',
  '/kendala': 'Pusat Kendala & Laporan Error',
  '/studio-konten': 'Studio Konten & Publikasi',
  '/kalendar-editorial': 'Kalender Editorial Berita & Artikel',
  '/pustaka-media': 'Pustaka Media & Aset Privat',
  '/analitik-konten': 'Analitik Konten, Formulir & Keterbacaan',
  '/formulir-builder': 'Form Builder Digital & Distribusi',
  '/galeri-admin': 'Pengelolaan Galeri Nusantara & Watermark',
  '/mitra-kelola': 'Tata Kelola Portal Kemitraan',
};

export type ThemePreference = 'light' | 'dark' | 'system';

function resolveThemeFromPreference(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'dark') return 'dark';
  if (pref === 'system' && typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  isDemoMode: boolean;
  currentPath: string;
  theme: 'light' | 'dark';
  themePreference: ThemePreference;
  setThemePreference: (pref: ThemePreference) => void;
  offline: boolean;
  sessionExpiredReason: string | null;
  accountPending: boolean;
  idleWarningSecondsLeft: number | null;
  idleMinutes: number;
  recentlyViewed: RecentRouteItem[];
  onboardingDone: boolean;
  pendingRedirectPath: string | null;
  appVersion: string;
  maintenanceMode: boolean;
  maintenanceTitle: string;
  maintenanceMessage: string;
  maintenanceDescription: string;
  maintenanceEta: string;
  maintenanceContact: string;
  maintenancePhone: string;
  maintenanceInfoUrl: string;
  maintenanceLogoUrl: string;
  maintenanceIllustration: string;
  maintenanceTheme: string;
  maintenanceScheduleStart: string;
  maintenanceScheduleEnd: string;
  maintenanceScopeMode: 'all_app' | 'public_only' | 'specific_pages' | 'specific_modules';
  maintenanceBlockedTargets: string[];
  maintenanceBlockPublic: boolean;
  maintenanceStartedAt: string | null;
  maintenanceStartedBy: string | null;
  densityMode: 'nyaman' | 'kompak' | 'cetak';
  setDensityMode: (mode: 'nyaman' | 'kompak' | 'cetak') => void;
  preferences: UserPreferences;
  helpDrawerOpen: boolean;
  setHelpDrawerOpen: (val: boolean) => void;
  tourOpen: boolean;
  setTourOpen: (val: boolean) => void;
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<UserPreferences | null>;
  toggleFavoritePath: (path: string) => Promise<void>;
  markTourCompleted: (roleCode: string) => Promise<void>;
  refreshSystemMeta: () => Promise<void>;
  setPendingRedirectPath: (path: string | null) => void;
  navigate: (path: string) => void;
  toggleTheme: () => void;
  refreshUser: () => Promise<void>;
  extendSession: () => Promise<void>;
  clearSessionExpired: () => void;
  setAccountPending: (val: boolean) => void;
  dismissOnboarding: () => void;
  logout: () => Promise<void>;
  can: (module: ModuleCode, action?: PermissionAction) => boolean;
  notify: (message: string, type?: ToastVariant, options?: { durationMs?: number }) => string;
  dismissToast: (id: string) => void;
  updateToast: (id: string, message: string, type?: ToastVariant, options?: { durationMs?: number }) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [currentPath, setCurrentPath] = useState(() => window.location.pathname || '/');
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(() => {
    const saved = localStorage.getItem('satu_dpbi_theme');
    return saved === 'dark' || saved === 'system' ? saved : 'light';
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('satu_dpbi_theme');
    const pref: ThemePreference = saved === 'dark' || saved === 'system' ? saved : 'light';
    return resolveThemeFromPreference(pref);
  });
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [offline, setOffline] = useState(() => (typeof navigator !== 'undefined' ? !navigator.onLine : false));
  const [sessionExpiredReason, setSessionExpiredReason] = useState<string | null>(null);
  const [accountPending, setAccountPending] = useState(false);
  const [idleMinutes, setIdleMinutes] = useState(30);
  const [idleWarningSecondsLeft, setIdleWarningSecondsLeft] = useState<number | null>(null);
  const [recentlyViewed, setRecentlyViewed] = useState<RecentRouteItem[]>([]);
  const [onboardingDone, setOnboardingDone] = useState(true);
  const [pendingRedirectPath, setPendingRedirectPath] = useState<string | null>(() => {
    const p = normalizePathname(window.location.pathname || '/');
    return matchPrivateRoute(p) ? p : null;
  });
  const [appVersion, setAppVersion] = useState('4.13.0');
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceTitle, setMaintenanceTitle] = useState('Portal Sedang Dalam Pemeliharaan Terjadwal');
  const [maintenanceMessage, setMaintenanceMessage] = useState('');
  const [maintenanceDescription, setMaintenanceDescription] = useState('');
  const [maintenanceEta, setMaintenanceEta] = useState('');
  const [maintenanceContact, setMaintenanceContact] = useState('sekretariat@dpbi.or.id');
  const [maintenancePhone, setMaintenancePhone] = useState('');
  const [maintenanceInfoUrl, setMaintenanceInfoUrl] = useState('');
  const [maintenanceLogoUrl, setMaintenanceLogoUrl] = useState('/assets/optimized/icon-app-sd_f7fda3a9.webp');
  const [maintenanceIllustration, setMaintenanceIllustration] = useState('default');
  const [maintenanceTheme, setMaintenanceTheme] = useState('navy_official');
  const [maintenanceScheduleStart, setMaintenanceScheduleStart] = useState('');
  const [maintenanceScheduleEnd, setMaintenanceScheduleEnd] = useState('');
  const [maintenanceScopeMode, setMaintenanceScopeMode] = useState<'all_app' | 'public_only' | 'specific_pages' | 'specific_modules'>('all_app');
  const [maintenanceBlockedTargets, setMaintenanceBlockedTargets] = useState<string[]>([]);
  const [maintenanceBlockPublic, setMaintenanceBlockPublic] = useState(false);
  const [maintenanceStartedAt, setMaintenanceStartedAt] = useState<string | null>(null);
  const [maintenanceStartedBy, setMaintenanceStartedBy] = useState<string | null>(null);
  const [densityMode, setDensityModeState] = useState<'nyaman' | 'kompak' | 'cetak'>(() => {
    const saved = localStorage.getItem('satu_dpbi_density');
    return saved === 'kompak' || saved === 'cetak' ? saved : 'nyaman';
  });
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFERENCES);
  const [helpDrawerOpen, setHelpDrawerOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const lastActivityRef = useRef<number>(Date.now());

  const setThemePreference = useCallback((pref: ThemePreference) => {
    setThemePreferenceState(pref);
    localStorage.setItem('satu_dpbi_theme', pref);
    setTheme(resolveThemeFromPreference(pref));
  }, []);

  useEffect(() => {
    const applyResolved = (resolved: 'light' | 'dark') => {
      setTheme(resolved);
      const root = document.documentElement;
      if (resolved === 'dark') {
        root.classList.add('dark');
        root.style.colorScheme = 'dark';
      } else {
        root.classList.remove('dark');
        root.style.colorScheme = 'light';
      }
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', resolved === 'dark' ? '#09090B' : '#FFFFFF');
      }
    };

    applyResolved(resolveThemeFromPreference(themePreference));
    localStorage.setItem('satu_dpbi_theme', themePreference);

    if (themePreference !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyResolved(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [themePreference]);

  useEffect(() => {
    const root = document.documentElement;
    const scale: DisplayScale = normalizeDisplayScale(preferences.displayScale);
    root.classList.remove('scale-ringkas', 'scale-nyaman', 'scale-besar');
    root.classList.add(`scale-${scale}`);
  }, [preferences.displayScale]);

  useEffect(() => {
    if (user?.preferredDensity === 'kompak' || user?.preferredDensity === 'cetak' || user?.preferredDensity === 'nyaman') {
      setDensityModeState(user.preferredDensity);
      localStorage.setItem('satu_dpbi_density', user.preferredDensity);
    }
  }, [user?.preferredDensity]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('density-nyaman', 'density-kompak', 'density-cetak');
    root.classList.add(`density-${densityMode}`);
    localStorage.setItem('satu_dpbi_density', densityMode);
  }, [densityMode]);

  const setDensityMode = useCallback((mode: 'nyaman' | 'kompak' | 'cetak') => {
    setDensityModeState(mode);
    localStorage.setItem('satu_dpbi_density', mode);
  }, []);

  useEffect(() => {
    if (!user) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setHelpDrawerOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user]);

  useEffect(() => {
    const onPop = () => setCurrentPath(window.location.pathname || '/');
    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);
    window.addEventListener('popstate', onPop);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const existing = toastTimersRef.current.get(id);
    if (existing) {
      clearTimeout(existing);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const scheduleToastDismiss = useCallback(
    (id: string, type: ToastVariant, durationMs?: number) => {
      const existing = toastTimersRef.current.get(id);
      if (existing) {
        clearTimeout(existing);
        toastTimersRef.current.delete(id);
      }
      if (type === 'loading' || durationMs === 0) return;
      const ms = durationMs ?? (type === 'error' || type === 'warning' ? 8000 : 4500);
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, ms);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  const notify = useCallback(
    (message: string, type: ToastVariant = 'info', options?: { durationMs?: number }): string => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, type, message }].slice(-4));
      scheduleToastDismiss(id, type, options?.durationMs);
      return id;
    },
    [scheduleToastDismiss]
  );

  const updateToast = useCallback(
    (id: string, message: string, type: ToastVariant = 'info', options?: { durationMs?: number }) => {
      setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, message, type } : t)));
      scheduleToastDismiss(id, type, options?.durationMs);
    },
    [scheduleToastDismiss]
  );

  useEffect(() => {
    setApiHandlers({
      onSessionExpired: (reason) => {
        setUser(null);
        setIdleWarningSecondsLeft(null);
        setSessionExpiredReason(
          reason || 'Sesi Anda telah berakhir karena batas waktu atau periode tidak aktif. Silakan masuk kembali.'
        );
      },
      onNetworkError: (isOffline) => {
        setOffline(isOffline);
      },
    });
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const data = await apiGet<{
        authenticated: boolean;
        user: AuthUser | null;
        isDemoMode: boolean;
        idleMinutes?: number;
        expiredReason?: string | null;
      }>('/api/auth/session', true);
      setUser(data.user);
      setIsDemoMode(data.isDemoMode);
      if (data.idleMinutes && data.idleMinutes > 0) {
        setIdleMinutes(data.idleMinutes);
      }
      if (data.user) {
        setSessionExpiredReason(null);
        setAccountPending(false);
        lastActivityRef.current = Date.now();
        setIdleWarningSecondsLeft(null);
        const recentRaw = localStorage.getItem(`satu_dpbi_recent_${data.user.id}`);
        if (recentRaw) {
          try {
            setRecentlyViewed(JSON.parse(recentRaw));
          } catch {
            setRecentlyViewed([]);
          }
        }
        setOnboardingDone(localStorage.getItem(`satu_dpbi_onboarded_${data.user.id}`) === '1');
        try {
          const prefRes = await apiGet<{ preferences: UserPreferences }>('/api/auth/preferences', true);
          if (prefRes?.preferences) {
            setPreferences(prefRes.preferences);
          }
        } catch {
          setPreferences(DEFAULT_PREFERENCES);
        }
      } else if (data.expiredReason) {
        setSessionExpiredReason(data.expiredReason);
      }
    } catch {
      setUser(null);
      setPreferences(DEFAULT_PREFERENCES);
      try {
        const ver = await apiGet<{ isDemoMode?: boolean }>('/api/system/version', true);
        if (typeof ver.isDemoMode === 'boolean') {
          setIsDemoMode(ver.isDemoMode);
        }
      } catch {
        // ignore
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshSystemMeta = useCallback(async () => {
    try {
      const meta = await apiGet<{
        version: string;
        maintenanceMode: boolean;
        maintenanceTitle?: string;
        maintenanceMessage: string;
        maintenanceDescription?: string;
        maintenanceEta?: string;
        maintenanceContact?: string;
        maintenancePhone?: string;
        maintenanceInfoUrl?: string;
        maintenanceLogoUrl?: string;
        maintenanceIllustration?: string;
        maintenanceTheme?: string;
        maintenanceScheduleStart?: string;
        maintenanceScheduleEnd?: string;
        maintenanceScopeMode?: 'all_app' | 'public_only' | 'specific_pages' | 'specific_modules';
        maintenanceBlockedTargets?: string[];
        maintenanceBlockPublic?: boolean;
        maintenanceStartedAt?: string | null;
        maintenanceStartedBy?: string | null;
      }>('/api/system/version', true);
      if (meta.version) setAppVersion(meta.version);
      setMaintenanceMode(Boolean(meta.maintenanceMode));
      setMaintenanceTitle(meta.maintenanceTitle || 'Portal Sedang Dalam Pemeliharaan Terjadwal');
      setMaintenanceMessage(meta.maintenanceMessage || '');
      setMaintenanceDescription(meta.maintenanceDescription || '');
      setMaintenanceEta(meta.maintenanceEta || '');
      setMaintenanceContact(meta.maintenanceContact || 'sekretariat@dpbi.or.id');
      setMaintenancePhone(meta.maintenancePhone || '');
      setMaintenanceInfoUrl(meta.maintenanceInfoUrl || '');
      setMaintenanceLogoUrl(meta.maintenanceLogoUrl || '/assets/optimized/icon-app-sd_f7fda3a9.webp');
      setMaintenanceIllustration(meta.maintenanceIllustration || 'default');
      setMaintenanceTheme(meta.maintenanceTheme || 'navy_official');
      setMaintenanceScheduleStart(meta.maintenanceScheduleStart || '');
      setMaintenanceScheduleEnd(meta.maintenanceScheduleEnd || '');
      setMaintenanceScopeMode(meta.maintenanceScopeMode || 'all_app');
      setMaintenanceBlockedTargets(Array.isArray(meta.maintenanceBlockedTargets) ? meta.maintenanceBlockedTargets : []);
      setMaintenanceBlockPublic(Boolean(meta.maintenanceBlockPublic));
      setMaintenanceStartedAt(meta.maintenanceStartedAt || null);
      setMaintenanceStartedBy(meta.maintenanceStartedBy || null);
    } catch {
      // ignore if offline
    }
  }, []);

  useEffect(() => {
    refreshUser();
    refreshSystemMeta();
  }, [refreshUser, refreshSystemMeta]);

  // Activity tracking & pre-expiry idle warning (shows 120s before backend idle timeout)
  useEffect(() => {
    if (!user) {
      setIdleWarningSecondsLeft(null);
      return;
    }

    const markActive = () => {
      lastActivityRef.current = Date.now();
      setIdleWarningSecondsLeft((prev) => (prev !== null ? null : prev));
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, markActive, { passive: true }));

    const interval = setInterval(() => {
      const totalIdleSec = Math.max(180, idleMinutes * 60);
      const elapsedSec = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      const remainingSec = totalIdleSec - elapsedSec;

      if (remainingSec <= 0) {
        setIdleWarningSecondsLeft(null);
        refreshUser();
      } else if (remainingSec <= 120) {
        setIdleWarningSecondsLeft(remainingSec);
      } else {
        setIdleWarningSecondsLeft(null);
      }
    }, 1000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, markActive));
      clearInterval(interval);
    };
  }, [user, idleMinutes, refreshUser]);

  // Track recently viewed internal pages (only when user has access, non-sensitive route names only)
  useEffect(() => {
    if (!user) return;
    const matched = matchPrivateRoute(currentPath);
    if (!matched || currentPath === '/' || currentPath === '/login' || currentPath === '/masuk') return;
    if ('module' in matched && matched.module && !hasPermission(user.permissions, matched.module, 'view')) return;
    const title = getRouteTitle(currentPath);
    setRecentlyViewed((prev) => {
      const next = [
        { path: currentPath, title, visitedAt: new Date().toISOString() },
        ...prev.filter((item) => item.path !== currentPath),
      ].slice(0, 6);
      try {
        localStorage.setItem(`satu_dpbi_recent_${user.id}`, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  }, [user, currentPath]);

  const extendSession = useCallback(async () => {
    lastActivityRef.current = Date.now();
    setIdleWarningSecondsLeft(null);
    await refreshUser();
    notify('Sesi aktif Anda berhasil diperpanjang.', 'success');
  }, [refreshUser, notify]);

  const clearSessionExpired = useCallback(() => {
    setSessionExpiredReason(null);
  }, []);

  const dismissOnboarding = useCallback(() => {
    if (user) {
      localStorage.setItem(`satu_dpbi_onboarded_${user.id}`, '1');
    }
    setOnboardingDone(true);
  }, [user]);

  const navigate = useCallback((path: string) => {
    const target = path.startsWith('/') ? path : `/${path}`;
    if (window.location.pathname !== target) {
      window.history.pushState({}, '', target);
    }
    setCurrentPath(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const toggleTheme = useCallback(() => {
    setThemePreference(theme === 'light' ? 'dark' : 'light');
  }, [theme, setThemePreference]);

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences>): Promise<UserPreferences | null> => {
      if (!user) return null;
      const merged: UserPreferences = {
        ...preferences,
        ...patch,
        displayScale: normalizeDisplayScale(patch.displayScale ?? preferences.displayScale),
        favoritePaths:
          patch.favoritePaths !== undefined
            ? sanitizeFavoritePaths(patch.favoritePaths)
            : preferences.favoritePaths,
      };
      setPreferences(merged);
      try {
        const res = await apiPatch<{ ok: boolean; preferences: UserPreferences }>('/api/auth/preferences', merged);
        if (res?.preferences) {
          setPreferences(res.preferences);
          return res.preferences;
        }
        return merged;
      } catch {
        notify('Gagal menyimpan preferensi tampilan ke server.', 'error');
        return null;
      }
    },
    [user, preferences, notify]
  );

  const toggleFavoritePath = useCallback(
    async (path: string) => {
      const exists = preferences.favoritePaths.includes(path);
      const nextPaths = exists
        ? preferences.favoritePaths.filter((p) => p !== path)
        : [path, ...preferences.favoritePaths].slice(0, 8);
      await updatePreferences({ favoritePaths: nextPaths });
      notify(exists ? 'Menu dihapus dari Favorit.' : 'Menu disematkan ke Favorit.', 'success');
    },
    [preferences.favoritePaths, updatePreferences, notify]
  );

  const markTourCompleted = useCallback(
    async (roleCode: string) => {
      const nextTours = preferences.tourCompletedRoles.includes(roleCode)
        ? preferences.tourCompletedRoles
        : [...preferences.tourCompletedRoles, roleCode];
      await updatePreferences({ tourCompletedRoles: nextTours });
    },
    [preferences.tourCompletedRoles, updatePreferences]
  );

  const logout = useCallback(async () => {
    const currentId = user?.id;
    try {
      await apiPost('/api/auth/logout', undefined, true);
    } catch {
      // ignore
    }
    if (currentId) {
      clearAllUserDrafts(currentId);
      clearUserLklQueue(currentId);
    }
    clearPwaUserCache();
    setUser(null);
    setPreferences(DEFAULT_PREFERENCES);
    setHelpDrawerOpen(false);
    setTourOpen(false);
    setSessionExpiredReason(null);
    setIdleWarningSecondsLeft(null);
    navigate('/');
    notify('Anda telah keluar dari portal SATU DPBI.', 'info');
  }, [user?.id, navigate, notify]);

  const can = useCallback(
    (module: ModuleCode, action: PermissionAction = 'view') => {
      if (!user) return false;
      return hasPermission(user.permissions, module, action);
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isDemoMode,
        currentPath,
        theme,
        themePreference,
        setThemePreference,
        offline,
        sessionExpiredReason,
        accountPending,
        idleWarningSecondsLeft,
        idleMinutes,
        recentlyViewed,
        onboardingDone,
        pendingRedirectPath,
        appVersion,
        maintenanceMode,
        maintenanceTitle,
        maintenanceMessage,
        maintenanceDescription,
        maintenanceEta,
        maintenanceContact,
        maintenancePhone,
        maintenanceInfoUrl,
        maintenanceLogoUrl,
        maintenanceIllustration,
        maintenanceTheme,
        maintenanceScheduleStart,
        maintenanceScheduleEnd,
        maintenanceScopeMode,
        maintenanceBlockedTargets,
        maintenanceBlockPublic,
        maintenanceStartedAt,
        maintenanceStartedBy,
        densityMode,
        setDensityMode,
        preferences,
        helpDrawerOpen,
        setHelpDrawerOpen,
        tourOpen,
        setTourOpen,
        updatePreferences,
        toggleFavoritePath,
        markTourCompleted,
        refreshSystemMeta,
        setPendingRedirectPath,
        navigate,
        toggleTheme,
        refreshUser,
        extendSession,
        clearSessionExpired,
        setAccountPending,
        dismissOnboarding,
        logout,
        can,
        notify,
        dismissToast,
        updateToast,
      }}
    >
      {children}
      {/* Toast Notifications */}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        {toasts.map((t) => {
          const isAlert = t.type === 'error' || t.type === 'warning';
          const Icon =
            t.type === 'success'
              ? CheckCircle2
              : t.type === 'error'
              ? AlertCircle
              : t.type === 'warning'
              ? AlertTriangle
              : t.type === 'loading'
              ? Loader2
              : Info;
          const styleClass =
            t.type === 'success'
              ? 'bg-emerald-50/95 dark:bg-emerald-950/95 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
              : t.type === 'error'
              ? 'bg-rose-50/95 dark:bg-rose-950/95 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100'
              : t.type === 'warning'
              ? 'bg-amber-50/95 dark:bg-amber-950/95 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100'
              : 'bg-white/92 dark:bg-[#111318]/92 border-slate-900/10 dark:border-white/12 text-[#0F172A] dark:text-[#F8FAFC]';
          return (
            <div
              key={t.id}
              role={isAlert ? 'alert' : 'status'}
              className={`pointer-events-auto rounded-xl px-3.5 py-3 text-xs sm:text-sm font-medium shadow-lg border backdrop-blur-md transition-all flex items-start gap-2.5 ${styleClass}`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 mt-0.5 ${t.type === 'loading' ? 'animate-spin text-[#0284C7]' : ''}`}
                aria-hidden="true"
              />
              <span className="flex-1 leading-snug">{t.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Tutup notifikasi"
                className="p-1 -mr-1 -mt-0.5 rounded-lg opacity-65 hover:opacity-100 transition-opacity shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
