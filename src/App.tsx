import React, { useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppShell } from './components/AppShell';
import { AccountPendingView, ErrorView, LoadingSkeleton } from './components/ui';
import type { HttpErrorCode } from './lib/types';
import { matchPrivateRoute, normalizePathname, VALID_ERROR_CODES, type MatchedPrivateRoute } from './lib/routes';

import { PublicPortalPage } from './pages/PublicPortalPage';
import { PublicAboutPage } from './pages/PublicAboutPage';
import { PublicRegionsPage } from './pages/PublicRegionsPage';
import { PublicLegalPage } from './pages/PublicLegalPage';
import { HelpPage } from './pages/HelpPage';
import { DashboardPage } from './pages/DashboardPage';
import { OrganizationPage, BatchesPage } from './pages/OrganizationAndBatchesPages';
import { PersonnelPage } from './pages/PersonnelPage';
import { RegionsPage } from './pages/RegionsPage';
import { ProposalsPage } from './pages/ProposalsPage';
import { LklPage } from './pages/LklPage';
import { CoordinatorReportsPage } from './pages/CoordinatorReportsPage';
import { TasksPage, DocumentsPage } from './pages/TasksAndDocsPages';
import { AnnouncementsPage, CalendarPage, NotificationsPage } from './pages/CommsPages';
import { SafeguardingPage, EvaluationsPage, ArchivePage } from './pages/SafetyEvalArchivePages';
import { SystemAdminPage, SettingsPage } from './pages/SystemAndSettingsPages';
import { MyActivityPage } from './pages/MyActivityPage';
import { AlumniPage } from './pages/AlumniPage';
import { ApprovalCenterPage } from './pages/ApprovalCenterPage';
import { EmailCenterPage } from './pages/EmailCenterPage';
import { ProgramsPage, CorrespondencePage } from './pages/ProgramsAndCorrespondencePages';
import { BerandaPage } from './pages/BerandaPage';
import { SupportCenterPage } from './pages/SupportCenterPage';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError() {
    return {
      hasError: true,
      message: 'Terjadi gangguan sementara pada antarmuka portal. Tidak ada data teknis sensitif yang ditampilkan.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <ErrorView
          code={500}
          message={this.state.message}
          onRetry={() => window.location.reload()}
          onBack={() => {
            this.setState({ hasError: false, message: '' });
            window.location.href = '/';
          }}
        />
      );
    }
    return this.props.children;
  }
}

function renderMatchedPage(route: MatchedPrivateRoute): React.ReactNode {
  switch (route.kind) {
    case 'beranda':
      return <BerandaPage />;
    case 'dashboard':
      return <DashboardPage />;
    case 'my_activity':
      return <MyActivityPage />;
    case 'organization':
      return <OrganizationPage />;
    case 'personnel':
      return <PersonnelPage initialMode={route.mode} initialId={route.id} />;
    case 'regions':
      return <RegionsPage initialId={route.id} />;
    case 'batches':
      return <BatchesPage initialId={route.id} />;
    case 'alumni':
      return <AlumniPage />;
    case 'proposals':
      return <ProposalsPage initialMode={route.mode} initialId={route.id} />;
    case 'lkl':
      return <LklPage initialMode={route.mode} initialId={route.id} />;
    case 'coordinator_reports':
      return <CoordinatorReportsPage />;
    case 'tasks':
      return <TasksPage scope={route.scope} initialId={route.id} />;
    case 'documents':
      return <DocumentsPage initialId={route.id} />;
    case 'announcements':
      return <AnnouncementsPage />;
    case 'calendar':
      return <CalendarPage />;
    case 'notifications':
      return <NotificationsPage />;
    case 'safeguarding':
      return <SafeguardingPage />;
    case 'evaluations':
      return <EvaluationsPage />;
    case 'archive':
      return <ArchivePage />;
    case 'approval_center':
      return <ApprovalCenterPage />;
    case 'email':
      return <EmailCenterPage />;
    case 'programs':
      return <ProgramsPage initialSlug={route.slug} />;
    case 'correspondence':
      return <CorrespondencePage />;
    case 'system':
      return <SystemAdminPage initialTab={route.initialTab} />;
    case 'settings':
      return <SettingsPage initialTab={route.initialTab} />;
    case 'help':
      return <HelpPage />;
    case 'support':
      return <SupportCenterPage />;
    case 'legal':
      return <PublicLegalPage section={route.section} />;
  }
}

