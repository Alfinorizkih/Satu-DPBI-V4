import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Edit3,
  FileCode2,
  FolderLock,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Webhook,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatTanggalIndonesia } from '../lib/rbac';
import { EmptyState, ErrorView, GlassCard, LoadingSkeleton, Modal, StatusIndicator } from '../components/ui';

interface ScopeCatalogItem {
  scope: string;
  label: string;
  description: string;
  endpoint: string;
  group?: 'public' | 'integration' | 'tenant';
}

interface ApiKeyItem {
  id: string;
  keyPrefix: string;
  maskedToken: string;
  scopes: string[];
  status: 'aktif' | 'dicabut' | 'kedaluwarsa';
  expiresAt: string | null;
  rateLimitPerMin: number;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
  totalRequests: number;
  errorRequests: number;
  createdBy: string;
  createdAt: string;
}

interface ApiIntegrationItem {
  id: string;
  name: string;
  description: string;
  externalAppName: string;
  category: string;
  environment: 'production' | 'development';
  allowedDomains: string;
  rateLimitPerMin: number;
  status: 'aktif' | 'nonaktif' | 'dicabut';
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  keys: ApiKeyItem[];
}

interface OverviewResponse {
  kpis: {
    totalIntegrations: number;
    activeIntegrations: number;
    activeKeys: number;
    revokedKeys: number;
    expiredKeys: number;
    requestsToday: number;
    deniedToday: number;
    errorsToday: number;
    nearLimitCount: number;
  };
  usageByIntegration: Array<Record<string, unknown>>;
  nearLimitKeys: Array<{ keyId: string; keyPrefix: string; usedPerMin: number; limitPerMin: number; ratio: number }>;
  recentLogs: Array<Record<string, unknown>>;
  scopesCatalog: ScopeCatalogItem[];
}

interface ApiTenantItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  organizationName: string;
  allowedDomains: string;
  status: string;
  quotaDailyRequests: number;
  quotaStorageMb: number;
  integrationsCount: number;
  recordsCount: number;
  filesCount: number;
  storageUsedBytes: number;
  requestsToday: number;
  webhooksCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface TenantRecordItem {
  id: string;
  collection: string;
  externalRef: string | null;
  title: string;
  payload: unknown;
  status: string;
  updatedAt: string;
}

interface TenantFileItem {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string;
  visibility: string;
  createdAt: string;
}

interface TenantWebhookItem {
  id: string;
  tenantId: string;
  name: string;
  targetUrl: string;
  events: string[];
  isActive: boolean;
  createdBy: string;
  createdAt: string;
}

interface TenantWebhookLogItem {
  id: string;
  webhookId: string;
  eventName: string;
  statusCode: number | null;
  success: number;
  latencyMs: number;
  responseExcerpt: string;
  createdAt: string;
}

const VALIDITY_OPTIONS = [
  { value: 30, label: '30 Hari' },
  { value: 90, label: '90 Hari (Direkomendasikan)' },
  { value: 180, label: '180 Hari' },
  { value: 365, label: '365 Hari (1 Tahun)' },
  { value: 0, label: 'Tanpa Kedaluwarsa (Rotasi Berkala Manual)' },
];

const CATEGORY_OPTIONS = [
  { value: 'website_publik', label: 'Website Publik Organisasi' },
  { value: 'website_organisasi', label: 'Portal Wilayah / Cabang' },
  { value: 'dashboard_eksternal', label: 'Dashboard Mitra / Eksekutif' },
  { value: 'aplikasi_mitra', label: 'Aplikasi Mitra Terverifikasi' },
  { value: 'sistem_internal', label: 'Integrasi Internal Terhubung' },
  { value: 'lainnya', label: 'Lainnya' },
];

const TENANT_SCOPES = [
  'tenant:records:read',
  'tenant:records:write',
  'tenant:files:read',
  'tenant:files:write',
] as const;

const WEBHOOK_EVENT_OPTIONS = [
  { id: 'record.created', label: 'record.created' },
  { id: 'record.updated', label: 'record.updated' },
  { id: 'record.deleted', label: 'record.deleted' },
  { id: 'file.uploaded', label: 'file.uploaded' },
  { id: 'webhook.test', label: 'webhook.test' },
] as const;

