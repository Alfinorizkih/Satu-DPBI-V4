import React, { Suspense, lazy, useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppShell } from './components/AppShell';
import { AccountPendingView, ErrorView, LoadingSkeleton } from './components/ui';
import type { HttpErrorCode } from './lib/types';
import { isPublicWebsitePath, matchPrivateRoute, normalizePathname, VALID_ERROR_CODES, type MatchedPrivateRoute } from './lib/routes';

const PublicPortalPage = lazy(() => import('./pages/PublicPortalPage').then((m) => ({ default: m.PublicPortalPage })));
const PublicAboutPage = lazy(() => import('./pages/PublicAboutPage').then((m) => ({ default: m.PublicAboutPage })));
const PublicDirectoryPage = lazy(() => import('./pages/PublicDirectoryPage').then((m) => ({ default: m.PublicDirectoryPage })));
const PublicRegionsPage = lazy(() => import('./pages/PublicRegionsPage').then((m) => ({ default: m.PublicRegionsPage })));
const RegionalBoardManagementPage = lazy(() => import('./pages/RegionalBoardManagementPage').then((m) => ({ default: m.RegionalBoardManagementPage })));
const ApiIntegrationCenterPage = lazy(() => import('./pages/ApiIntegrationCenterPage').then((m) => ({ default: m.ApiIntegrationCenterPage })));
const ApiOverviewPage = lazy(() => import('./pages/adminApi/ApiOverviewAndAppsPages').then((m) => ({ default: m.ApiOverviewPage })));
const ApiApplicationsPage = lazy(() => import('./pages/adminApi/ApiOverviewAndAppsPages').then((m) => ({ default: m.ApiApplicationsPage })));
const ApiApplicationDetailPage = lazy(() => import('./pages/adminApi/ApiOverviewAndAppsPages').then((m) => ({ default: m.ApiApplicationDetailPage })));
const ApiKeysManagementPage = lazy(() => import('./pages/adminApi/ApiOverviewAndAppsPages').then((m) => ({ default: m.ApiKeysManagementPage })));
const ApiScopesCatalogPage = lazy(() => import('./pages/adminApi/ApiOverviewAndAppsPages').then((m) => ({ default: m.ApiScopesCatalogPage })));
const ApiDatabaseListPage = lazy(() => import('./pages/adminApi/ApiDataStoragePages').then((m) => ({ default: m.ApiDatabaseListPage })));
const ApiDatabaseWorkspacePage = lazy(() => import('./pages/adminApi/ApiDataStoragePages').then((m) => ({ default: m.ApiDatabaseWorkspacePage })));
const ApiStorageListPage = lazy(() => import('./pages/adminApi/ApiDataStoragePages').then((m) => ({ default: m.ApiStorageListPage })));
const ApiStorageWorkspacePage = lazy(() => import('./pages/adminApi/ApiDataStoragePages').then((m) => ({ default: m.ApiStorageWorkspacePage })));
const ApiEmailServicePage = lazy(() => import('./pages/adminApi/ApiServicesPages').then((m) => ({ default: m.ApiEmailServicePage })));
const ApiImportEnginePage = lazy(() => import('./pages/adminApi/ApiServicesPages').then((m) => ({ default: m.ApiImportEnginePage })));
const ApiExportEnginePage = lazy(() => import('./pages/adminApi/ApiServicesPages').then((m) => ({ default: m.ApiExportEnginePage })));
const ApiWebhooksPage = lazy(() => import('./pages/adminApi/ApiServicesPages').then((m) => ({ default: m.ApiWebhooksPage })));
const ApiQueuesPage = lazy(() => import('./pages/adminApi/ApiServicesPages').then((m) => ({ default: m.ApiQueuesPage })));
const ApiSelectionSyncPage = lazy(() => import('./pages/adminApi/ApiSelectionMonitorPages').then((m) => ({ default: m.ApiSelectionSyncPage })));
const ApiMonitoringPage = lazy(() => import('./pages/adminApi/ApiSelectionMonitorPages').then((m) => ({ default: m.ApiMonitoringPage })));
const ApiBackupsPage = lazy(() => import('./pages/adminApi/ApiSelectionMonitorPages').then((m) => ({ default: m.ApiBackupsPage })));
const ApiIncidentsAlertsPage = lazy(() => import('./pages/adminApi/ApiSelectionMonitorPages').then((m) => ({ default: m.ApiIncidentsAlertsPage })));
const ApiAuditLogsPage = lazy(() => import('./pages/adminApi/ApiSelectionMonitorPages').then((m) => ({ default: m.ApiAuditLogsPage })));
const ApiDocumentationPage = lazy(() => import('./pages/adminApi/ApiSelectionMonitorPages').then((m) => ({ default: m.ApiDocumentationPage })));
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
const PublicAuthorPage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicAuthorPage })));
const PublicGalleryPage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicGalleryPage })));
const PublicFormsPage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicFormsPage })));
const PublicPartnerPage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicPartnerPage })));
const PublicPartnerProfilePage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicPartnerProfilePage })));
const PublicUnsubscribePage = lazy(() => import('./pages/PublicCommunityPages').then((m) => ({ default: m.PublicUnsubscribePage })));
const ContentStudioPage = lazy(() => import('./components/cms/CmsCommunityPanels').then((m) => ({ default: m.ContentStudioPage })));
const EditorialCalendarPage = lazy(() => import('./components/cms/StudioV49Pages').then((m) => ({ default: m.EditorialCalendarPage })));
const MediaLibraryPage = lazy(() => import('./components/cms/StudioV49Pages').then((m) => ({ default: m.MediaLibraryPage })));
const ContentAnalyticsPage = lazy(() => import('./components/cms/StudioV49Pages').then((m) => ({ default: m.ContentAnalyticsPage })));
const FormBuilderAdminPage = lazy(() => import('./components/cms/StudioV49Pages').then((m) => ({ default: m.FormBuilderAdminPage })));
const GalleryAdminPage = lazy(() => import('./components/cms/StudioV49Pages').then((m) => ({ default: m.GalleryAdminPage })));
const PartnerAdminPage = lazy(() => import('./components/cms/StudioV49Pages').then((m) => ({ default: m.PartnerAdminPage })));
const ChatPage = lazy(() => import('./pages/ChatPage').then((m) => ({ default: m.ChatPage })));
const ChatInviteJoinPage = lazy(() => import('./pages/ChatPage').then((m) => ({ default: m.ChatInviteJoinPage })));
const PublicDocsPortalPage = lazy(() => import('./pages/PublicDocsAndSopPages').then((m) => ({ default: m.PublicDocsPortalPage })));
const SharedDocumentViewerPage = lazy(() => import('./pages/SharedDocumentViewerPage').then((m) => ({ default: m.SharedDocumentViewerPage })));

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
    case 'regional_board':
      return <RegionalBoardManagementPage />;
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
      return <OfficialDocCenterPage initialTab={route.initialTab} initialDocId={route.docId} />;
    case 'documents':
      return <DocumentsPage mode={route.mode} id={route.id} />;
    case 'announcements':
      return <AnnouncementsPage mode={route.mode} id={route.id} />;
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
    case 'chat':
      return <ChatPage initialRoomId={route.roomId} initialChannelSlug={route.channelSlug} />;
    case 'chat_invite':
      return <ChatInviteJoinPage token={route.token} />;
    case 'system':
      return <SystemAdminPage initialTab={route.initialTab} />;
    case 'profile':
      return <ProfilePage />;
    case 'settings':
      return <SettingsPage initialTab={route.initialTab} />;
    case 'api_integrations':
      return <ApiIntegrationCenterPage />;
    case 'help':
      return <HelpPage />;
    case 'support':
      return <SupportCenterPage initialTicketId={route.id} />;
    case 'legal':
      return <PublicLegalPage section={route.section} />;
    case 'analytics':
      return <AnalyticsPage />;
    case 'content_studio':
      return <ContentStudioPage initialTab={route.initialTab} />;
    case 'editorial_calendar':
      return <EditorialCalendarPage />;
    case 'media_library':
      return <MediaLibraryPage />;
    case 'content_analytics':
      return <ContentAnalyticsPage />;
    case 'form_builder':
      return <FormBuilderAdminPage initialFormId={route.formId} initialMode={route.formMode} />;
    case 'gallery_admin':
      return <GalleryAdminPage />;
    case 'partner_admin':
      return <PartnerAdminPage />;
    case 'admin_api':
      switch (route.section) {
        case 'overview':
          return <ApiOverviewPage />;
        case 'applications':
          return <ApiApplicationsPage />;
        case 'application_detail':
          return <ApiApplicationDetailPage applicationId={route.appId || ''} />;
        case 'keys':
          return <ApiKeysManagementPage />;
        case 'scopes':
          return <ApiScopesCatalogPage />;
        case 'database':
          return <ApiDatabaseListPage />;
        case 'database_app':
          return <ApiDatabaseWorkspacePage applicationId={route.appId || ''} />;
        case 'storage':
          return <ApiStorageListPage />;
        case 'storage_app':
          return <ApiStorageWorkspacePage applicationId={route.appId || ''} />;
        case 'email':
          return <ApiEmailServicePage />;
        case 'import':
          return <ApiImportEnginePage />;
        case 'export':
          return <ApiExportEnginePage />;
        case 'webhooks':
          return <ApiWebhooksPage />;
        case 'queues':
          return <ApiQueuesPage />;
        case 'selection_sync':
          return <ApiSelectionSyncPage />;
        case 'monitoring':
          return <ApiMonitoringPage />;
        case 'backups':
          return <ApiBackupsPage />;
        case 'incidents':
          return <ApiIncidentsAlertsPage />;
        case 'audit':
          return <ApiAuditLogsPage />;
        case 'documentation':
          return <ApiDocumentationPage />;
      }
  }
}

