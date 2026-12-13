import React, { Suspense, lazy, useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppShell } from './components/AppShell';
import { AccountPendingView, ErrorView, LoadingSkeleton } from './components/ui';
import type { HttpErrorCode } from './lib/types';
import { isPublicWebsitePath, matchPrivateRoute, normalizePathname, VALID_ERROR_CODES, type MatchedPrivateRoute } from './lib/routes';

const PublicPortalPage = lazy(() => import('./pages/PublicPortalPage').then((m) => ({ default: m.PublicPortalPage })));
const PublicAboutPage = lazy(() => import('./pages/PublicAboutPage').then((m) => ({ default: m.PublicAboutPage })));
const PublicRegionsPage = lazy(() => import('./pages/PublicRegionsPage').then((m) => ({ default: m.PublicRegionsPage })));
const PublicLegalPage = lazy(() => import('./pages/PublicLegalPage').then((m) => ({ default: m.PublicLegalPage })));
const HelpPage = lazy(() => import('./pages/HelpPage').then((m) => ({ default: m.HelpPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const OrganizationPage = lazy(() => import('./pages/OrganizationAndBatchesPages').then((m) => ({ default: m.OrganizationPage })));
const BatchesPage = lazy(() => import('./pages/OrganizationAndBatchesPages').then((m) => ({ default: m.BatchesPage })));
const PersonnelPage = lazy(() => import('./pages/PersonnelPage').then((m) => ({ default: m.PersonnelPage })));
const RegionsPage = lazy(() => import('./pages/RegionsPage').then((m) => ({ default: m.RegionsPage })));
const ProposalsPage = lazy(() => import('./pages/ProposalsPage').then((m) => ({ default: m.ProposalsPage })));
const LklPage = lazy(() => import('./pages/LklPage').then((m) => ({ default: m.LklPage })));
const CoordinatorReportsPage = lazy(() => import('./pages/CoordinatorReportsPage').then((m) => ({ default: m.CoordinatorReportsPage })));
const TasksPage = lazy(() => import('./pages/TasksAndDocsPages').then((m) => ({ default: m.TasksPage })));
const DocumentsPage = lazy(() => import('./pages/TasksAndDocsPages').then((m) => ({ default: m.DocumentsPage })));
const OfficialDocCenterPage = lazy(() =>
  import('./pages/OfficialDocCenterPage').then((m) => ({ default: m.OfficialDocCenterPage }))
);
const VerifyLookupPage = lazy(() =>
  import('./pages/VerifyLookupPage').then((m) => ({ default: m.VerifyLookupPage }))
);
const VerifyValidPage = lazy(() =>
  import('./pages/VerifyValidPage').then((m) => ({ default: m.VerifyValidPage }))
);
const VerifyInvalidPage = lazy(() =>
  import('./pages/VerifyInvalidPage').then((m) => ({ default: m.VerifyInvalidPage }))
);
const AnnouncementsPage = lazy(() => import('./pages/CommsPages').then((m) => ({ default: m.AnnouncementsPage })));
const CalendarPage = lazy(() => import('./pages/CommsPages').then((m) => ({ default: m.CalendarPage })));
const NotificationsPage = lazy(() => import('./pages/CommsPages').then((m) => ({ default: m.NotificationsPage })));
const SafeguardingPage = lazy(() => import('./pages/SafetyEvalArchivePages').then((m) => ({ default: m.SafeguardingPage })));
const EvaluationsPage = lazy(() => import('./pages/SafetyEvalArchivePages').then((m) => ({ default: m.EvaluationsPage })));
const ArchivePage = lazy(() => import('./pages/SafetyEvalArchivePages').then((m) => ({ default: m.ArchivePage })));
const SystemAdminPage = lazy(() => import('./pages/SystemAndSettingsPages').then((m) => ({ default: m.SystemAdminPage })));
const SettingsPage = lazy(() => import('./pages/SystemAndSettingsPages').then((m) => ({ default: m.SettingsPage })));
const MyActivityPage = lazy(() => import('./pages/MyActivityPage').then((m) => ({ default: m.MyActivityPage })));
const AlumniPage = lazy(() => import('./pages/AlumniPage').then((m) => ({ default: m.AlumniPage })));
const ApprovalCenterPage = lazy(() => import('./pages/ApprovalCenterPage').then((m) => ({ default: m.ApprovalCenterPage })));
const EmailCenterPage = lazy(() => import('./pages/EmailCenterPage').then((m) => ({ default: m.EmailCenterPage })));
const ProgramsPage = lazy(() => import('./pages/ProgramsAndCorrespondencePages').then((m) => ({ default: m.ProgramsPage })));
const CorrespondencePage = lazy(() => import('./pages/ProgramsAndCorrespondencePages').then((m) => ({ default: m.CorrespondencePage })));
const BerandaPage = lazy(() => import('./pages/BerandaPage').then((m) => ({ default: m.BerandaPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const SupportCenterPage = lazy(() => import('./pages/SupportCenterPage').then((m) => ({ default: m.SupportCenterPage })));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const PublicNewsPage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicNewsPage })));
const PublicGalleryPage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicGalleryPage })));
const PublicFormsPage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicFormsPage })));
const PublicPartnerPage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicPartnerPage })));
const PublicPortfoliosPage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicPortfoliosPage })));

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
      return <CoordinatorReportsPage mode={route.mode} id={route.id} />;
    case 'tasks':
      return <TasksPage scope={route.scope} mode={route.mode} id={route.id} />;
    case 'official_doc_center':
      return <OfficialDocCenterPage initialTab={route.initialTab} />;
    case 'documents':
      return <DocumentsPage mode={route.mode} id={route.id} />;
    case 'announcements':
      return <AnnouncementsPage mode={route.mode} />;
    case 'calendar':
      return <CalendarPage mode={route.mode} />;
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
      return <CorrespondencePage mode={route.mode} id={route.id} />;
    case 'system':
      return <SystemAdminPage initialTab={route.initialTab} />;
    case 'profile':
      return <ProfilePage />;
    case 'settings':
      return <SettingsPage initialTab={route.initialTab} />;
    case 'help':
      return <HelpPage />;
    case 'support':
      return <SupportCenterPage initialTicketId={route.id} />;
    case 'legal':
      return <PublicLegalPage section={route.section} />;
    case 'analytics':
      return <AnalyticsPage />;
  }
}