export function ApiIntegrationCenterPage({ embedded = false }: { embedded?: boolean }) {
  const { user, notify, navigate } = useAuth();
  const [subTab, setSubTab] = useState<'ringkasan' | 'tenants' | 'buat' | 'uji' | 'dokumentasi' | 'log'>('ringkasan');
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [integrations, setIntegrations] = useState<ApiIntegrationItem[]>([]);
  const [logKind, setLogKind] = useState<'usage' | 'audit'>('usage');
  const [logs, setLogs] = useState<Record<string, unknown>[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  // Multi-Tenant API Hub state
  const [tenants, setTenants] = useState<ApiTenantItem[]>([]);
  const [tenantsLoading, setTenantsLoading] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState<string>('');
  const [tenantRecords, setTenantRecords] = useState<TenantRecordItem[]>([]);
  const [tenantFiles, setTenantFiles] = useState<TenantFileItem[]>([]);
  const [tenantWebhooks, setTenantWebhooks] = useState<TenantWebhookItem[]>([]);
  const [tenantWebhookLogs, setTenantWebhookLogs] = useState<TenantWebhookLogItem[]>([]);
  const [tenantDetailLoading, setTenantDetailLoading] = useState(false);
  const [tenantDetailTab, setTenantDetailTab] = useState<'records' | 'files' | 'webhooks' | 'logs'>('webhooks');
  const [createTenantOpen, setCreateTenantOpen] = useState(false);
  const [createTenantForm, setCreateTenantForm] = useState({
    name: '',
    slug: '',
    organizationName: '',
    description: '',
    allowedDomains: '',
    quotaDailyRequests: 5000,
    quotaStorageMb: 100,
    createDefaultKey: true,
    environment: 'production' as 'production' | 'development',
    validityDays: 90,
    scopes: ['tenant:records:read', 'tenant:records:write', 'tenant:files:read', 'tenant:files:write'] as string[],
  });
  const [creatingTenant, setCreatingTenant] = useState(false);
  const [issueTenantKeyTarget, setIssueTenantKeyTarget] = useState<ApiTenantItem | null>(null);
  const [issueTenantKeyForm, setIssueTenantKeyForm] = useState({
    name: '',
    environment: 'production' as 'production' | 'development',
    validityDays: 90,
    rateLimitPerMin: 120,
    scopes: ['tenant:records:read', 'tenant:records:write', 'tenant:files:read', 'tenant:files:write'] as string[],
  });
  const [webhookForm, setWebhookForm] = useState({
    name: '',
    targetUrl: '',
    events: ['record.created', 'record.updated', 'file.uploaded', 'webhook.test'] as string[],
  });
  const [creatingWebhook, setCreatingWebhook] = useState(false);
  const [testingWebhookId, setTestingWebhookId] = useState<string | null>(null);

  // OpenAPI 3.1 live spec
  const [openApiSpec, setOpenApiSpec] = useState<Record<string, unknown> | null>(null);
  const [openApiLoading, setOpenApiLoading] = useState(false);

  // Live API Connection Tester state (Super Admin only, API key never persisted)
  const [testPreset, setTestPreset] = useState('public_org');
  const [testMethod, setTestMethod] = useState<'GET' | 'POST' | 'PATCH'>('GET');
  const [testEndpoint, setTestEndpoint] = useState('/api/v1/public/organization');
  const [testApiKey, setTestApiKey] = useState('');
  const [testOrigin, setTestOrigin] = useState('');
  const [testBodyText, setTestBodyText] = useState('{\n  "fullName": "Calon Duta Uji Integrasi",\n  "provinceCode": "32",\n  "schoolName": "SMAN 1 Bandung"\n}');
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    status: number;
    latencyMs: number;
    endpoint?: string;
    method?: string;
    headers?: Record<string, string | null>;
    body?: unknown;
    responseBody?: unknown;
  } | null>(null);

  // Create Integration + Initial Key state
  const [createForm, setCreateForm] = useState({
    name: '',
    externalAppName: '',
    description: '',
    category: 'website_publik',
    environment: 'production' as 'production' | 'development',
    allowedDomains: '',
    rateLimitPerMin: 60,
    validityDays: 90,
    scopes: ['public:organization:read', 'public:directory:read', 'public:regions:read'] as string[],
  });
  const [creating, setCreating] = useState(false);

  // One-Time Secret Reveal Modal
  const [secretModal, setSecretModal] = useState<{ title: string; secretOnce: string; keyPrefix?: string; warning?: string } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Add Extra Key Modal
  const [addKeyTarget, setAddKeyTarget] = useState<ApiIntegrationItem | null>(null);
  const [addKeyForm, setAddKeyForm] = useState({
    scopes: ['public:organization:read', 'public:directory:read'] as string[],
    validityDays: 90,
    rateLimitPerMin: 60,
  });

  // Edit Key Scope & Rate Limit Modal
  const [editKeyTarget, setEditKeyTarget] = useState<{ integrationName: string; key: ApiKeyItem } | null>(null);
  const [editKeyForm, setEditKeyForm] = useState({ scopes: [] as string[], rateLimitPerMin: 60 });

  // Revoke Key Modal
  const [revokeTarget, setRevokeTarget] = useState<{ integrationName: string; key: ApiKeyItem } | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  if (user?.role !== 'super_admin') {
    return (
      <ErrorView
        code={403}
        title="Akses Eksklusif Super Admin (403)"
        message="API Integration Center, pengelolaan API Key, dan log gateway hanya tersedia secara eksklusif bagi Super Admin."
        hideRecoveryHint
        onBack={() => navigate('/beranda')}
      />
    );
  }

  const loadAll = async () => {
    setLoading(true);
    try {
      const [ov, list] = await Promise.all([
        apiGet<OverviewResponse>('/api/system/integrations/overview'),
        apiGet<{ integrations: ApiIntegrationItem[] }>('/api/system/integrations'),
      ]);
      setOverview(ov);
      setIntegrations(list.integrations || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat API Integration Center.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const loadLogs = async (kind: 'usage' | 'audit') => {
    setLogsLoading(true);
    try {
      const res = await apiGet<{ usageLogs?: Record<string, unknown>[]; auditLogs?: Record<string, unknown>[] }>(
        `/api/system/integrations/logs?kind=${kind}&limit=60`
      );
      setLogs(kind === 'audit' ? res.auditLogs || [] : res.usageLogs || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat log API.', 'error');
    } finally {
      setLogsLoading(false);
    }
  };

  const loadTenants = async () => {
    setTenantsLoading(true);
    try {
      const res = await apiGet<{ tenants: ApiTenantItem[] }>('/api/system/tenants');
      const items = res.tenants || [];
      setTenants(items);
      if (items.length > 0 && (!selectedTenantId || !items.some((t) => t.id === selectedTenantId))) {
        setSelectedTenantId(items[0].id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat daftar tenant API.', 'error');
    } finally {
      setTenantsLoading(false);
    }
  };

  const loadTenantDetail = async (tenantId: string) => {
    if (!tenantId) return;
    setTenantDetailLoading(true);
    try {
      const [recRes, fileRes, whRes, whLogRes] = await Promise.all([
        apiGet<{ records: TenantRecordItem[] }>(`/api/system/tenants/${encodeURIComponent(tenantId)}/records`),
        apiGet<{ files: TenantFileItem[] }>(`/api/system/tenants/${encodeURIComponent(tenantId)}/files`),
        apiGet<{ webhooks: TenantWebhookItem[] }>(`/api/system/tenants/${encodeURIComponent(tenantId)}/webhooks`),
        apiGet<{ logs: TenantWebhookLogItem[] }>(`/api/system/tenants/${encodeURIComponent(tenantId)}/webhook-logs`),
      ]);
      setTenantRecords(recRes.records || []);
      setTenantFiles(fileRes.files || []);
      setTenantWebhooks(whRes.webhooks || []);
      setTenantWebhookLogs(whLogRes.logs || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat ruang data tenant.', 'error');
    } finally {
      setTenantDetailLoading(false);
    }
  };

  const loadOpenApiDocs = async () => {
    if (openApiSpec) return;
    setOpenApiLoading(true);
    try {
      const spec = await apiGet<Record<string, unknown>>('/api/v1/docs');
      setOpenApiSpec(spec);
    } catch {
      // fallback safely to static catalog
    } finally {
      setOpenApiLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
    void loadTenants();
  }, []);

  useEffect(() => {
    if (subTab === 'log') {
      void loadLogs(logKind);
    } else if (subTab === 'tenants') {
      void loadTenants();
    } else if (subTab === 'dokumentasi') {
      void loadOpenApiDocs();
    }
  }, [subTab, logKind]);

  useEffect(() => {
    if (subTab === 'tenants' && selectedTenantId) {
      void loadTenantDetail(selectedTenantId);
    }
  }, [subTab, selectedTenantId]);

  const toggleCreateScope = (scope: string) => {
    setCreateForm((prev) => ({
      ...prev,
      scopes: prev.scopes.includes(scope)
        ? prev.scopes.filter((s) => s !== scope)
        : [...prev.scopes, scope],
    }));
  };

  const handleCreateIntegration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createForm.scopes.length === 0) {
      notify('Pilih minimal satu scope izin API (prinsip least privilege).', 'error');
      return;
    }
    setCreating(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        integrationId: string;
        key: { keyPrefix: string } | null;
        secretOnce: string | null;
        warning?: string;
      }>('/api/system/integrations', {
        ...createForm,
        createInitialKey: true,
      });
      notify(`Integrasi API "${createForm.name}" berhasil dibuat.`, 'success');
      if (res.secretOnce) {
        setCopiedSecret(false);
        setSecretModal({
          title: `API Key Baru — ${createForm.name}`,
          secretOnce: res.secretOnce,
          keyPrefix: res.key?.keyPrefix,
          warning: res.warning,
        });
      }
      setCreateForm((prev) => ({ ...prev, name: '', externalAppName: '', description: '', allowedDomains: '' }));
      setSubTab('ringkasan');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat integrasi API baru.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleIntegrationStatus = async (integ: ApiIntegrationItem) => {
    const nextStatus = integ.status === 'aktif' ? 'nonaktif' : 'aktif';
    try {
      await apiPatch(`/api/system/integrations/${encodeURIComponent(integ.id)}`, { status: nextStatus });
      notify(`Integrasi ${integ.name} diubah ke status ${nextStatus}.`, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui status integrasi.', 'error');
    }
  };

  const handleAddKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addKeyTarget) return;
    try {
      const res = await apiPost<{ key: { keyPrefix: string }; secretOnce: string }>(
        `/api/system/integrations/${encodeURIComponent(addKeyTarget.id)}/keys`,
        addKeyForm
      );
      setCopiedSecret(false);
      setSecretModal({
        title: `API Key Tambahan — ${addKeyTarget.name}`,
        secretOnce: res.secretOnce,
        keyPrefix: res.key.keyPrefix,
        warning: 'Salin API key ini sekarang. Secret hanya ditampilkan SATU KALI dan tidak dapat dilihat ulang.',
      });
      setAddKeyTarget(null);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat API key baru.', 'error');
    }
  };

  const handleEditKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editKeyTarget) return;
    try {
      await apiPatch(`/api/system/integrations/keys/${encodeURIComponent(editKeyTarget.key.id)}`, editKeyForm);
      notify(`Scope dan rate-limit key ${editKeyTarget.key.keyPrefix} berhasil diperbarui.`, 'success');
      setEditKeyTarget(null);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui key.', 'error');
    }
  };

  const handleRotateKey = async (integName: string, key: ApiKeyItem) => {
    try {
      const res = await apiPost<{ key: { keyPrefix: string }; secretOnce: string }>(
        `/api/system/integrations/keys/${encodeURIComponent(key.id)}/rotate`,
        {}
      );
      setCopiedSecret(false);
      setSecretModal({
        title: `Rotasi API Key — ${integName}`,
        secretOnce: res.secretOnce,
        keyPrefix: res.key.keyPrefix,
        warning: `Key lama (${key.keyPrefix}) langsung dicabut dan tidak berlaku lagi. Gunakan key baru ini pada server aplikasi eksternal Anda.`,
      });
      notify(`Key ${key.keyPrefix} berhasil dirotasi ke ${res.key.keyPrefix}.`, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal merotasi API key.', 'error');
    }
  };

  const handleRevokeKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revokeTarget) return;
    try {
      await apiPost(`/api/system/integrations/keys/${encodeURIComponent(revokeTarget.key.id)}/revoke`, {
        reason: revokeReason.trim() || 'Dicabut oleh Super Admin',
      });
      notify(`API key ${revokeTarget.key.keyPrefix} dicabut secara permanen.`, 'info');
      setRevokeTarget(null);
      setRevokeReason('');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencabut API key.', 'error');
    }
  };

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSecret(true);
      notify('API Key disalin ke clipboard.', 'success');
    } catch {
      notify('Gagal menyalin otomatis. Pilih dan salin teks key secara manual.', 'warning');
    }
  };

  const applyTestPreset = (presetKey: string) => {
    setTestPreset(presetKey);
    if (presetKey === 'public_org') {
      setTestMethod('GET');
      setTestEndpoint('/api/v1/public/organization');
    } else if (presetKey === 'public_dir') {
      setTestMethod('GET');
      setTestEndpoint('/api/v1/public/directory?page=1&limit=10');
    } else if (presetKey === 'integ_members_get') {
      setTestMethod('GET');
      setTestEndpoint('/api/v1/integrations/members?page=1&limit=10');
    } else if (presetKey === 'integ_apps_post') {
      setTestMethod('POST');
      setTestEndpoint('/api/v1/integrations/applications');
      setTestBodyText(
        JSON.stringify(
          {
            fullName: 'Alya Putri Uji Integrasi',
            email: `uji.api.${Date.now()}@example.id`,
            phone: '081234567890',
            provinceCode: '32',
            schoolName: 'SMAN 3 Bandung',
            guardianName: 'Orang Tua Uji',
          },
          null,
          2
        )
      );
    } else if (presetKey === 'tenant_records_get') {
      setTestMethod('GET');
      setTestEndpoint('/api/v1/tenant/records?page=1&limit=20');
    } else if (presetKey === 'tenant_records_post') {
      setTestMethod('POST');
      setTestEndpoint('/api/v1/tenant/records');
      setTestBodyText(
        JSON.stringify(
          {
            collection: 'kegiatan_mitra',
            title: 'Sinkronisasi Data Wilayah Jawa Barat',
            externalRef: `REF-${Date.now().toString().slice(-6)}`,
            payload: { peserta: 48, catatan: 'Uji gateway multi-tenant v5.0.0' },
          },
          null,
          2
        )
      );
    } else if (presetKey === 'tenant_files_get') {
      setTestMethod('GET');
      setTestEndpoint('/api/v1/tenant/files');
    }
  };

  const handleRunConnectionTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testApiKey.trim()) {
      notify('Masukkan API key rahasia untuk menjalankan uji koneksi nyata.', 'error');
      return;
    }
    let parsedBody: unknown = undefined;
    if (testMethod !== 'GET' && testBodyText.trim()) {
      try {
        parsedBody = JSON.parse(testBodyText);
      } catch {
        notify('Payload JSON tidak valid. Periksa sintaks JSON terlebih dahulu.', 'error');
        return;
      }
    }
    setTestingConn(true);
    try {
      const res = await apiPost<NonNullable<typeof testResult>>('/api/system/integrations/test-connection', {
        endpoint: testEndpoint.trim(),
        method: testMethod,
        apiKey: testApiKey.trim(),
        origin: testOrigin.trim() || undefined,
        body: parsedBody,
      });
      setTestResult(res);
      notify(`Uji koneksi selesai: HTTP ${res.status} (${res.latencyMs} ms).`, res.ok ? 'success' : 'warning');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan uji koneksi API.', 'error');
    } finally {
      setTestingConn(false);
    }
  };

  const handleCreateTenantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createTenantForm.createDefaultKey && createTenantForm.scopes.length === 0) {
      notify('Pilih minimal satu scope akses untuk key awal tenant.', 'error');
      return;
    }
    setCreatingTenant(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        tenant: ApiTenantItem;
        secretOnce: string | null;
        initialKey?: { keyPrefix?: string } | null;
      }>('/api/system/tenants', createTenantForm);
      notify(`Tenant API "${res.tenant.name}" (${res.tenant.slug}) berhasil dibuat.`, 'success');
      setCreateTenantOpen(false);
      setCreateTenantForm({
        name: '',
        slug: '',
        organizationName: '',
        description: '',
        allowedDomains: '',
        quotaDailyRequests: 5000,
        quotaStorageMb: 100,
        createDefaultKey: true,
        environment: 'production',
        validityDays: 90,
        scopes: ['tenant:records:read', 'tenant:records:write', 'tenant:files:read', 'tenant:files:write'],
      });
      if (res.secretOnce) {
        setCopiedSecret(false);
        setSecretModal({
          title: `API Key Tenant Baru — ${res.tenant.name}`,
          secretOnce: res.secretOnce,
          keyPrefix: res.initialKey?.keyPrefix,
          warning: 'Key ini terikat secara terisolasi ke ruang data & berkas tenant tersebut. Salin sekarang sebelum jendela ditutup.',
        });
      }
      setSelectedTenantId(res.tenant.id);
      await Promise.all([loadTenants(), loadAll()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat tenant API.', 'error');
    } finally {
      setCreatingTenant(false);
    }
  };

  const handleToggleTenantStatus = async (t: ApiTenantItem) => {
    const nextStatus = t.status === 'aktif' ? 'nonaktif' : 'aktif';
    try {
      await apiPatch(`/api/system/tenants/${encodeURIComponent(t.id)}`, { status: nextStatus });
      notify(`Status tenant ${t.name} diubah ke ${nextStatus}.`, 'success');
      await loadTenants();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui status tenant.', 'error');
    }
  };

  const handleIssueTenantKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueTenantKeyTarget) return;
    if (issueTenantKeyForm.scopes.length === 0) {
      notify('Pilih minimal satu scope izin tenant.', 'error');
      return;
    }
    try {
      const res = await apiPost<{ key: { keyPrefix: string }; secretOnce: string }>(
        `/api/system/tenants/${encodeURIComponent(issueTenantKeyTarget.id)}/integrations`,
        issueTenantKeyForm
      );
      setCopiedSecret(false);
      setSecretModal({
        title: `API Key Tenant — ${issueTenantKeyTarget.name}`,
        secretOnce: res.secretOnce,
        keyPrefix: res.key.keyPrefix,
        warning: 'Salin kunci terisolasi tenant ini sekarang. Plaintext hanya muncul satu kali.',
      });
      setIssueTenantKeyTarget(null);
      await Promise.all([loadTenants(), loadAll()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menerbitkan API key tenant.', 'error');
    }
  };

  const handleCreateWebhookSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTenantId) return;
    if (webhookForm.events.length === 0) {
      notify('Pilih minimal satu event pemicu webhook.', 'error');
      return;
    }
    setCreatingWebhook(true);
    try {
      const res = await apiPost<{ webhook: TenantWebhookItem; signingSecretOnce: string }>(
        `/api/system/tenants/${encodeURIComponent(selectedTenantId)}/webhooks`,
        webhookForm
      );
      setCopiedSecret(false);
      setSecretModal({
        title: `Signing Secret HMAC-SHA256 — ${res.webhook.name}`,
        secretOnce: res.signingSecretOnce,
        warning: 'Gunakan secret ini di server penerima untuk memverifikasi header X-DPBI-Signature-256 (t=...,v1=...).',
      });
      setWebhookForm({
        name: '',
        targetUrl: '',
        events: ['record.created', 'record.updated', 'file.uploaded', 'webhook.test'],
      });
      await Promise.all([loadTenantDetail(selectedTenantId), loadTenants()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mendaftarkan webhook tenant.', 'error');
    } finally {
      setCreatingWebhook(false);
    }
  };

  const handleTestWebhook = async (webhookId: string) => {
    if (!selectedTenantId) return;
    setTestingWebhookId(webhookId);
    try {
      const res = await apiPost<{ ok: boolean; statusCode: number | null; latencyMs: number; deliveryId: string; responseExcerpt: string }>(
        `/api/system/tenants/${encodeURIComponent(selectedTenantId)}/webhooks/${encodeURIComponent(webhookId)}/test`,
        {}
      );
      notify(
        res.ok
          ? `Webhook terkirim (HTTP ${res.statusCode}, ${res.latencyMs} ms).`
          : `Pengiriman webhook gagal (${res.statusCode ? `HTTP ${res.statusCode}` : 'Network Error'}): ${res.responseExcerpt || 'Periksa endpoint penerima'}`,
        res.ok ? 'success' : 'warning'
      );
      await loadTenantDetail(selectedTenantId);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menguji webhook.', 'error');
    } finally {
      setTestingWebhookId(null);
    }
  };

  const handleDeleteWebhook = async (webhookId: string) => {
    if (!selectedTenantId) return;
    try {
      await apiDelete(`/api/system/tenants/${encodeURIComponent(selectedTenantId)}/webhooks/${encodeURIComponent(webhookId)}`);
      notify('Webhook berhasil dihapus.', 'success');
      await Promise.all([loadTenantDetail(selectedTenantId), loadTenants()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus webhook.', 'error');
    }
  };

  const scopesCatalog = overview?.scopesCatalog || [];
  const publicScopesCatalog = scopesCatalog.filter((s) => s.group !== 'integration' && s.group !== 'tenant' && !s.scope.startsWith('integrations:') && !s.scope.startsWith('tenant:'));
  const integrationScopesCatalog = scopesCatalog.filter((s) => s.group === 'integration' || s.scope.startsWith('integrations:'));
  const tenantScopesCatalog = scopesCatalog.filter((s) => s.group === 'tenant' || s.scope.startsWith('tenant:'));
  const kpis = overview?.kpis;
  const activeTenant = tenants.find((t) => t.id === selectedTenantId) || null;

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <KeyRound className="w-6 h-6 text-[#0284C7]" /> API Integration Center &amp; Multi-Tenant Hub
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Pusat pengelolaan integrasi eksternal, API key terenkripsi hash SHA-256, ruang data &amp; berkas multi-tenant terisolasi, webhook HMAC-SHA256, dan log gateway.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSubTab('tenants');
                setCreateTenantOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#0284C7]/30 bg-sky-50/70 dark:bg-sky-950/30 text-[#0284C7] text-xs font-semibold"
            >
              <Building2 className="w-4 h-4" /> + Tenant Baru
            </button>
            <button
              type="button"
              onClick={() => setSubTab('buat')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" /> Buat Integrasi &amp; Key Baru
            </button>
          </div>
        </div>
      )}

      {/* Security Notice */}
      <div className="rounded-2xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 p-4 flex items-start gap-3 text-xs text-slate-700 dark:text-slate-300">
        <ShieldCheck className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
        <div>
          <p className="font-bold text-slate-900 dark:text-white">Keamanan Gateway, Isolasi Multi-Tenant &amp; Prinsip Least Privilege</p>
          <p className="mt-0.5 leading-relaxed">
            Seluruh API key hanya ditampilkan <strong>satu kali saat pembuatan/rotasi</strong> dan disimpan di database sebagai hash kriptografi SHA-256. Setiap tenant eksternal pada <span className="font-mono">/api/v1/tenant/*</span> terisolasi penuh pada tingkat query database, memiliki kuota permintaan harian dan penyimpanan privat mandiri, serta webhook bertanda tangan <span className="font-mono">X-DPBI-Signature-256</span>.
          </p>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex items-center overflow-x-auto border-b border-slate-200 dark:border-slate-800 gap-6">
        {[
          { key: 'ringkasan' as const, label: 'Ringkasan & Key Aktif', icon: Activity },
          { key: 'tenants' as const, label: `Multi-Tenant & Webhook (${tenants.length})`, icon: Building2 },
          { key: 'buat' as const, label: 'Buat Integrasi & Key Baru', icon: Plus },
          { key: 'uji' as const, label: 'Uji Koneksi API', icon: Play },
          { key: 'dokumentasi' as const, label: 'OpenAPI 3.1 & Dokumentasi v1', icon: BookOpen },
          { key: 'log' as const, label: 'Log Penggunaan & Audit', icon: Terminal },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSubTab(t.key)}
              className={`inline-flex items-center gap-1.5 pb-3 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors ${
                subTab === t.key
                  ? 'border-[#0284C7] text-[#0284C7]'
                  : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : (
        <>
          {/* TAB 1: OVERVIEW & ACTIVE INTEGRATIONS */}
          {subTab === 'ringkasan' && (
            <div className="space-y-5">
              {kpis && (
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
                  <GlassCard className="p-4">
                    <p className="text-[11px] font-semibold text-slate-500">Integrasi Aktif</p>
                    <p className="font-display text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                      {kpis.activeIntegrations} <span className="text-xs font-normal text-slate-400">/ {kpis.totalIntegrations}</span>
                    </p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-[11px] font-semibold text-slate-500">API Key Aktif</p>
                    <p className="font-display text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">{kpis.activeKeys}</p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-[11px] font-semibold text-slate-500">Permintaan Hari Ini</p>
                    <p className="font-display text-2xl font-bold text-[#0284C7] tabular-nums mt-1">{kpis.requestsToday}</p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-[11px] font-semibold text-slate-500">Ditolak (401/403/429)</p>
                    <p className="font-display text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-1">{kpis.deniedToday}</p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-[11px] font-semibold text-slate-500">Key Mendekati Limit</p>
                    <p className="font-display text-2xl font-bold text-rose-600 dark:text-rose-400 tabular-nums mt-1">{kpis.nearLimitCount}</p>
                  </GlassCard>
                </div>
              )}

              {integrations.length === 0 ? (
                <EmptyState
                  title="Belum ada integrasi API eksternal terdaftar"
                  description="Buat integrasi dan API key ber-scope terbatas untuk menghubungkan website atau sistem organisasi resmi DPBI."
                  actionLabel="+ Buat Integrasi Pertama"
                  onAction={() => setSubTab('buat')}
                />
              ) : (
                <div className="space-y-4">
                  {integrations.map((integ) => (
                    <GlassCard key={integ.id} className="p-5 space-y-4 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-base font-bold text-slate-900 dark:text-white">{integ.name}</h2>
                            <StatusIndicator
                              status={integ.status === 'aktif' ? 'aktif' : 'nonaktif'}
                              customLabel={integ.status === 'aktif' ? 'Aktif' : 'Nonaktif'}
                            />
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] font-semibold uppercase">
                              {integ.environment}
                            </span>
                            <span className="text-[11px] text-slate-500">{integ.externalAppName}</span>
                          </div>
                          {integ.description && <p className="text-slate-600 dark:text-slate-300">{integ.description}</p>}
                          <p className="text-[11px] text-slate-500">
                            Limit Default: <span className="font-mono tabular-nums">{integ.rateLimitPerMin}/menit</span>
                            {integ.allowedDomains ? ` · Domain diizinkan: ${integ.allowedDomains}` : ''}
                            {' '}· Dibuat oleh {integ.createdByName}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setAddKeyTarget(integ);
                              setAddKeyForm({
                                scopes: ['public:organization:read', 'public:directory:read'],
                                validityDays: 90,
                                rateLimitPerMin: integ.rateLimitPerMin || 60,
                              });
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                          >
                            <Plus className="w-3.5 h-3.5" /> Tambah Key Baru
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleIntegrationStatus(integ)}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                          >
                            {integ.status === 'aktif' ? 'Nonaktifkan Integrasi' : 'Aktifkan Integrasi'}
                          </button>
                        </div>
                      </div>

                      {/* Keys Table */}
                      <div className="space-y-2">
                        <p className="font-bold text-slate-700 dark:text-slate-200">API Keys ({integ.keys.length})</p>
                        {integ.keys.length === 0 ? (
                          <p className="text-slate-500">Belum ada key pada integrasi ini.</p>
                        ) : (
                          <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                            {integ.keys.map((k) => (
                              <div key={k.id} className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                                <div className="space-y-1.5 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono font-bold text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded">
                                      {k.maskedToken}
                                    </span>
                                    <StatusIndicator
                                      status={k.status === 'aktif' ? 'aktif' : k.status === 'kedaluwarsa' ? 'peringatan' : 'nonaktif'}
                                      customLabel={k.status}
                                    />
                                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                                      {k.rateLimitPerMin} req/mnt · Total hit: {k.totalRequests}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap gap-1">
                                    {k.scopes.map((sc) => (
                                      <span
                                        key={sc}
                                        className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-[#0284C7] border border-sky-200/70 dark:border-sky-800"
                                      >
                                        {sc}
                                      </span>
                                    ))}
                                  </div>
                                  <p className="text-[11px] text-slate-500 tabular-nums">
                                    Dibuat: {formatTanggalIndonesia(k.createdAt)} · Masa Berlaku:{' '}
                                    {k.expiresAt ? formatTanggalIndonesia(k.expiresAt) : 'Tanpa kedaluwarsa'}
                                    {k.lastUsedAt ? ` · Terakhir dipakai: ${formatTanggalIndonesia(k.lastUsedAt, true)}` : ''}
                                  </p>
                                  {k.revokeReason && (
                                    <p className="text-[11px] text-rose-600">Alasan pencabutan: {k.revokeReason}</p>
                                  )}
                                </div>

                                {k.status === 'aktif' && (
                                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditKeyTarget({ integrationName: integ.name, key: k });
                                        setEditKeyForm({ scopes: k.scopes, rateLimitPerMin: k.rateLimitPerMin });
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                                    >
                                      <Edit3 className="w-3 h-3" /> Edit Scope
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRotateKey(integ.name, k)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-semibold"
                                    >
                                      <RefreshCw className="w-3 h-3" /> Rotasi Key
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRevokeTarget({ integrationName: integ.name, key: k });
                                        setRevokeReason('');
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 font-semibold"
                                    >
                                      <Trash2 className="w-3 h-3" /> Cabut
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </GlassCard>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB MULTI-TENANT & WEBHOOK HUB */}
          {subTab === 'tenants' && (
            <div className="space-y-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#0284C7]" /> Konsol Ruang Kerja Multi-Tenant &amp; Webhook HMAC
                  </h2>
                  <p className="text-slate-500 mt-0.5">
                    Setiap tenant memiliki batas kuota permintaan harian, kuota penyimpanan berkas privat (MB), kredensial API terisolasi, dan langganan webhook bertanda tangan kriptografis.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadTenants()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateTenantOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" /> Tambah Tenant API
                  </button>
                </div>
              </div>

              {tenantsLoading ? (
                <LoadingSkeleton rows={4} />
              ) : tenants.length === 0 ? (
                <EmptyState
                  title="Belum ada tenant API eksternal"
                  description="Buat ruang tenant terisolasi bagi aplikasi mitra/cabang untuk menyimpan rekaman JSON, berkas privat, serta menerima event webhook otomatis."
                  actionLabel="+ Buat Tenant Pertama"
                  onAction={() => setCreateTenantOpen(true)}
                />
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                  {/* Tenant List */}
                  <div className="xl:col-span-5 space-y-3">
                    {tenants.map((t) => {
                      const reqPct = Math.min(100, Math.round((t.requestsToday / Math.max(1, t.quotaDailyRequests)) * 100));
                      const storageMb = t.storageUsedBytes / (1024 * 1024);
                      const storPct = Math.min(100, Math.round((storageMb / Math.max(1, t.quotaStorageMb)) * 100));
                      const isSelected = selectedTenantId === t.id;
                      return (
                        <GlassCard
                          key={t.id}
                          className={`p-4 space-y-3 transition-colors ${
                            isSelected ? 'border-[#0284C7] ring-1 ring-[#0284C7]/30' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setSelectedTenantId(t.id)}
                                  className="text-sm font-bold text-slate-900 dark:text-white hover:text-[#0284C7] text-left"
                                >
                                  {t.name}
                                </button>
                                <StatusIndicator
                                  status={t.status === 'aktif' ? 'aktif' : 'nonaktif'}
                                  customLabel={t.status}
                                />
                              </div>
                              <p className="font-mono text-[11px] text-[#0284C7] mt-0.5">slug: {t.slug} · {t.organizationName}</p>
                              {t.description && <p className="text-slate-500 mt-1 line-clamp-2">{t.description}</p>}
                            </div>
                          </div>

                          <div className="space-y-2 pt-1">
                            <div>
                              <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums mb-1">
                                <span>Kuota Permintaan Harian</span>
                                <span className="font-mono font-semibold">{t.requestsToday.toLocaleString('id-ID')} / {t.quotaDailyRequests.toLocaleString('id-ID')} ({reqPct}%)</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                <div className={`h-full rounded-full ${reqPct >= 90 ? 'bg-rose-500' : 'bg-[#0284C7]'}`} style={{ width: `${reqPct}%` }} />
                              </div>
                            </div>
                            <div>
                              <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums mb-1">
                                <span>Penyimpanan Privat ({t.filesCount} berkas)</span>
                                <span className="font-mono font-semibold">{storageMb.toFixed(2)} / {t.quotaStorageMb} MB ({storPct}%)</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                <div className={`h-full rounded-full ${storPct >= 90 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${storPct}%` }} />
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-[11px]">
                            <span className="text-slate-500 tabular-nums">
                              {t.recordsCount} rekaman · {t.webhooksCount} webhook · {t.integrationsCount} kunci
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedTenantId(t.id)}
                                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                              >
                                Inspeksi Ruang
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setIssueTenantKeyTarget(t);
                                  setIssueTenantKeyForm({
                                    name: `Key ${t.name}`,
                                    environment: 'production',
                                    validityDays: 90,
                                    rateLimitPerMin: 120,
                                    scopes: ['tenant:records:read', 'tenant:records:write', 'tenant:files:read', 'tenant:files:write'],
                                  });
                                }}
                                className="px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold"
                              >
                                + Terbitkan Key
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleTenantStatus(t)}
                                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                              >
                                {t.status === 'aktif' ? 'Nonaktifkan' : 'Aktifkan'}
                              </button>
                            </div>
                          </div>
                        </GlassCard>
                      );
                    })}
                  </div>

                  {/* Active Tenant Inspector */}
                  <div className="xl:col-span-7">
                    {!activeTenant ? (
                      <GlassCard className="p-6">
                        <EmptyState title="Pilih tenant" description="Pilih salah satu tenant di sebelah kiri untuk mengelola webhook, rekaman JSON, dan berkas privat." />
                      </GlassCard>
                    ) : (
                      <GlassCard className="p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                          <div>
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white">{activeTenant.name}</h3>
                            <p className="text-[11px] font-mono text-slate-500">
                              ID: {activeTenant.id} · Domain CORS: {activeTenant.allowedDomains || 'Semua server-side (tanpa Origin)'}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              { id: 'webhooks' as const, label: `Webhook (${tenantWebhooks.length})`, icon: Webhook },
                              { id: 'records' as const, label: `Rekaman (${tenantRecords.length})`, icon: Database },
                              { id: 'files' as const, label: `Berkas (${tenantFiles.length})`, icon: FolderLock },
                              { id: 'logs' as const, label: `Log Delivery (${tenantWebhookLogs.length})`, icon: Terminal },
                            ].map((st) => {
                              const StIcon = st.icon;
                              return (
                                <button
                                  key={st.id}
                                  type="button"
                                  onClick={() => setTenantDetailTab(st.id)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold ${
                                    tenantDetailTab === st.id
                                      ? 'bg-[#0284C7] text-white'
                                      : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  <StIcon className="w-3 h-3" /> {st.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {tenantDetailLoading ? (
                          <LoadingSkeleton rows={4} />
                        ) : (
                          <>
                            {tenantDetailTab === 'webhooks' && (
                              <div className="space-y-4">
                                <form onSubmit={handleCreateWebhookSubmit} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-3">
                                  <p className="font-bold text-slate-900 dark:text-white">Daftarkan Endpoint Webhook Baru</p>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <input
                                      required
                                      value={webhookForm.name}
                                      onChange={(e) => setWebhookForm((p) => ({ ...p, name: e.target.value }))}
                                      placeholder="Nama webhook (mis. Sync Portal Mitra)"
                                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                                    />
                                    <input
                                      required
                                      type="url"
                                      value={webhookForm.targetUrl}
                                      onChange={(e) => setWebhookForm((p) => ({ ...p, targetUrl: e.target.value }))}
                                      placeholder="https://mitra.example.id/webhooks/dpbi"
                                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                                    />
                                  </div>
                                  <div className="flex flex-wrap gap-2">
                                    {WEBHOOK_EVENT_OPTIONS.map((ev) => {
                                      const checked = webhookForm.events.includes(ev.id);
                                      return (
                                        <label
                                          key={ev.id}
                                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border cursor-pointer font-mono text-[11px] ${
                                            checked ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 text-[#0284C7]' : 'border-slate-200 dark:border-slate-700'
                                          }`}
                                        >
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() =>
                                              setWebhookForm((p) => ({
                                                ...p,
                                                events: p.events.includes(ev.id)
                                                  ? p.events.filter((x) => x !== ev.id)
                                                  : [...p.events, ev.id],
                                              }))
                                            }
                                          />
                                          {ev.label}
                                        </label>
                                      );
                                    })}
                                  </div>
                                  <div className="flex justify-end">
                                    <button
                                      type="submit"
                                      disabled={creatingWebhook}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#0284C7] text-white font-semibold disabled:opacity-50"
                                    >
                                      <Plus className="w-3.5 h-3.5" /> {creatingWebhook ? 'Menyimpan...' : 'Simpan Webhook & Hasilkan Secret'}
                                    </button>
                                  </div>
                                </form>

                                {tenantWebhooks.length === 0 ? (
                                  <p className="text-slate-500 py-4 text-center">Belum ada webhook terdaftar pada tenant ini.</p>
                                ) : (
                                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                                    {tenantWebhooks.map((wh) => (
                                      <div key={wh.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                                        <div className="min-w-0 space-y-1">
                                          <div className="flex items-center gap-2">
                                            <span className="font-bold text-slate-900 dark:text-white">{wh.name}</span>
                                            <StatusIndicator status={wh.isActive ? 'aktif' : 'nonaktif'} />
                                          </div>
                                          <p className="font-mono text-[11px] text-[#0284C7] break-all">{wh.targetUrl}</p>
                                          <div className="flex flex-wrap gap-1">
                                            {wh.events.map((ev) => (
                                              <span key={ev} className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                                                {ev}
                                              </span>
                                            ))}
                                          </div>
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <button
                                            type="button"
                                            disabled={testingWebhookId === wh.id}
                                            onClick={() => void handleTestWebhook(wh.id)}
                                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-300 dark:border-sky-800 text-[#0284C7] font-semibold disabled:opacity-50"
                                          >
                                            <Send className="w-3 h-3" /> {testingWebhookId === wh.id ? 'Mengirim...' : 'Uji Webhook'}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => void handleDeleteWebhook(wh.id)}
                                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 font-semibold"
                                          >
                                            <Trash2 className="w-3 h-3" /> Hapus
                                          </button>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}

                            {tenantDetailTab === 'records' && (
                              tenantRecords.length === 0 ? (
                                <EmptyState title="Belum ada rekaman JSON" description="Gunakan POST /api/v1/tenant/records dengan scope tenant:records:write untuk menyimpan data ke ruang tenant ini." />
                              ) : (
                                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                                  {tenantRecords.map((rec) => (
                                    <div key={rec.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                          <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/40 text-[#0284C7] font-semibold">
                                            {rec.collection}
                                          </span>
                                          <span className="font-bold text-slate-900 dark:text-white">{rec.title || rec.id}</span>
                                        </div>
                                        <span className="font-mono text-[10px] text-slate-400 tabular-nums">{formatTanggalIndonesia(rec.updatedAt, true)}</span>
                                      </div>
                                      <pre className="rounded-lg bg-slate-950 text-emerald-300 p-2.5 font-mono text-[10px] overflow-x-auto">
                                        {JSON.stringify(rec.payload, null, 2)}
                                      </pre>
                                    </div>
                                  ))}
                                </div>
                              )
                            )}

                            {tenantDetailTab === 'files' && (
                              tenantFiles.length === 0 ? (
                                <EmptyState title="Belum ada berkas privat tenant" description="Unggah berkas melalui POST /api/v1/tenant/files dengan multipart field 'file' dan scope tenant:files:write." />
                              ) : (
                                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                                  {tenantFiles.map((f) => (
                                    <div key={f.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                                      <div className="min-w-0">
                                        <p className="font-semibold text-slate-900 dark:text-white truncate">{f.originalName}</p>
                                        <p className="font-mono text-[10px] text-slate-500">
                                          {f.mimeType} · {(f.sizeBytes / 1024).toFixed(1)} KB · SHA-256: {f.checksumSha256.slice(0, 16)}…
                                        </p>
                                      </div>
                                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">{formatTanggalIndonesia(f.createdAt, true)}</span>
                                    </div>
                                  ))}
                                </div>
                              )
                            )}

                            {tenantDetailTab === 'logs' && (
                              tenantWebhookLogs.length === 0 ? (
                                <EmptyState title="Belum ada log pengiriman webhook" description="Klik 'Uji Webhook' atau picu perubahan rekaman/berkas pada tenant untuk melihat rekam pengiriman HMAC-SHA256." />
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="w-full text-left text-[11px]">
                                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                                      <tr>
                                        <th className="py-2 pr-3">Waktu</th>
                                        <th className="py-2 pr-3">Event</th>
                                        <th className="py-2 pr-3">Status</th>
                                        <th className="py-2 pr-3">Latensi</th>
                                        <th className="py-2">Respons</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                                      {tenantWebhookLogs.map((l) => (
                                        <tr key={l.id}>
                                          <td className="py-2 pr-3 font-mono tabular-nums text-slate-500">{formatTanggalIndonesia(l.createdAt, true)}</td>
                                          <td className="py-2 pr-3 font-mono font-semibold text-[#0284C7]">{l.eventName}</td>
                                          <td className="py-2 pr-3 font-mono font-bold">
                                            <span className={l.success ? 'text-emerald-600' : 'text-rose-600'}>
                                              {l.statusCode ?? 'ERR'}
                                            </span>
                                          </td>
                                          <td className="py-2 pr-3 font-mono tabular-nums">{l.latencyMs} ms</td>
                                          <td className="py-2 text-slate-500 max-w-xs truncate">{l.responseExcerpt || '—'}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )
                            )}
                          </>
                        )}
                      </GlassCard>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: CREATE INTEGRATION & INITIAL KEY */}
          {subTab === 'buat' && (
            <GlassCard className="p-6 max-w-4xl">
              <form onSubmit={handleCreateIntegration} className="space-y-5 text-xs">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Buat Integrasi &amp; API Key Baru</h2>
                  <p className="text-slate-500 mt-0.5">
                    Tentukan aplikasi tujuan, batas permintaan per menit, masa berlaku, dan scope izin spesifik (tanpa wildcard).
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-semibold mb-1">Nama Integrasi *</label>
                    <input
                      required
                      minLength={3}
                      value={createForm.name}
                      onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                      placeholder="Contoh: Portal Utama Dutapelajarberbudaya.web.id"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Nama Aplikasi / Layanan Eksternal *</label>
                    <input
                      required
                      minLength={2}
                      value={createForm.externalAppName}
                      onChange={(e) => setCreateForm({ ...createForm, externalAppName: e.target.value })}
                      placeholder="Contoh: Next.js Public Portal / Microsite"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Kategori Konsumen</label>
                    <select
                      value={createForm.category}
                      onChange={(e) => setCreateForm({ ...createForm, category: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    >
                      {CATEGORY_OPTIONS.map((c) => (
                        <option key={c.value} value={c.value}>{c.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Environment Prefix Key</label>
                    <select
                      value={createForm.environment}
                      onChange={(e) => setCreateForm({ ...createForm, environment: e.target.value as 'production' | 'development' })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    >
                      <option value="production">Production (dpbi_live_...)</option>
                      <option value="development">Development / Staging (dpbi_dev_...)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Batas Permintaan (Rate Limit / Menit)</label>
                    <input
                      type="number"
                      min={5}
                      max={2000}
                      value={createForm.rateLimitPerMin}
                      onChange={(e) => setCreateForm({ ...createForm, rateLimitPerMin: Number(e.target.value) || 60 })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Masa Berlaku API Key</label>
                    <select
                      value={createForm.validityDays}
                      onChange={(e) => setCreateForm({ ...createForm, validityDays: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    >
                      {VALIDITY_OPTIONS.map((v) => (
                        <option key={v.value} value={v.value}>{v.label}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold mb-1">Domain yang Diizinkan (Opsional, pisahkan koma)</label>
                  <input
                    value={createForm.allowedDomains}
                    onChange={(e) => setCreateForm({ ...createForm, allowedDomains: e.target.value })}
                    placeholder="https://dutapelajarberbudaya.web.id, https://partner.example.id"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">Deskripsi Penggunaan</label>
                  <textarea
                    rows={2}
                    value={createForm.description}
                    onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
                    placeholder="Catatan tujuan integrasi dan penanggung jawab teknis..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>

                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-900 dark:text-white">
                      Pilih Scope Hak Akses Granular ({createForm.scopes.length} dipilih) *
                    </label>
                    <span className="text-[11px] text-slate-500">Hanya centang endpoint yang benar-benar dibutuhkan</span>
                  </div>

                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      1. Scope Baca Data Publik (/api/v1/public/*)
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {publicScopesCatalog.map((sc) => {
                        const checked = createForm.scopes.includes(sc.scope);
                        return (
                          <label
                            key={sc.scope}
                            className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition-colors ${
                              checked
                                ? 'border-[#0284C7] bg-sky-50/70 dark:bg-sky-950/30'
                                : 'border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCreateScope(sc.scope)}
                              className="mt-0.5"
                            />
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 dark:text-white">{sc.label}</p>
                              <p className="font-mono text-[10px] text-[#0284C7] truncate">{sc.scope}</p>
                              <p className="text-[11px] text-slate-500 mt-0.5">{sc.description}</p>
                              <p className="font-mono text-[10px] text-slate-400 mt-0.5">{sc.endpoint}</p>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {integrationScopesCatalog.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                        2. Scope Integrasi Dua Arah (/api/v1/integrations/* · Sinkronisasi Anggota &amp; Pendaftaran)
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {integrationScopesCatalog.map((sc) => {
                          const checked = createForm.scopes.includes(sc.scope);
                          return (
                            <label
                              key={sc.scope}
                              className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition-colors ${
                                checked
                                  ? 'border-[#0284C7] bg-sky-50/70 dark:bg-sky-950/30'
                                  : 'border-slate-200 dark:border-slate-800'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleCreateScope(sc.scope)}
                                className="mt-0.5"
                              />
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900 dark:text-white">{sc.label}</p>
                                <p className="font-mono text-[10px] text-[#0284C7] truncate">{sc.scope}</p>
                                <p className="text-[11px] text-slate-500 mt-0.5">{sc.description}</p>
                                <p className="font-mono text-[10px] text-slate-400 mt-0.5">{sc.endpoint}</p>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setSubTab('ringkasan')}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    Kembali
                  </button>
                  <button
                    type="submit"
                    disabled={creating}
                    className="px-5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                  >
                    {creating ? 'Membuat Integrasi & Key...' : 'Buat Integrasi & Hasilkan API Key'}
                  </button>
                </div>
              </form>
            </GlassCard>
          )}

          {/* TAB UJI: LIVE CONNECTION TESTER */}
          {subTab === 'uji' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
              <GlassCard className="lg:col-span-6 p-5 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Play className="w-4 h-4 text-[#0284C7]" /> Uji Koneksi Langsung API Gateway
                  </h2>
                  <p className="text-slate-500 mt-0.5">
                    Mengirim permintaan HTTP nyata ke endpoint <code className="font-mono">/api/v1/*</code> pada server ini dengan Bearer API key untuk menguji otentikasi, scope, CORS <code className="font-mono">allowed_domains</code>, dan payload respons.
                  </p>
                </div>
                <form onSubmit={handleRunConnectionTest} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold mb-1">Preset Endpoint</label>
                      <select
                        value={testPreset}
                        onChange={(e) => applyTestPreset(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      >
                        <option value="public_org">GET /api/v1/public/organization</option>
                        <option value="public_dir">GET /api/v1/public/directory</option>
                        <option value="integ_members_get">GET /api/v1/integrations/members</option>
                        <option value="integ_apps_post">POST /api/v1/integrations/applications</option>
                        <option value="tenant_records_get">GET /api/v1/tenant/records</option>
                        <option value="tenant_records_post">POST /api/v1/tenant/records</option>
                        <option value="tenant_files_get">GET /api/v1/tenant/files</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Metode HTTP</label>
                      <select
                        value={testMethod}
                        onChange={(e) => setTestMethod(e.target.value as 'GET' | 'POST' | 'PATCH')}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                      >
                        <option value="GET">GET</option>
                        <option value="POST">POST</option>
                        <option value="PATCH">PATCH</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">Path Endpoint (`/api/v1/...`) *</label>
                    <input
                      required
                      value={testEndpoint}
                      onChange={(e) => setTestEndpoint(e.target.value)}
                      placeholder="/api/v1/public/organization"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">Bearer API Key (Tidak Disimpan) *</label>
                    <input
                      required
                      type="password"
                      value={testApiKey}
                      onChange={(e) => setTestApiKey(e.target.value)}
                      placeholder="dpbi_live_... atau dpbi_dev_..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">Simulasi Header Origin (Opsional · Uji CORS `allowed_domains`)</label>
                    <input
                      value={testOrigin}
                      onChange={(e) => setTestOrigin(e.target.value)}
                      placeholder="https://dutapelajarberbudaya.web.id"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                    />
                  </div>

                  {testMethod !== 'GET' && (
                    <div>
                      <label className="block font-semibold mb-1">JSON Request Body</label>
                      <textarea
                        rows={6}
                        value={testBodyText}
                        onChange={(e) => setTestBodyText(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 font-mono text-[11px]"
                      />
                    </div>
                  )}

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={testingConn}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {testingConn ? 'Menjalankan Uji Koneksi...' : 'Kirim Permintaan Uji'}
                    </button>
                  </div>
                </form>
              </GlassCard>

              <GlassCard className="lg:col-span-6 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Hasil Respons Gateway</h3>
                  {testResult && (
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded font-mono font-bold ${
                          testResult.status >= 200 && testResult.status < 300
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        HTTP {testResult.status}
                      </span>
                      <span className="font-mono text-slate-500 tabular-nums">{testResult.latencyMs} ms</span>
                    </div>
                  )}
                </div>

                {!testResult ? (
                  <EmptyState
                    title="Belum ada hasil uji"
                    description="Pilih endpoint, tempel API key aktif, lalu klik 'Kirim Permintaan Uji' untuk memverifikasi konektivitas gateway."
                  />
                ) : (
                  <div className="space-y-3">
                    {testResult.headers && Object.keys(testResult.headers).length > 0 && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3 space-y-1 font-mono text-[11px]">
                        <p className="font-sans font-bold text-slate-700 dark:text-slate-200">Header Rate-Limit &amp; CORS:</p>
                        {Object.entries(testResult.headers).map(([hk, hv]) => (
                          <p key={hk} className="text-slate-600 dark:text-slate-300 break-all">
                            <span className="text-[#0284C7]">{hk}:</span> {hv}
                          </p>
                        ))}
                      </div>
                    )}
                    <pre className="rounded-xl bg-slate-950 text-emerald-300 p-4 font-mono text-[11px] overflow-x-auto max-h-[420px] overflow-y-auto">
                      {JSON.stringify(testResult.body ?? testResult.responseBody, null, 2)}
                    </pre>
                  </div>
                )}
              </GlassCard>
            </div>
          )}

          {/* TAB 3: OPENAPI 3.1 + PUBLIC & MULTI-TENANT API V1 DOCS */}
          {subTab === 'dokumentasi' && (
            <div className="space-y-5 text-xs">
              <GlassCard className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <FileCode2 className="w-4 h-4 text-[#0284C7]" /> Spesifikasi OpenAPI 3.1 &amp; Keamanan Gateway /api/v1/*
                    </h2>
                    <p className="text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                      Kirim header <span className="font-mono font-semibold text-[#0284C7]">Authorization: Bearer dpbi_live_...</span> dari backend aplikasi konsumen Anda. Query parameter <code className="font-mono">?api_key=</code> ditolak dengan HTTP 401.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyToClipboard(`curl -H "Authorization: Bearer $SATU_DPBI_API_KEY" https://satu.dutapelajarberbudaya.web.id/api/v1/tenant/records`)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                  >
                    <Copy className="w-3.5 h-3.5 text-[#0284C7]" /> Salin Contoh cURL
                  </button>
                </div>
                <div className="rounded-xl bg-slate-950 text-slate-100 p-4 font-mono text-[11px] overflow-x-auto space-y-1">
                  <p className="text-sky-400">// Contoh Server-Side Proxy &amp; Verifikasi Tanda Tangan Webhook HMAC-SHA256</p>
                  <p>{`const res = await fetch('https://satu.dutapelajarberbudaya.web.id/api/v1/tenant/records', {`}</p>
                  <p>{`  headers: { Authorization: \`Bearer \${process.env.SATU_DPBI_API_KEY}\` }`}</p>
                  <p>{`});`}</p>
                  <p>{`// Header webhook: X-DPBI-Signature-256: t=1735344000,v1=<hmac_sha256_hex("\${t}.\${rawBody}")>`}</p>
                </div>
              </GlassCard>

              <GlassCard className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Katalog Endpoint Resmi Publik, Integrasi &amp; Multi-Tenant v1</h3>
                  <span className="font-mono text-[11px] text-slate-500">Spesifikasi Live: GET /api/v1/docs</span>
                </div>
                {openApiLoading ? (
                  <LoadingSkeleton rows={4} />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-2 pr-4">Endpoint</th>
                          <th className="py-2 pr-4">Scope Diperlukan</th>
                          <th className="py-2">Cakupan Data (Tanpa PII / Terisolasi Tenant)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                        {[
                          { ep: 'GET /api/v1/public/organization, /structure, /leadership', sc: 'public:organization:read', desc: 'Profil organisasi, periode kepengurusan, unit kerja, struktur posisi, dan tokoh nasional publik.' },
                          { ep: 'GET /api/v1/public/regions, /regions/:provinceCode', sc: 'public:regions:read', desc: 'Daftar 38 wilayah provinsi, status pembentukan chapter, serta ringkasan pengurus provinsi.' },
                          { ep: 'GET /api/v1/public/regions/:provinceCode/coordinator', sc: 'public:coordinators:read', desc: 'Nama, jabatan, bidang, periode, dan foto resmi 3:4 Koordinator Wilayah aktif.' },
                          { ep: 'GET /api/v1/public/directory, /directory/:slug, /regions/:code/board', sc: 'public:directory:read', desc: 'Direktori publik pemimpin nasional & seluruh pengurus wilayah yang telah disahkan.' },
                          { ep: 'GET /api/v1/public/partners, /partners/:slug', sc: 'public:partners:read', desc: 'Mitra resmi & komunitas terverifikasi beserta kategori, deskripsi, dan tautan logo.' },
                          { ep: 'GET /api/v1/public/programs', sc: 'public:programs:read', desc: 'Program unggulan nasional publik DPBI (tidak termasuk program yang diarsipkan).' },
                          { ep: 'GET /api/v1/public/news', sc: 'public:news:read', desc: 'Berita, artikel, dan opini terbit.' },
                          { ep: 'GET /api/v1/public/announcements', sc: 'public:announcements:read', desc: 'Pengumuman resmi publik DPBI.' },
                          { ep: 'GET /api/v1/public/documents, /documents/:slug', sc: 'public:documents:read', desc: 'Hanya dokumen & SOP berstatus terbit + klasifikasi publik (is_public_portal=1).' },
                          { ep: 'GET & POST & PATCH /api/v1/integrations/members', sc: 'integrations:members:read / write', desc: 'Sinkronisasi anggota & status angkatan non-PII (isolasi angkatan Duta vs Non-Duta otomatis).' },
                          { ep: 'GET & POST /api/v1/integrations/applications', sc: 'integrations:applications:read / write', desc: 'Antrean pengajuan calon Duta dari formulir eksternal menuju Persetujuan Akun.' },
                          { ep: 'GET /api/v1/tenant/records, GET/PATCH/DELETE /:recordId', sc: 'tenant:records:read / write', desc: 'Operasi CRUD rekaman JSON terisolasi penuh milik tenant & memicu webhook event record.*.' },
                          { ep: 'GET /api/v1/tenant/files, GET/DELETE /:fileId', sc: 'tenant:files:read / write', desc: 'Unggah (multipart field "file") & unduh berkas privat dengan penegakan kuota storage MB tenant.' },
                        ].map((row) => (
                          <tr key={row.ep}>
                            <td className="py-2.5 pr-4 font-mono text-[11px] font-semibold text-slate-900 dark:text-white">{row.ep}</td>
                            <td className="py-2.5 pr-4 font-mono text-[11px] text-[#0284C7]">{row.sc}</td>
                            <td className="py-2.5 text-slate-600 dark:text-slate-300">{row.desc}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {openApiSpec && (
                  <details className="pt-2">
                    <summary className="cursor-pointer font-semibold text-[#0284C7]">
                      Lihat Skema JSON OpenAPI 3.1 Live ({Object.keys((openApiSpec.paths as Record<string, unknown>) || {}).length} path groups)
                    </summary>
                    <pre className="mt-2 rounded-xl bg-slate-950 text-sky-300 p-4 font-mono text-[11px] overflow-x-auto max-h-80 overflow-y-auto">
                      {JSON.stringify(openApiSpec, null, 2)}
                    </pre>
                  </details>
                )}
              </GlassCard>
            </div>
          )}

          {/* TAB 4: USAGE & AUDIT LOGS */}
          {subTab === 'log' && (
            <GlassCard className="p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLogKind('usage')}
                    className={`px-3.5 py-1.5 rounded-lg font-semibold ${
                      logKind === 'usage' ? 'bg-[#0284C7] text-white' : 'border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Log Permintaan API Gateway
                  </button>
                  <button
                    type="button"
                    onClick={() => setLogKind('audit')}
                    className={`px-3.5 py-1.5 rounded-lg font-semibold ${
                      logKind === 'audit' ? 'bg-[#0284C7] text-white' : 'border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Audit Pengelolaan API Key
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => loadLogs(logKind)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
                </button>
              </div>

              {logsLoading ? (
                <LoadingSkeleton rows={4} />
              ) : logs.length === 0 ? (
                <EmptyState title="Belum ada catatan log" description="Aktivitas panggilan API gateway dan perubahan konfigurasi key akan terekam di sini." />
              ) : logKind === 'usage' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[11px]">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Waktu</th>
                        <th className="py-2 pr-3">Key Prefix</th>
                        <th className="py-2 pr-3">Endpoint</th>
                        <th className="py-2 pr-3">Scope</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">Latensi</th>
                        <th className="py-2">IP (Masked)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {logs.map((l) => {
                        const code = Number(l.status_code || 0);
                        return (
                          <tr key={String(l.id)}>
                            <td className="py-2 pr-3 font-mono tabular-nums text-slate-500">{formatTanggalIndonesia(String(l.created_at), true)}</td>
                            <td className="py-2 pr-3 font-mono">{String(l.key_prefix || '—')}</td>
                            <td className="py-2 pr-3 font-mono font-semibold text-slate-900 dark:text-white">{String(l.endpoint)}</td>
                            <td className="py-2 pr-3 font-mono text-[#0284C7]">{String(l.scope_required || '—')}</td>
                            <td className="py-2 pr-3 font-mono font-bold">
                              <span className={code >= 400 ? 'text-rose-600' : 'text-emerald-600'}>{code}</span>
                              {Boolean(l.error_code) && <span className="ml-1 text-rose-500">({String(l.error_code)})</span>}
                            </td>
                            <td className="py-2 pr-3 font-mono tabular-nums">{Number(l.latency_ms || 0)} ms</td>
                            <td className="py-2 font-mono text-slate-500">{String(l.masked_ip || '—')}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {logs.map((l) => (
                    <div key={String(l.id)} className="py-2.5 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{String(l.action)}</p>
                        <p className="text-slate-600 dark:text-slate-300">{String(l.detail)}</p>
                        <p className="text-[11px] text-slate-500">Aktor: {String(l.actor_name)}</p>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                        {formatTanggalIndonesia(String(l.created_at), true)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}
        </>
      )}

      {/* ONE-TIME SECRET REVEAL MODAL */}
      <Modal
        open={Boolean(secretModal)}
        onClose={() => setSecretModal(null)}
        title={secretModal?.title || 'Salin API Key Rahasia'}
        maxWidth="max-w-lg"
      >
        {secretModal && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 flex items-start gap-2 text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                {secretModal.warning ||
                  'Salin API key ini sekarang. Untuk keamanan, plaintext secret hanya ditampilkan SATU KALI dan tidak dapat dipulihkan setelah jendela ini ditutup.'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-950 text-emerald-400 p-3.5 font-mono text-xs break-all select-all">
              {secretModal.secretOnce}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => copyToClipboard(secretModal.secretOnce)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold"
              >
                {copiedSecret ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copiedSecret ? 'Berhasil Disalin' : 'Salin API Key'}
              </button>
              <button
                type="button"
                onClick={() => setSecretModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Saya Sudah Menyimpan Key Ini
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ADD EXTRA KEY MODAL */}
      <Modal
        open={Boolean(addKeyTarget)}
        onClose={() => setAddKeyTarget(null)}
        title={`Tambah API Key Baru — ${addKeyTarget?.name || ''}`}
        maxWidth="max-w-lg"
      >
        {addKeyTarget && (
          <form onSubmit={handleAddKeySubmit} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Rate Limit / Menit</label>
                <input
                  type="number"
                  min={5}
                  max={2000}
                  value={addKeyForm.rateLimitPerMin}
                  onChange={(e) => setAddKeyForm({ ...addKeyForm, rateLimitPerMin: Number(e.target.value) || 60 })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Masa Berlaku</label>
                <select
                  value={addKeyForm.validityDays}
                  onChange={(e) => setAddKeyForm({ ...addKeyForm, validityDays: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  {VALIDITY_OPTIONS.map((v) => (
                    <option key={v.value} value={v.value}>{v.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              <p className="font-bold">Pilih Scope Izin Key Baru:</p>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Publik (/api/v1/public/*)</p>
              {publicScopesCatalog.map((sc) => (
                <label key={sc.scope} className="flex items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={addKeyForm.scopes.includes(sc.scope)}
                    onChange={() =>
                      setAddKeyForm((prev) => ({
                        ...prev,
                        scopes: prev.scopes.includes(sc.scope)
                          ? prev.scopes.filter((s) => s !== sc.scope)
                          : [...prev.scopes, sc.scope],
                      }))
                    }
                    className="mt-0.5"
                  />
                  <div>
                    <p className="font-semibold">{sc.label}</p>
                    <p className="font-mono text-[10px] text-[#0284C7]">{sc.scope}</p>
                  </div>
                </label>
              ))}
              {integrationScopesCatalog.length > 0 && (
                <>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 pt-1">
                    Integrasi Dua Arah (/api/v1/integrations/*)
                  </p>
                  {integrationScopesCatalog.map((sc) => (
                    <label key={sc.scope} className="flex items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={addKeyForm.scopes.includes(sc.scope)}
                        onChange={() =>
                          setAddKeyForm((prev) => ({
                            ...prev,
                            scopes: prev.scopes.includes(sc.scope)
                              ? prev.scopes.filter((s) => s !== sc.scope)
                              : [...prev.scopes, sc.scope],
                          }))
                        }
                        className="mt-0.5"
                      />
                      <div>
                        <p className="font-semibold">{sc.label}</p>
                        <p className="font-mono text-[10px] text-[#0284C7]">{sc.scope}</p>
                      </div>
                    </label>
                  ))}
                </>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddKeyTarget(null)} className="px-4 py-2 rounded-xl border font-semibold">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                Terbitkan API Key
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* EDIT KEY SCOPES & RATE LIMIT MODAL */}
      <Modal
        open={Boolean(editKeyTarget)}
        onClose={() => setEditKeyTarget(null)}
        title={`Edit Scope & Rate Limit — ${editKeyTarget?.key.keyPrefix || ''}`}
        maxWidth="max-w-lg"
      >
        {editKeyTarget && (
          <form onSubmit={handleEditKeySubmit} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">Rate Limit / Menit</label>
              <input
                type="number"
                min={5}
                max={2000}
                value={editKeyForm.rateLimitPerMin}
                onChange={(e) => setEditKeyForm({ ...editKeyForm, rateLimitPerMin: Number(e.target.value) || 60 })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              <p className="font-bold">Scope Izin Aktif:</p>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Publik (/api/v1/public/*)</p>
              {publicScopesCatalog.map((sc) => (
                <label key={sc.scope} className="flex items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editKeyForm.scopes.includes(sc.scope)}
                    onChange={() =>
                      setEditKeyForm((prev) => ({
                        ...prev,
                        scopes: prev.scopes.includes(sc.scope)
                          ? prev.scopes.filter((s) => s !== sc.scope)
                          : [...prev.scopes, sc.scope],
                      }))
                    }
                    className="mt-0.5"
                  />
                  <div>
                    <p className="font-semibold">{sc.label}</p>
                    <p className="font-mono text-[10px] text-[#0284C7]">{sc.scope}</p>
                  </div>
                </label>
              ))}
              {integrationScopesCatalog.length > 0 && (
                <>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 pt-1">
                    Integrasi Dua Arah (/api/v1/integrations/*)
                  </p>
                  {integrationScopesCatalog.map((sc) => (
                    <label key={sc.scope} className="flex items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editKeyForm.scopes.includes(sc.scope)}
                        onChange={() =>
                          setEditKeyForm((prev) => ({
                            ...prev,
                            scopes: prev.scopes.includes(sc.scope)
                              ? prev.scopes.filter((s) => s !== sc.scope)
                              : [...prev.scopes, sc.scope],
                          }))
                        }
                        className="mt-0.5"
                      />
                      <div>
                        <p className="font-semibold">{sc.label}</p>
                        <p className="font-mono text-[10px] text-[#0284C7]">{sc.scope}</p>
                      </div>
                    </label>
                  ))}
                </>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditKeyTarget(null)} className="px-4 py-2 rounded-xl border font-semibold">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                Simpan Perubahan Key
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* REVOKE KEY MODAL */}
      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title={`Cabut Permanen API Key — ${revokeTarget?.key.keyPrefix || ''}`}
        maxWidth="max-w-md"
      >
        {revokeTarget && (
          <form onSubmit={handleRevokeKeySubmit} className="space-y-4 text-xs">
            <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 p-3 flex items-start gap-2 text-rose-800 dark:text-rose-200">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <p>
                Pencabutan key bersifat langsung dan permanen. Semua permintaan eksternal dengan prefix{' '}
                <strong className="font-mono">{revokeTarget.key.keyPrefix}</strong> akan menerima HTTP 401.
              </p>
            </div>
            <div>
              <label className="block font-semibold mb-1">Alasan Pencabutan *</label>
              <input
                required
                minLength={4}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="Contoh: Aplikasi klien dipensiunkan / dugaan kebocoran kredensial"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRevokeTarget(null)} className="px-4 py-2 rounded-xl border font-semibold">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold">
                Ya, Cabut API Key
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* CREATE MULTI-TENANT MODAL */}
      <Modal
        open={createTenantOpen}
        onClose={() => setCreateTenantOpen(false)}
        title="Buat Ruang Kerja Multi-Tenant API Baru"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleCreateTenantSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Nama Tenant *</label>
              <input
                required
                minLength={2}
                value={createTenantForm.name}
                onChange={(e) => setCreateTenantForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="Contoh: Portal Provinsi Jabar"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Slug Unik (Opsional)</label>
              <input
                value={createTenantForm.slug}
                onChange={(e) => setCreateTenantForm((p) => ({ ...p, slug: e.target.value }))}
                placeholder="portal-jabar"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold mb-1">Instansi / Organisasi Tenant</label>
            <input
              value={createTenantForm.organizationName}
              onChange={(e) => setCreateTenantForm((p) => ({ ...p, organizationName: e.target.value }))}
              placeholder="DPBI Pengurus Wilayah Jawa Barat / Mitra Resmi"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Kuota Request / Hari</label>
              <input
                type="number"
                min={10}
                max={1000000}
                value={createTenantForm.quotaDailyRequests}
                onChange={(e) => setCreateTenantForm((p) => ({ ...p, quotaDailyRequests: Number(e.target.value) || 5000 }))}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Kuota Storage Privat (MB)</label>
              <input
                type="number"
                min={1}
                max={50000}
                value={createTenantForm.quotaStorageMb}
                onChange={(e) => setCreateTenantForm((p) => ({ ...p, quotaStorageMb: Number(e.target.value) || 100 }))}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold mb-1">Domain CORS Diizinkan (Opsional, pisahkan koma)</label>
            <input
              value={createTenantForm.allowedDomains}
              onChange={(e) => setCreateTenantForm((p) => ({ ...p, allowedDomains: e.target.value }))}
              placeholder="https://jabar.dutapelajarberbudaya.web.id"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
            />
          </div>
          <label className="flex items-center gap-2 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={createTenantForm.createDefaultKey}
              onChange={(e) => setCreateTenantForm((p) => ({ ...p, createDefaultKey: e.target.checked }))}
            />
            <span>Langsung terbitkan API Key awal untuk tenant ini</span>
          </label>
          {createTenantForm.createDefaultKey && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
              <p className="font-semibold">Scope API Key Awal Tenant:</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {(tenantScopesCatalog.length > 0 ? tenantScopesCatalog.map((s) => s.scope) : [...TENANT_SCOPES]).map((sc) => (
                  <label key={sc} className="flex items-center gap-2 cursor-pointer font-mono text-[11px]">
                    <input
                      type="checkbox"
                      checked={createTenantForm.scopes.includes(sc)}
                      onChange={() =>
                        setCreateTenantForm((p) => ({
                          ...p,
                          scopes: p.scopes.includes(sc) ? p.scopes.filter((x) => x !== sc) : [...p.scopes, sc],
                        }))
                      }
                    />
                    <span>{sc}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateTenantOpen(false)} className="px-4 py-2 rounded-xl border font-semibold">
              Batal
            </button>
            <button
              type="submit"
              disabled={creatingTenant}
              className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
            >
              {creatingTenant ? 'Menyimpan...' : 'Buat Tenant'}
            </button>
          </div>
        </form>
      </Modal>

      {/* ISSUE TENANT API KEY MODAL */}
      <Modal
        open={Boolean(issueTenantKeyTarget)}
        onClose={() => setIssueTenantKeyTarget(null)}
        title={`Terbitkan API Key Tenant — ${issueTenantKeyTarget?.name || ''}`}
        maxWidth="max-w-lg"
      >
        {issueTenantKeyTarget && (
          <form onSubmit={handleIssueTenantKeySubmit} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Environment</label>
                <select
                  value={issueTenantKeyForm.environment}
                  onChange={(e) => setIssueTenantKeyForm((p) => ({ ...p, environment: e.target.value as 'production' | 'development' }))}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="production">Production (dpbi_live_...)</option>
                  <option value="development">Development (dpbi_dev_...)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Masa Berlaku</label>
                <select
                  value={issueTenantKeyForm.validityDays}
                  onChange={(e) => setIssueTenantKeyForm((p) => ({ ...p, validityDays: Number(e.target.value) }))}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  {VALIDITY_OPTIONS.map((v) => (
                    <option key={v.value} value={v.value}>{v.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <p className="font-bold">Scope Tenant:</p>
              {(tenantScopesCatalog.length > 0 ? tenantScopesCatalog.map((s) => s.scope) : [...TENANT_SCOPES]).map((sc) => (
                <label key={sc} className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-2 cursor-pointer font-mono text-[11px]">
                  <input
                    type="checkbox"
                    checked={issueTenantKeyForm.scopes.includes(sc)}
                    onChange={() =>
                      setIssueTenantKeyForm((p) => ({
                        ...p,
                        scopes: p.scopes.includes(sc) ? p.scopes.filter((x) => x !== sc) : [...p.scopes, sc],
                      }))
                    }
                  />
                  <span>{sc}</span>
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setIssueTenantKeyTarget(null)} className="px-4 py-2 rounded-xl border font-semibold">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                Terbitkan Kunci Terisolasi
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