function renderPublicCommunityRoute(normalizedPath: string): React.ReactNode | null {
  if (normalizedPath === '/berita') {
    return <PublicNewsPage contentType="berita" />;
  }
  if (normalizedPath.startsWith('/berita/kategori/')) {
    const categorySlug = decodeURIComponent(normalizedPath.slice('/berita/kategori/'.length)).split('/')[0];
    return <PublicNewsPage contentType="berita" categorySlug={categorySlug || undefined} />;
  }
  if (normalizedPath.startsWith('/berita/')) {
    const slug = decodeURIComponent(normalizedPath.slice('/berita/'.length)).split('/')[0];
    return <PublicNewsPage contentType="berita" slug={slug || undefined} />;
  }
  if (normalizedPath === '/artikel') {
    return <PublicNewsPage contentType="artikel" />;
  }
  if (normalizedPath.startsWith('/artikel/kategori/')) {
    const categorySlug = decodeURIComponent(normalizedPath.slice('/artikel/kategori/'.length)).split('/')[0];
    return <PublicNewsPage contentType="artikel" categorySlug={categorySlug || undefined} />;
  }
  if (normalizedPath.startsWith('/artikel/')) {
    const slug = decodeURIComponent(normalizedPath.slice('/artikel/'.length)).split('/')[0];
    return <PublicNewsPage contentType="artikel" slug={slug || undefined} />;
  }
  if (normalizedPath === '/opini') {
    return <PublicNewsPage contentType="opini" />;
  }
  if (normalizedPath.startsWith('/opini/kategori/')) {
    const categorySlug = decodeURIComponent(normalizedPath.slice('/opini/kategori/'.length)).split('/')[0];
    return <PublicNewsPage contentType="opini" categorySlug={categorySlug || undefined} />;
  }
  if (normalizedPath.startsWith('/opini/')) {
    const slug = decodeURIComponent(normalizedPath.slice('/opini/'.length)).split('/')[0];
    return <PublicNewsPage contentType="opini" slug={slug || undefined} />;
  }
  if (normalizedPath.startsWith('/penulis/')) {
    const authorKey = decodeURIComponent(normalizedPath.slice('/penulis/'.length)).split('/')[0];
    return authorKey ? <PublicAuthorPage authorKey={authorKey} /> : <PublicNewsPage contentType="artikel" />;
  }
  if (normalizedPath === '/berhenti-berlangganan') {
    return <PublicUnsubscribePage />;
  }
  if (normalizedPath === '/galeri') {
    return <PublicGalleryPage />;
  }
  if (normalizedPath === '/formulir') {
    return <PublicFormsPage />;
  }
  if (normalizedPath.startsWith('/formulir/') && normalizedPath !== '/formulir/buat') {
    const slug = decodeURIComponent(normalizedPath.slice('/formulir/'.length)).replace(/^\/+|\/+$/g, '');
    return <PublicFormsPage slug={slug || undefined} />;
  }
  if (normalizedPath === '/mitra') {
    return <PublicPartnerPage subPath="" />;
  }
  if (normalizedPath.startsWith('/mitra/profil/')) {
    const partnerId = decodeURIComponent(normalizedPath.slice('/mitra/profil/'.length)).split('/')[0];
    return partnerId ? <PublicPartnerProfilePage partnerId={partnerId} /> : <PublicPartnerPage subPath="" />;
  }
  if (normalizedPath.startsWith('/mitra/')) {
    const subPath = normalizedPath.slice('/mitra'.length);
    return <PublicPartnerPage subPath={subPath} />;
  }
  return null;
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

function renderPublicDocsRoute(normalizedPath: string, includeDokumenSlug: boolean): React.ReactNode | null {
  if (normalizedPath === '/pustaka-dokumen') {
    return <PublicDocsPortalPage initialMode="dokumen" />;
  }
  if (normalizedPath.startsWith('/pustaka-dokumen/')) {
    const slug = decodeURIComponent(normalizedPath.slice('/pustaka-dokumen/'.length)).split('/')[0];
    return <PublicDocsPortalPage initialMode="dokumen" slug={slug || undefined} />;
  }
  if (normalizedPath === '/pustaka-sop' || normalizedPath === '/sop') {
    return <PublicDocsPortalPage initialMode="sop" />;
  }
  if (normalizedPath.startsWith('/sop/')) {
    const slug = decodeURIComponent(normalizedPath.slice('/sop/'.length)).split('/')[0];
    return <PublicDocsPortalPage initialMode="sop" slug={slug || undefined} />;
  }
  if (includeDokumenSlug && normalizedPath.startsWith('/dokumen/') && normalizedPath !== '/dokumen/baru') {
    const slug = decodeURIComponent(normalizedPath.slice('/dokumen/'.length)).split('/')[0];
    return <PublicDocsPortalPage initialMode="dokumen" slug={slug || undefined} />;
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
      (normalizedPath === '/login' ||
        normalizedPath === '/masuk' ||
        (isAdminAccessPath && user.role === 'super_admin'))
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
      <div className="min-h-screen flex items-center justify-center p-6 bg-white dark:bg-[#09090B]">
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
    normalizedPath !== '/masuk' &&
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

  const directErrorCodeMatch = /^\/(400|401|403|404|410|419|422|429|500|502|503)$/.exec(normalizedPath);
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
    if (normalizedPath === '/direktori') {
      return <PublicDirectoryPage />;
    }
    if (normalizedPath.startsWith('/direktori/')) {
      const provSlug = decodeURIComponent(normalizedPath.slice('/direktori/'.length)).split('/')[0];
      return <PublicDirectoryPage provinceSlug={provSlug || undefined} />;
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
    if (normalizedPath.startsWith('/pengumuman/') && !matchPrivateRoute(normalizedPath)) {
      const slug = decodeURIComponent(normalizedPath.slice('/pengumuman/'.length)).split('/')[0];
      return <PublicPortalPage mode="announcement_detail" announcementSlug={slug || undefined} />;
    }
    const communityUnauthView = renderPublicCommunityRoute(normalizedPath);
    if (communityUnauthView) {
      return communityUnauthView;
    }
    const verifyUnauthView = renderVerifyRoute(normalizedPath);
    if (verifyUnauthView) {
      return verifyUnauthView;
    }
    const docsUnauthView = renderPublicDocsRoute(normalizedPath, true);
    if (docsUnauthView) {
      return docsUnauthView;
    }
    if (normalizedPath.startsWith('/share/dokumen/')) {
      const shareToken = decodeURIComponent(normalizedPath.slice('/share/dokumen/'.length)).split('/')[0];
      if (shareToken) return <SharedDocumentViewerPage token={shareToken} />;
    }
    if (normalizedPath === '/login' || normalizedPath === '/masuk') {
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
  if (normalizedPath === '/direktori') {
    return <PublicDirectoryPage />;
  }
  if (normalizedPath.startsWith('/direktori/')) {
    const provSlug = decodeURIComponent(normalizedPath.slice('/direktori/'.length)).split('/')[0];
    return <PublicDirectoryPage provinceSlug={provSlug || undefined} />;
  }
  const verifyAuthView = renderVerifyRoute(normalizedPath);
  if (verifyAuthView) {
    return verifyAuthView;
  }
  if (normalizedPath.startsWith('/pengumuman/') && !matchPrivateRoute(normalizedPath)) {
    const slug = decodeURIComponent(normalizedPath.slice('/pengumuman/'.length)).split('/')[0];
    return <PublicPortalPage mode="announcement_detail" announcementSlug={slug || undefined} />;
  }
  const communityAuthView = renderPublicCommunityRoute(normalizedPath);
  if (communityAuthView) {
    return communityAuthView;
  }
  const docsAuthView = renderPublicDocsRoute(normalizedPath, false);
  if (docsAuthView) {
    return docsAuthView;
  }
  if (normalizedPath.startsWith('/share/dokumen/')) {
    const shareToken = decodeURIComponent(normalizedPath.slice('/share/dokumen/'.length)).split('/')[0];
    if (shareToken) return <SharedDocumentViewerPage token={shareToken} />;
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
    normalizedPath === '/' || normalizedPath === '/login' || normalizedPath === '/masuk' || isAdminAccessPath
      ? homePath
      : normalizedPath;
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

  const canStudioAccess = ['duta', 'koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'wakil_super_admin', 'super_admin'].includes(
    user.role
  );
  const canEditorialManagerAccess = ['koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'wakil_super_admin', 'super_admin'].includes(
    user.role
  );
  const canPartnerManagerAccess = [
    'koordinator_wilayah',
    'pengurus_nasional',
    'sekretariat_nasional',
    'wakil_super_admin',
    'super_admin',
    'penanggung_jawab',
  ].includes(user.role);
  const canRegionalBoardAccess = [
    'koordinator_wilayah',
    'pengurus_nasional',
    'sekretariat_nasional',
    'wakil_super_admin',
    'super_admin',
  ].includes(user.role);

  if (route.kind === 'api_integrations' && user.role !== 'super_admin') {
    return (
      <AppShell>
        <ErrorView
          code={403}
          title="Akses Eksklusif Super Admin (403)"
          message="API Integration Center hanya dapat diakses oleh akun Super Admin."
          hideRecoveryHint
          onBack={() => navigate('/beranda')}
        />
      </AppShell>
    );
  }

  if (
    ((route.kind === 'content_studio' || route.kind === 'editorial_calendar' || route.kind === 'media_library') && !canStudioAccess) ||
    ((route.kind === 'content_analytics' || route.kind === 'form_builder' || route.kind === 'gallery_admin') && !canEditorialManagerAccess) ||
    (route.kind === 'partner_admin' && !canPartnerManagerAccess) ||
    (route.kind === 'regional_board' && !canRegionalBoardAccess)
  ) {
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
          className={`fixed inset-0 z-[100] bg-white dark:bg-[#09090B] flex flex-col items-center justify-center gap-3 transition-opacity duration-300 pointer-events-none ${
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
              <div className="min-h-screen flex items-center justify-center p-6 bg-white dark:bg-[#09090B]">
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