function renderVerifyRoute(normalizedPath: string): React.ReactNode | null {
  if (
    normalizedPath === '/verify' ||
    normalizedPath === '/verify/valid' ||
    normalizedPath === '/verify/invalid' ||
    normalizedPath === '/verify/terverifikasi' ||
    normalizedPath === '/v'
  ) {
    return <VerifyLookupPage />;
  }
  if (normalizedPath.startsWith('/verify/valid/')) {
    const vid = decodeURIComponent(normalizedPath.slice('/verify/valid/'.length)).split('/')[0];
    return vid ? <VerifyValidPage documentId={vid} /> : <VerifyLookupPage />;
  }
  if (normalizedPath.startsWith('/verify/terverifikasi/')) {
    const vid = decodeURIComponent(normalizedPath.slice('/verify/terverifikasi/'.length)).split('/')[0];
    return vid ? <VerifyValidPage documentId={vid} /> : <VerifyLookupPage />;
  }
  if (normalizedPath.startsWith('/verify/invalid/')) {
    const vid = decodeURIComponent(normalizedPath.slice('/verify/invalid/'.length)).split('/')[0];
    return vid ? <VerifyInvalidPage documentId={vid} /> : <VerifyLookupPage />;
  }
  if (normalizedPath.startsWith('/verify/')) {
    const vid = decodeURIComponent(normalizedPath.slice('/verify/'.length));
    return <VerifyLookupPage initialQuery={vid} />;
  }
  if (normalizedPath.startsWith('/v/')) {
    const vid = decodeURIComponent(normalizedPath.slice('/v/'.length));
    return <VerifyLookupPage initialQuery={vid} />;
  }
  return null;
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
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-slate-950">
        <div className="w-full max-w-md space-y-4">
          <div className="flex items-center gap-3">
            <img
              src="/assets/optimized/icon-app-sd_f7fda3a9.webp"
              width={40}
              height={40}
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

  // Maintenance Mode = Dedicated HTTP 503 Service Unavailable for blocked routes
  // /admin-access and /superadmin-access stay reachable for Super Admin recovery; public informational routes stay reachable when maintenanceBlockPublic is false
  const isPublicInfoRoute =
    isPublicWebsitePath(normalizedPath) &&
    normalizedPath !== '/login' &&
    !normalizedPath.startsWith('/aktivasi') &&
    normalizedPath !== '/forgot-password' &&
    normalizedPath !== '/lupa-password' &&
    normalizedPath !== '/reset-password' &&
    normalizedPath !== '/reset-sandi';

  const maintenanceScheduleLabel =
    maintenanceScheduleStart || maintenanceScheduleEnd
      ? `${maintenanceScheduleStart || 'Sekarang'} — ${maintenanceScheduleEnd || 'Hingga Pemberitahuan Berikutnya'}`
      : undefined;

  const isMaintenancePathBlockedClient = (() => {
    if (!maintenanceMode) return false;
    if (maintenanceScopeMode === 'public_only') {
      return isPublicInfoRoute;
    }
    if (maintenanceScopeMode === 'specific_pages' || maintenanceScopeMode === 'specific_modules') {
      if (maintenanceBlockedTargets.length === 0) return false;
      const cleanRoute = normalizedPath.toLowerCase();
      return maintenanceBlockedTargets.some((t) => {
        const cleanT = t.trim().toLowerCase().replace(/^\/+/, '');
        if (!cleanT) return false;
        return cleanRoute === `/${cleanT}` || cleanRoute.startsWith(`/${cleanT}/`) || cleanRoute.includes(cleanT);
      });
    }
    return !(!maintenanceBlockPublic && isPublicInfoRoute);
  })();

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
    if (isMaintenancePathBlockedClient) {
      return (
        <ErrorView
          code={503}
          title={maintenanceTitle || 'Portal Sedang Dalam Pemeliharaan Terjadwal (503)'}
          message={
            maintenanceMessage ||
            'SATU DPBI sedang menjalani pemeliharaan sistem terjadwal untuk meningkatkan keandalan layanan nasional. Seluruh data tersimpan dengan aman.'
          }
          description={maintenanceDescription || undefined}
          eta={maintenanceEta?.trim() ? maintenanceEta.trim() : undefined}
          contact={maintenanceContact?.trim() ? maintenanceContact.trim() : undefined}
          phone={maintenancePhone?.trim() ? maintenancePhone.trim() : undefined}
          infoUrl={maintenanceInfoUrl?.trim() ? maintenanceInfoUrl.trim() : undefined}
          logoUrl={maintenanceLogoUrl?.trim() ? maintenanceLogoUrl.trim() : undefined}
          illustration={maintenanceIllustration || undefined}
          maintenanceTheme={maintenanceTheme || undefined}
          scheduleWindow={maintenanceScheduleLabel}
          hideRecoveryHint
          onRetry={async () => {
            await refreshSystemMeta();
            window.location.reload();
          }}
          onLogout={user ? logout : undefined}
        />
      );
    }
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
        description={maintenanceDescription || undefined}
        eta={maintenanceEta || undefined}
        contact={maintenanceContact || undefined}
        phone={maintenancePhone || undefined}
        infoUrl={maintenanceInfoUrl || undefined}
        logoUrl={maintenanceLogoUrl || undefined}
        illustration={maintenanceIllustration || undefined}
        maintenanceTheme={maintenanceTheme || undefined}
        scheduleWindow={maintenanceScheduleLabel}
        hideRecoveryHint
        onRetry={async () => {
          await refreshSystemMeta();
          window.location.reload();
        }}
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
    if (normalizedPath.startsWith('/pengumuman/')) {
      const slug = decodeURIComponent(normalizedPath.slice('/pengumuman/'.length)).split('/')[0];
      return <PublicPortalPage mode="announcement_detail" announcementSlug={slug || undefined} />;
    }
    if (normalizedPath === '/berita') {
      return <PublicNewsPage />;
    }
    if (normalizedPath.startsWith('/berita/')) {
      const slug = decodeURIComponent(normalizedPath.slice('/berita/'.length)).split('/')[0];
      return <PublicNewsPage slug={slug || undefined} />;
    }
    if (normalizedPath === '/galeri') {
      return <PublicGalleryPage />;
    }
    if (normalizedPath === '/formulir') {
      return <PublicFormsPage />;
    }
    if (normalizedPath.startsWith('/formulir/')) {
      const slug = decodeURIComponent(normalizedPath.slice('/formulir/'.length)).split('/')[0];
      return <PublicFormsPage slug={slug || undefined} />;
    }
    if (normalizedPath === '/mitra') {
      return <PublicPartnerPage />;
    }
    if (normalizedPath === '/portofolio') {
      return <PublicPortfoliosPage />;
    }
    const verifyUnauthView = renderVerifyRoute(normalizedPath);
    if (verifyUnauthView) {
      return verifyUnauthView;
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
  const verifyAuthView = renderVerifyRoute(normalizedPath);
  if (verifyAuthView) {
    return verifyAuthView;
  }
  if (normalizedPath.startsWith('/pengumuman/')) {
    const slug = decodeURIComponent(normalizedPath.slice('/pengumuman/'.length)).split('/')[0];
    return <PublicPortalPage mode="announcement_detail" announcementSlug={slug || undefined} />;
  }
  if (normalizedPath === '/berita') {
    return <PublicNewsPage />;
  }
  if (normalizedPath.startsWith('/berita/')) {
    const slug = decodeURIComponent(normalizedPath.slice('/berita/'.length)).split('/')[0];
    return <PublicNewsPage slug={slug || undefined} />;
  }
  if (normalizedPath === '/galeri') {
    return <PublicGalleryPage />;
  }
  if (normalizedPath === '/formulir') {
    return <PublicFormsPage />;
  }
  if (normalizedPath.startsWith('/formulir/')) {
    const slug = decodeURIComponent(normalizedPath.slice('/formulir/'.length)).split('/')[0];
    return <PublicFormsPage slug={slug || undefined} />;
  }
  if (normalizedPath === '/mitra') {
    return <PublicPartnerPage />;
  }
  if (normalizedPath === '/portofolio') {
    return <PublicPortfoliosPage />;
  }

  if (isAdminAccessPath && user.role !== 'super_admin') {
    return (
      <AppShell>
        <ErrorView
          code={403}
          title="Akses Khusus Super Admin (403)"
          message="Portal akses khusus ini hanya diperuntukkan bagi akun Super Admin."
          hideRecoveryHint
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
            src="/assets/optimized/icon-app-sd_f7fda3a9.webp"
            width={64}
            height={64}
            alt=""
            referrerPolicy="no-referrer"
            className="w-16 h-16 rounded-2xl object-contain shadow-md border border-slate-200 dark:border-slate-800"
          />
          <div className="text-center">
            <p className="font-display font-bold text-base tracking-tight text-slate-900 dark:text-white">
              SATU <span className="text-[#0284C7]">DPBI</span>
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
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#090D16]">
                <div className="w-full max-w-2xl">
                  <LoadingSkeleton rows={5} />
                </div>
              </div>
            }
          >
            <AppRouter />
          </Suspense>
        </AuthProvider>
      </AppErrorBoundary>
    </MotionConfig>
  );
}