function AppRouter() {
  const {
    user,
    loading,
    currentPath,
    navigate,
    can,
    sessionExpiredReason,
    clearSessionExpired,
    accountPending,
    setAccountPending,
    pendingRedirectPath,
    setPendingRedirectPath,
    preferences,
    maintenanceMode,
    maintenanceTitle,
    maintenanceMessage,
    maintenanceEta,
    maintenanceContact,
    maintenanceBlockPublic,
    logout,
    refreshSystemMeta,
  } = useAuth();

  const [showSplash, setShowSplash] = useState(() => {
    if (typeof window === 'undefined') return false;
    if (window.location.search.includes('autostart=1')) return false;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
    return !sessionStorage.getItem('satu_dpbi_splash_seen');
  });
  const [splashFading, setSplashFading] = useState(false);

  useEffect(() => {
    if (!showSplash) return;
    sessionStorage.setItem('satu_dpbi_splash_seen', '1');
    const fadeTimer = setTimeout(() => setSplashFading(true), 320);
    const hideTimer = setTimeout(() => setShowSplash(false), 620);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(hideTimer);
    };
  }, [showSplash]);

  const normalizedPath = normalizePathname(currentPath);
  const homePath = preferences.startPage || '/beranda';

  const isAdminAccessPath =
    normalizedPath === '/admin-access' || normalizedPath === '/superadmin-access';

  useEffect(() => {
    if (
      !loading &&
      user &&
      (normalizedPath === '/login' || (isAdminAccessPath && user.role === 'super_admin'))
    ) {
      if (pendingRedirectPath) {
        const dest = pendingRedirectPath;
        setPendingRedirectPath(null);
        navigate(dest);
      } else {
        navigate(homePath);
      }
    }
  }, [
    loading,
    user,
    normalizedPath,
    isAdminAccessPath,
    navigate,
    pendingRedirectPath,
    setPendingRedirectPath,
    homePath,
  ]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F1F5F9] dark:bg-slate-950">
        <div className="w-full max-w-md space-y-4">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/icon-app-sd_f7fda3a9.png"
              alt="Ikon Aplikasi SATU DPBI"
              className="w-10 h-10 rounded-xl object-cover border border-slate-200 dark:border-slate-800"
            />
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">SATU DPBI</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Memverifikasi sesi otentikasi...</p>
            </div>
          </div>
          <LoadingSkeleton rows={3} />
        </div>
      </div>
    );
  }

  if (accountPending) {
    return (
      <AccountPendingView
        onBack={() => {
          setAccountPending(false);
          navigate('/login');
        }}
      />
    );
  }

  if (sessionExpiredReason) {
    return (
      <ErrorView
        code={419}
        message={sessionExpiredReason}
        onLogin={() => {
          clearSessionExpired();
          navigate('/login');
        }}
        onBack={() => {
          clearSessionExpired();
          navigate('/');
        }}
      />
    );
  }

  // Strict Maintenance Mode = Real HTTP 404 Lockdown for public & non-Super Admin roles
  // Only /admin-access and /superadmin-access remain reachable so Super Admin can sign in
  if (maintenanceMode && (!user || user.role !== 'super_admin')) {
    if (isAdminAccessPath) {
      if (!user) {
        return <PublicPortalPage mode="admin_access" />;
      }
      return (
        <ErrorView
          code={403}
          title="Akses Khusus Super Admin (403)"
          message="Portal akses khusus ini hanya diperuntukkan bagi Super Admin."
          onLogout={logout}
          hideRecoveryHint
        />
      );
    }
    return (
      <ErrorView
        code={404}
        title="404 — Halaman Tidak Ditemukan"
        message="Halaman atau sumber daya yang Anda minta tidak tersedia."
        onLogout={user ? logout : undefined}
        hideRecoveryHint
      />
    );
  }

  if (normalizedPath === '/pemeliharaan') {
    const view = (
      <ErrorView
        code={503}
        title={maintenanceTitle || 'Portal Sedang Dalam Pemeliharaan Terjadwal (503)'}
        message={
          maintenanceMessage ||
          'SATU DPBI sedang menjalani pemeliharaan sistem terjadwal untuk meningkatkan keandalan layanan nasional. Seluruh data tersimpan dengan aman.'
        }
        eta={maintenanceEta || undefined}
        contact={maintenanceContact || undefined}
        onRetry={async () => {
          await refreshSystemMeta();
          window.location.reload();
        }}
        onLogin={!user ? () => navigate('/login') : undefined}
        loginLabel="Masuk Pengelola (Super Admin)"
        onBack={() => navigate(user ? '/dashboard' : '/')}
      />
    );
    return user ? <AppShell>{view}</AppShell> : view;
  }

  const directErrorCodeMatch = /^\/(400|401|403|404|419|422|429|500|502|503)$/.exec(normalizedPath);
  if (normalizedPath.startsWith('/error/') || directErrorCodeMatch) {
    const rawCode = directErrorCodeMatch
      ? Number(directErrorCodeMatch[1])
      : Number(normalizedPath.replace('/error/', ''));
    const errorCode: HttpErrorCode = VALID_ERROR_CODES.includes(rawCode as HttpErrorCode)
      ? (rawCode as HttpErrorCode)
      : 404;
    const view = (
      <ErrorView
        code={errorCode}
        onLogin={!user ? () => navigate('/login') : undefined}
        onRetry={errorCode >= 500 ? () => window.location.reload() : undefined}
        onBack={() => navigate(user ? '/dashboard' : '/')}
      />
    );
    return user ? <AppShell>{view}</AppShell> : view;
  }

  if (!user) {
    if (normalizedPath === '/') {
      return <PublicPortalPage mode="home" />;
    }
    if (normalizedPath === '/tentang') {
      return <PublicAboutPage />;
    }
    if (normalizedPath === '/privasi') {
      return <PublicLegalPage section="privasi" />;
    }
    if (normalizedPath === '/ketentuan' || normalizedPath === '/hak-cipta') {
      return <PublicLegalPage section="ketentuan" />;
    }
    if (normalizedPath === '/wilayah') {
      return <PublicRegionsPage />;
    }
    if (normalizedPath.startsWith('/wilayah/')) {
      const code = decodeURIComponent(normalizedPath.slice('/wilayah/'.length)).replace(/[^0-9]/g, '');
      return <PublicRegionsPage initialCode={code || undefined} />;
    }
    if (normalizedPath === '/program') {
      return <ProgramsPage isPublicMode />;
    }
    if (normalizedPath.startsWith('/program/')) {
      const slug = decodeURIComponent(normalizedPath.slice('/program/'.length));
      return <ProgramsPage initialSlug={slug} isPublicMode />;
    }
    if (normalizedPath === '/login') {
      return <PublicPortalPage mode="auth" initialAuthTab="login" />;
    }
    if (isAdminAccessPath) {
      return <PublicPortalPage mode="admin_access" />;
    }
    if (normalizedPath === '/forgot-password' || normalizedPath === '/lupa-password') {
      return <PublicPortalPage mode="auth" initialAuthTab="forgot" />;
    }
    if (normalizedPath === '/reset-password' || normalizedPath === '/reset-sandi') {
      return <PublicPortalPage mode="auth" initialAuthTab="reset" />;
    }
    if (
      normalizedPath === '/aktivasi' ||
      normalizedPath === '/aktivasi-akun' ||
      normalizedPath === '/aktivasi-undangan' ||
      normalizedPath === '/verifikasi-undangan'
    ) {
      return <PublicPortalPage mode="auth" initialAuthTab="invite" />;
    }
    if (normalizedPath === '/bantuan' || normalizedPath === '/pusat-bantuan') {
      return <HelpPage />;
    }
    if (matchPrivateRoute(normalizedPath)) {
      return (
        <ErrorView
          code={401}
          onLogin={() => {
            setPendingRedirectPath(normalizedPath);
            navigate('/login');
          }}
          onBack={() => navigate('/')}
        />
      );
    }
    return <ErrorView code={404} onBack={() => navigate('/')} />;
  }

  if (normalizedPath === '/tentang') {
    return <PublicAboutPage />;
  }

  if (isAdminAccessPath && user.role !== 'super_admin') {
    return (
      <AppShell>
        <ErrorView
          code={403}
          title="Akses Khusus Super Admin (403)"
          message="Portal akses khusus /admin-access hanya diperuntukkan bagi akun Super Admin."
          onBack={() => navigate('/beranda')}
        />
      </AppShell>
    );
  }

  const effectivePath =
    normalizedPath === '/' || normalizedPath === '/login' || isAdminAccessPath ? homePath : normalizedPath;
  const route = matchPrivateRoute(effectivePath);

  if (!route) {
    return (
      <AppShell>
        <ErrorView
          code={404}
          message={`Modul untuk rute "${effectivePath}" tidak tersedia di dalam sistem.`}
          onBack={() => navigate('/beranda')}
          onReportIssue={() => navigate(`/kendala?from=${encodeURIComponent(effectivePath)}`)}
        />
      </AppShell>
    );
  }

  if ('module' in route && route.module && !can(route.module, 'view')) {
    return (
      <AppShell>
        <ErrorView
          code={403}
          onBack={() => navigate('/beranda')}
          onReportIssue={() => navigate(`/kendala?from=${encodeURIComponent(effectivePath)}`)}
        />
      </AppShell>
    );
  }

  if (effectivePath === '/pengaturan/pengguna' && !can('pengaturan', 'manage')) {
    return (
      <AppShell>
        <ErrorView
          code={403}
          onBack={() => navigate('/beranda')}
          onReportIssue={() => navigate(`/kendala?from=${encodeURIComponent(effectivePath)}`)}
        />
      </AppShell>
    );
  }

  const canCmsAccess =
    can('pengaturan', 'manage') ||
    user.role === 'sekretariat_nasional' ||
    (user.role === 'pengurus_nasional' && (user.bidang || '').toLowerCase().includes('media'));

  if ((effectivePath === '/pengaturan/cms' || effectivePath === '/cms') && !canCmsAccess) {
    return (
      <AppShell>
        <ErrorView
          code={403}
          onBack={() => navigate('/beranda')}
          onReportIssue={() => navigate(`/kendala?from=${encodeURIComponent(effectivePath)}`)}
        />
      </AppShell>
    );
  }

  return (
    <>
      <AppShell>{renderMatchedPage(route)}</AppShell>
      {showSplash && (
        <div
          aria-hidden="true"
          className={`fixed inset-0 z-[100] bg-white dark:bg-slate-950 flex flex-col items-center justify-center gap-3 transition-opacity duration-300 pointer-events-none ${
            splashFading ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <img
            src="/assets/aistudio/icon-app-sd_f7fda3a9.png"
            alt=""
            referrerPolicy="no-referrer"
            className="w-16 h-16 rounded-2xl object-contain shadow-md border border-slate-200 dark:border-slate-800"
          />
          <div className="text-center">
            <p className="font-display font-bold text-base tracking-tight text-slate-900 dark:text-white">
              SATU <span className="text-[#0EA5E9]">DPBI</span>
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Satu Sistem, Satu Data, Satu Koordinasi
            </p>
          </div>
        </div>
      )}
    </>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AppErrorBoundary>
        <AuthProvider>
          <AppRouter />
        </AuthProvider>
      </AppErrorBoundary>
    </MotionConfig>
  );
}
