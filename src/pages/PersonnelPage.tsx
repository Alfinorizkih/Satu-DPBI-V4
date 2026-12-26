import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Link2,
  List,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, apiPostFormData, apiPut, apiUrl } from '../lib/api';
import { parseCsvObjects } from '../lib/csvParser';
import { csvSafeCell } from '../lib/rbac';
import { useAuth } from '../context/AuthContext';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import { A4PrintModal, type PrintDocumentConfig } from '../components/print/A4PrintEngine';
import { PersonnelDocumentCenterPanel } from '../components/personnel/PersonnelDocumentCenterPanel';
import {
  ConfirmDialog,
  EmptyState,
  FileDropzone,
  FormErrorSummary,
  GlassCard,
  LoadingSkeleton,
  PageShellHeader,
  Pagination,
  StatusIndicator,
} from '../components/ui';
import { formatTanggalIndonesia, OFFICIAL_BIDANGS, ROLE_LABELS } from '../lib/rbac';
import type {
  BatchRecord,
  ImportBatchRecord,
  InvitationRecord,
  PersonnelDocumentRecord,
  PersonnelRecord,
  RoleCode,
  RoleDocumentRequirement,
} from '../lib/types';

interface DuplicateMatch {
  id: string;
  fullName: string;
  memberNumber: string;
  provinceName: string;
  reason: string;
}

interface CascadeOption {
  code: string;
  name: string;
}

interface AccountRequest {
  id: string;
  referenceNumber: string;
  fullName: string;
  email: string;
  phone: string;
  provinceCode: string;
  provinceName: string;
  batchId?: string;
  schoolName: string;
  schoolNpsn?: string;
  guardianName?: string;
  docsChecklist?: Record<string, boolean>;
  revisionCount?: number;
  autoApproved?: boolean;
  requestedByName: string;
  status: string;
  decisionNote: string | null;
  decidedBy?: string | null;
  createdAt: string;
}

interface PersonnelHistory {
  proposals: { id: string; reference_number: string; title: string; status: string; event_date: string }[];
  lkl: { id: string; reference_number: string; activity_name: string; status: string; event_date: string; participant_count: number }[];
  evaluations: { id: string; total_score: number; coaching_recommendation: string; evaluator_name: string; created_at: string }[];
  positionHistory?: {
    id: string;
    position_title: string;
    bidang: string;
    sk_number: string | null;
    started_at: string;
    ended_at: string | null;
    change_reason: string;
    actor_name: string;
  }[];
  certificates?: {
    id: string;
    verificationId: string;
    documentNumber: string | null;
    documentKind: string;
    title: string;
    subject: string;
    issuedDate: string;
    status: string;
    revocationReasonPublic: string | null;
    verifyUrl: string;
  }[];
}

interface DataCorrectionRequest {
  id: string;
  personnelId: string;
  personnelName: string;
  requesterUserId: string;
  requesterName: string;
  fieldName: string;
  currentValue: string;
  requestedValue: string;
  reason: string;
  status: string;
  decidedBy: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

type DetailTab = 'identitas' | 'pendidikan' | 'domisili' | 'penugasan' | 'dokumen' | 'riwayat';

const PAGE_SIZE = 10;

function resolveDefaultBatchId(batchList: BatchRecord[]): string {
  if (!Array.isArray(batchList) || batchList.length === 0) return 'batch-3';
  const active = batchList.find((b) => b.status === 'aktif');
  if (active) return active.id;
  const reg = batchList.find((b) => b.status === 'pendaftaran');
  if (reg) return reg.id;
  const sorted = [...batchList].sort((a, b) => (b.batchNumber || 0) - (a.batchNumber || 0));
  return sorted[0]?.id || 'batch-3';
}

function triggerCsvDownload(fileName: string, csvTextContent: string) {
  const blob = new Blob([csvTextContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function computeSha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `len-${text.length}`;
}

export function PersonnelPage({
  initialMode = 'list',
  initialId,
}: {
  initialMode?: 'list' | 'create' | 'detail' | 'edit' | 'history' | 'import';
  initialId?: string;
}) {
  const { user, can, notify, navigate } = useAuth();
  const isNationalAdmin = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user?.role || '');
  const [tab, setTab] = useState<'direktori' | 'pusat_dokumen' | 'permintaan' | 'undangan' | 'koreksi' | 'impor' | 'syarat_dokumen'>(
    initialMode === 'import' ? 'impor' : 'direktori'
  );
  const [personnel, setPersonnel] = useState<PersonnelRecord[]>([]);
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [requests, setRequests] = useState<AccountRequest[]>([]);
  const [corrections, setCorrections] = useState<DataCorrectionRequest[]>([]);
  const [invitations, setInvitations] = useState<(InvitationRecord & { roleLabel?: string; provinceName?: string })[]>([]);
  const [importBatches, setImportBatches] = useState<(ImportBatchRecord & { file_name?: string; total_rows?: number; success_count?: number; skipped_count?: number; imported_by_name?: string; created_at?: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [search, setSearch] = useState('');
  const [provFilter, setProvFilter] = useState('');
  const [batchFilter, setBatchFilter] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('batchId') || '';
  });
  const [roleFilter, setRoleFilter] = useState('');
  const [bidangFilter, setBidangFilter] = useState('');
  const [accountStatusFilter, setAccountStatusFilter] = useState('');
  const [verifFilter, setVerifFilter] = useState('');
  const [sortBy, setSortBy] = useState<'name_asc' | 'name_desc' | 'code_asc' | 'completeness_desc'>('name_asc');
  const [groupBy, setGroupBy] = useState<'none' | 'province' | 'batch' | 'role'>('none');
  const [directoryViewMode, setDirectoryViewMode] = useState<'hierarchy' | 'flat'>('hierarchy');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [includeArchived, setIncludeArchived] = useState(false);
  const [importBatchId, setImportBatchId] = useState('');
  const [page, setPage] = useState(1);

  const [selected, setSelected] = useState<PersonnelRecord | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('identitas');
  const [history, setHistory] = useState<PersonnelHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null);
  const [formStep, setFormStep] = useState<1 | 2 | 3>(1);
  const [formDirty, setFormDirty] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [correctionModal, setCorrectionModal] = useState<{
    personnelId: string;
    personnelName: string;
    fieldName: 'full_name' | 'email' | 'province_code' | 'position_title' | 'school_name';
    currentValue: string;
    requestedValue: string;
    reason: string;
  } | null>(null);

  const [reqOpen, setReqOpen] = useState(false);
  const [verifyNote, setVerifyNote] = useState('');
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [reqDecisionModal, setReqDecisionModal] = useState<{
    id: string;
    fullName: string;
    decision: 'perlu_revisi' | 'ditolak';
    note: string;
  } | null>(null);
  const [resubmitReqModal, setResubmitReqModal] = useState<AccountRequest | null>(null);
  const [resubmitForm, setResubmitForm] = useState({
    fullName: '',
    phone: '',
    schoolName: '',
    schoolNpsn: '',
    guardianName: '',
    docsChecklist: { pasFoto: false, kartuPelajar: false, suratSekolah: false, izinWali: false },
  });
  const [confirmArchive, setConfirmArchive] = useState<{ id: string; fullName: string; reason: string } | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<{ id: string; fullName: string } | null>(null);
  const [confirmDeletePerm, setConfirmDeletePerm] = useState<{ id: string; fullName: string } | null>(null);
  const [printConfig, setPrintConfig] = useState<PrintDocumentConfig | null>(null);

  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [manualLocation, setManualLocation] = useState(false);
  const [cascadeRegencies, setCascadeRegencies] = useState<CascadeOption[]>([]);
  const [cascadeDistricts, setCascadeDistricts] = useState<CascadeOption[]>([]);
  const [cascadeVillages, setCascadeVillages] = useState<CascadeOption[]>([]);
  const [selectedDistrictCode, setSelectedDistrictCode] = useState('');

  const emptyPersonForm = {
    fullName: '',
    nickname: '',
    birthPlace: '',
    birthDate: '',
    gender: 'Perempuan',
    email: '',
    phone: '',
    altPhone: '',
    nik: '',
    provinceCode: user?.provinceCode || '32',
    assignmentProvinceCode: user?.provinceCode || '32',
    regencyCode: '',
    regency: '',
    district: '',
    village: '',
    postalCode: '',
    fullAddress: '',
    schoolName: '',
    educationLevel: 'SMA/SMK/MA',
    gradeClass: 'XI',
    major: '',
    npsn: '',
    nisn: '',
    guardianName: '',
    guardianRelation: 'Ibu',
    guardianPhone: '',
    culturalInterests: '',
    activityInterests: '',
    orgExperience: '',
    skills: '',
    avatarFileId: '' as string | null,
    avatarFileName: '' as string | null,
    roleCode: 'duta' as RoleCode,
    positionTitle: 'Duta Pelajar Berbudaya',
    bidang: (OFFICIAL_BIDANGS[3]?.id || 'Bidang Pendidikan & Kebudayaan') as string,
    batchId: '',
    memberNumber: '',
    accountAction: 'none' as 'none' | 'invite' | 'create_active',
    initialPassword: '',
    docsChecklist: { pasFoto: false, kartuPelajar: false, suratSekolah: false, izinWali: false, suratKesediaan: false },
  };

  const [personForm, setPersonForm] = useState(emptyPersonForm);
  const [allRoleRequirements, setAllRoleRequirements] = useState<RoleDocumentRequirement[]>([]);
  const [stagedDocs, setStagedDocs] = useState<
    Record<
      string,
      {
        docKey: string;
        label: string;
        sourceType: 'file' | 'drive';
        fileId?: string;
        fileName?: string;
        driveUrl?: string;
        driveAccessConfirmed?: boolean;
      }
    >
  >({});
  const [driveDrafts, setDriveDrafts] = useState<Record<string, { url: string; confirmed: boolean }>>({});
  const [docUploadMode, setDocUploadMode] = useState<'per_item' | 'single_folder'>('per_item');
  const [detailDocs, setDetailDocs] = useState<{
    requirements: RoleDocumentRequirement[];
    documents: PersonnelDocumentRecord[];
  }>({ requirements: [], documents: [] });
  const [reqEditRole, setReqEditRole] = useState<RoleCode>('duta');
  const [reqEditRows, setReqEditRows] = useState<
    Array<{ docKey: string; label: string; description: string; isRequired: boolean; allowedFormats: string; allowDriveLink: boolean }>
  >([]);
  const [savingRoleReqs, setSavingRoleReqs] = useState(false);
  const [dispatchingBatchInvites, setDispatchingBatchInvites] = useState(false);

  const [newReq, setNewReq] = useState({
    fullName: '',
    email: '',
    phone: '',
    provinceCode: user?.provinceCode || '32',
    batchId: '',
    schoolName: '',
    schoolNpsn: '',
    guardianName: '',
    docsChecklist: { pasFoto: false, kartuPelajar: false, suratSekolah: false, izinWali: false },
  });

  // Bulk CSV Import state & column mapping
  const [csvFileName, setCsvFileName] = useState('impor-personel.csv');
  const [csvText, setCsvText] = useState(
    'fullName,email,provinceCode,schoolName,batchId,nisn,phone,regency,driveLinkCv,driveLinkRekomendasi,driveLinkSuratPernyataan,driveLinkPendukung\nPutri Andini,putri.andini@simulasi.dpbi.or.id,32,SMAN 2 Bandung,,0089112233,08123456789,Kota Bandung,,,,'
  );
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvColumnMap, setCsvColumnMap] = useState<Record<string, number>>({
    fullName: 0,
    email: 1,
    provinceCode: 2,
    schoolName: 3,
    batchId: 4,
    nisn: 5,
    phone: 6,
    regency: 7,
    driveLinkCv: 8,
    driveLinkRekomendasi: 9,
    driveLinkSuratPernyataan: 10,
    driveLinkPendukung: 11,
  });
  const [csvPreview, setCsvPreview] = useState<
    {
      fullName: string;
      email: string;
      provinceCode: string;
      schoolName: string;
      batchId?: string;
      nisn?: string;
      phone?: string;
      regency?: string;
      driveLinkCv?: string;
      driveLinkRekomendasi?: string;
      driveLinkSuratPernyataan?: string;
      driveLinkPendukung?: string;
    }[]
  >([]);
  const [csvChecksum, setCsvChecksum] = useState<string | null>(null);
  const [csvValidating, setCsvValidating] = useState(false);
  const [csvImporting, setCsvImporting] = useState(false);
  const [createInvitationsOnImport, setCreateInvitationsOnImport] = useState(true);
  const [allowDuplicateFile, setAllowDuplicateFile] = useState(false);
  const [importPreviewReport, setImportPreviewReport] = useState<{
    totalRows: number;
    validCount: number;
    invalidCount: number;
    invalidRows: Array<{ row: number; email: string; fullName: string; reason: string }>;
    duplicateFileWarning: string | null;
  } | null>(null);
  const [importResult, setImportResult] = useState<{
    batchId?: string;
    inserted: number;
    importedDocsCount?: number;
    skipped: { row?: number; email: string; reason: string }[];
    failedRowsData?: Array<Record<string, string>>;
    summaryCsv?: string;
  } | null>(null);
  const [retryingFailed, setRetryingFailed] = useState(false);

  // Invitation lifecycle state
  const [invModalOpen, setInvModalOpen] = useState(false);
  const [invForm, setInvForm] = useState({
    fullName: '',
    email: '',
    role: 'duta' as RoleCode,
    provinceCode: user?.provinceCode || '32',
    batchId: '',
    personnelId: '',
  });
  const [latestInviteLink, setLatestInviteLink] = useState<{ link?: string; token?: string; email: string } | null>(null);
  const [showArchivedInvites, setShowArchivedInvites] = useState(false);

  // v4.7 Excel (.xlsx/.csv) Unified Import Wizard state
  const [xlsxUploading, setXlsxUploading] = useState(false);
  const [xlsxCommitting, setXlsxCommitting] = useState(false);
  const [xlsxCommitResult, setXlsxCommitResult] = useState<{
    committedRows: number;
    importedDocsCount?: number;
    batchId: string;
    summaryCsv?: string;
  } | null>(null);
  const [xlsxPreview, setXlsxPreview] = useState<{
    fileName: string;
    totalRows: number;
    validCount: number;
    duplicateCount: number;
    errorCount: number;
    rows: Array<{
      rowIndex: number;
      rowId: string;
      status: 'valid' | 'duplicate' | 'error';
      errors: string[];
      normalized: {
        fullName: string;
        email: string;
        provinceCode: string;
        provinceName: string;
        roleCode: string;
        bidang: string;
        phone: string;
        schoolName: string;
        regency: string;
        driveLinkCv?: string;
        driveLinkRekomendasi?: string;
        driveLinkSuratPernyataan?: string;
        driveLinkPendukung?: string;
      };
    }>;
  } | null>(null);
  const [xlsxSelectedIds, setXlsxSelectedIds] = useState<string[]>([]);
  const [xlsxLogs, setXlsxLogs] = useState<
    Array<{
      id: string;
      import_type: string;
      file_name: string;
      total_rows: number;
      valid_rows: number;
      duplicate_rows: number;
      error_rows: number;
      committed_rows: number;
      status: string;
      summary_note: string;
      actor_name: string;
      created_at: string;
    }>
  >([]);

  const load = async () => {
    setLoading(true);
    try {
      const [pRes, bRes, rRes, invRes, batchRes, corrRes, reqDocRes, xlsxHistRes] = await Promise.all([
        apiGet<{ personnel: PersonnelRecord[] }>(`/api/personnel${includeArchived ? '?includeArchived=1' : ''}`),
        apiGet<{ batches: BatchRecord[] }>('/api/batches').catch(() => ({ batches: [] })),
        apiGet<{ requests: AccountRequest[] }>('/api/account-requests'),
        apiGet<{ invitations: (InvitationRecord & { roleLabel?: string; provinceName?: string })[] }>('/api/invitations').catch(() => ({ invitations: [] })),
        apiGet<{ batches: ImportBatchRecord[] }>('/api/personnel/import-batches').catch(() => ({ batches: [] })),
        apiGet<{ requests: DataCorrectionRequest[] }>('/api/data-correction-requests').catch(() => ({ requests: [] })),
        apiGet<{ requirements: RoleDocumentRequirement[] }>('/api/role-document-requirements').catch(() => ({ requirements: [] })),
        apiGet<{ logs: typeof xlsxLogs }>('/api/v47/import/history').catch(() => ({ logs: [] })),
      ]);
      setPersonnel(pRes.personnel);
      const batchList = bRes.batches || [];
      setBatches(batchList);
      const resolvedBatchId = resolveDefaultBatchId(batchList);
      if (resolvedBatchId) {
        setImportBatchId((prev) => prev || resolvedBatchId);
        setNewReq((prev) => (prev.batchId ? prev : { ...prev, batchId: resolvedBatchId }));
        setInvForm((prev) => (prev.batchId ? prev : { ...prev, batchId: resolvedBatchId }));
      }
      setRequests(rRes.requests);
      setInvitations(invRes.invitations || []);
      setImportBatches(batchRes.batches || []);
      setCorrections(corrRes.requests || []);
      setAllRoleRequirements(reqDocRes.requirements || []);
      setXlsxLogs(xlsxHistRes.logs || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [includeArchived]);

  const handleReconcileAccounts = async () => {
    setReconciling(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        linkedUserPairs: number;
        expiredInvitations: number;
        createdBatchHistory: number;
        repairedVerificationStatus: number;
      }>('/api/personnel/reconcile-accounts', {});
      notify(
        `Sinkronisasi selesai: ${res.linkedUserPairs} tautan akun, ${res.expiredInvitations} undangan kedaluwarsa, ${res.createdBatchHistory} riwayat batch, ${res.repairedVerificationStatus} status verifikasi diselaraskan.`,
        'success'
      );
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyinkronkan status akun dan personalia.', 'error');
    } finally {
      setReconciling(false);
    }
  };

  useEffect(() => {
    const filteredReqs = allRoleRequirements
      .filter((r) => r.roleCode === reqEditRole)
      .map((r) => ({
        docKey: r.docKey,
        label: r.label,
        description: r.description,
        isRequired: r.isRequired,
        allowedFormats: r.allowedFormats,
        allowDriveLink: r.allowDriveLink,
      }));
    setReqEditRows(filteredReqs);
  }, [reqEditRole, allRoleRequirements]);

  useEffect(() => {
    setPage(1);
  }, [search, provFilter, batchFilter, roleFilter, bidangFilter, accountStatusFilter, verifFilter, sortBy, groupBy]);

  useEffect(() => {
    if (!formDirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [formDirty]);

  useEffect(() => {
    if (!selected) return;
    if (detailTab === 'riwayat') {
      setHistoryLoading(true);
      apiGet<PersonnelHistory>(`/api/personnel/${selected.id}/history?reveal=1`)
        .then(setHistory)
        .catch(() => setHistory({ proposals: [], lkl: [], evaluations: [], positionHistory: [] }))
        .finally(() => setHistoryLoading(false));
    }
    if (detailTab === 'dokumen') {
      apiGet<{ requirements: RoleDocumentRequirement[]; documents: PersonnelDocumentRecord[] }>(
        `/api/personnel/${selected.id}/documents`
      )
        .then(setDetailDocs)
        .catch(() => setDetailDocs({ requirements: [], documents: [] }));
    }
  }, [selected, detailTab]);

  // Cascading location fetch when form is open
  useEffect(() => {
    if (!formMode) return;
    const params = new URLSearchParams({ provinceCode: personForm.provinceCode || '' });
    if (personForm.regencyCode) params.set('regencyCode', personForm.regencyCode);
    if (selectedDistrictCode) params.set('districtCode', selectedDistrictCode);
    apiGet<{ regencies: CascadeOption[]; districts: CascadeOption[]; villages: CascadeOption[] }>(
      `/api/locations/cascade?${params.toString()}`
    )
      .then((res) => {
        setCascadeRegencies(res.regencies || []);
        setCascadeDistricts(res.districts || []);
        setCascadeVillages(res.villages || []);
      })
      .catch(() => {
        setCascadeRegencies([]);
        setCascadeDistricts([]);
        setCascadeVillages([]);
      });
  }, [formMode, personForm.provinceCode, personForm.regencyCode, selectedDistrictCode]);

  // Live duplicate personnel detection
  useEffect(() => {
    if (!formMode) {
      setDuplicates([]);
      return;
    }
    const cleanEmail = personForm.email.trim();
    const cleanNisn = personForm.nisn.trim();
    const cleanName = personForm.fullName.trim();
    if (!cleanEmail && cleanNisn.length < 6 && cleanName.length < 4) {
      setDuplicates([]);
      return;
    }
    const timer = window.setTimeout(() => {
      const qs = new URLSearchParams();
      if (cleanEmail) qs.set('email', cleanEmail);
      if (cleanNisn.length >= 6) qs.set('nisn', cleanNisn);
      if (cleanName.length >= 4) qs.set('fullName', cleanName);
      if (editingId) qs.set('excludeId', editingId);
      apiGet<{ duplicates: DuplicateMatch[] }>(`/api/personnel/check-duplicate?${qs.toString()}`)
        .then((res) => setDuplicates(res.duplicates || []))
        .catch(() => setDuplicates([]));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [formMode, personForm.email, personForm.nisn, personForm.fullName, editingId]);

  const filtered = personnel
    .filter((p) => {
      const q = search.trim().toLowerCase();
      const matchText =
        !q ||
        p.fullName.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        (p.displayCode || '').toLowerCase().includes(q) ||
        (p.staffCode || '').toLowerCase().includes(q) ||
        p.memberNumber.toLowerCase().includes(q) ||
        p.schoolName.toLowerCase().includes(q);
      const matchProv = !provFilter || p.provinceCode === provFilter;
      const matchBatch = !batchFilter || p.batchId === batchFilter;
      const matchRole = !roleFilter || p.roleCode === roleFilter;
      const matchBidang = !bidangFilter || (p.bidang || '').toLowerCase() === bidangFilter.toLowerCase();
      const matchAcct = !accountStatusFilter || (p.accountStatus || 'belum_punya_akun') === accountStatusFilter;
      const matchVerif = !verifFilter || p.verificationStatus === verifFilter;
      return matchText && matchProv && matchBatch && matchRole && matchBidang && matchAcct && matchVerif;
    })
    .sort((a, b) => {
      if (groupBy === 'province' && a.provinceName !== b.provinceName) return a.provinceName.localeCompare(b.provinceName, 'id');
      if (groupBy === 'batch' && a.batchName !== b.batchName) return a.batchName.localeCompare(b.batchName, 'id');
      if (groupBy === 'role' && a.roleCode !== b.roleCode) return a.roleCode.localeCompare(b.roleCode, 'id');
      if (sortBy === 'name_desc') return b.fullName.localeCompare(a.fullName, 'id');
      if (sortBy === 'code_asc') return (a.displayCode || a.memberNumber || '').localeCompare(b.displayCode || b.memberNumber || '');
      if (sortBy === 'completeness_desc') return b.completenessScore - a.completenessScore;
      return a.fullName.localeCompare(b.fullName, 'id');
    });

  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const openCreateForm = (updateUrl = true) => {
    setEditingId(null);
    setSelected(null);
    setPersonForm({ ...emptyPersonForm, batchId: resolveDefaultBatchId(batches) });
    setStagedDocs({});
    setDriveDrafts({});
    setDocUploadMode('per_item');
    setManualLocation(false);
    setSelectedDistrictCode('');
    setDuplicates([]);
    setFormErrors([]);
    setFormDirty(false);
    setFormStep(1);
    setFormMode('create');
    if (updateUrl) navigate('/personalia/tambah');
  };

  const openEditForm = (p: PersonnelRecord, updateUrl = true) => {
    setEditingId(p.id);
    setSelected(null);
    setPersonForm({
      fullName: p.fullName,
      nickname: p.nickname || '',
      birthPlace: p.restrictedFieldsMasked ? '' : p.birthPlace,
      birthDate: p.restrictedFieldsMasked ? '' : p.birthDate,
      gender: p.gender || 'Perempuan',
      email: p.email,
      phone: p.restrictedFieldsMasked ? '' : p.phone,
      altPhone: p.restrictedFieldsMasked ? '' : (p.altPhone || ''),
      nik: p.restrictedFieldsMasked ? '' : (p.nik || ''),
      provinceCode: p.provinceCode,
      assignmentProvinceCode: p.assignmentProvinceCode || p.provinceCode,
      regencyCode: p.regencyCode || '',
      regency: p.regency || '',
      district: p.restrictedFieldsMasked ? '' : p.district,
      village: p.restrictedFieldsMasked ? '' : p.village,
      postalCode: p.restrictedFieldsMasked ? '' : p.postalCode,
      fullAddress: p.restrictedFieldsMasked ? '' : p.fullAddress,
      schoolName: p.schoolName || '',
      educationLevel: p.educationLevel || 'SMA/SMK/MA',
      gradeClass: p.gradeClass || 'XI',
      major: p.major || '',
      npsn: p.npsn || '',
      nisn: p.restrictedFieldsMasked ? '' : p.nisn,
      guardianName: p.restrictedFieldsMasked ? '' : p.guardianName,
      guardianRelation: p.restrictedFieldsMasked ? 'Ibu' : p.guardianRelation || 'Ibu',
      guardianPhone: p.restrictedFieldsMasked ? '' : p.guardianPhone,
      culturalInterests: p.culturalInterests || '',
      activityInterests: p.activityInterests || '',
      orgExperience: p.orgExperience || '',
      skills: p.skills || '',
      avatarFileId: p.avatarFileId || null,
      avatarFileName: p.avatarFileId ? 'Foto Profil Terunggah' : null,
      roleCode: (p.roleCode || 'duta') as RoleCode,
      positionTitle: p.positionTitle || 'Duta Pelajar Berbudaya',
      bidang: p.bidang || OFFICIAL_BIDANGS[3]?.id || 'Bidang Pendidikan & Kebudayaan',
      batchId: p.batchId || (['duta', 'alumni'].includes(p.roleCode || '') ? resolveDefaultBatchId(batches) : ''),
      memberNumber: p.memberNumber || '',
      accountAction: 'none',
      initialPassword: '',
      docsChecklist: { ...p.docsChecklist },
    });
    setStagedDocs({});
    setDriveDrafts({});
    setDocUploadMode('per_item');
    setManualLocation(!p.regencyCode && Boolean(p.regency));
    setSelectedDistrictCode('');
    setDuplicates([]);
    setFormErrors([]);
    setFormDirty(false);
    setFormStep(1);
    setFormMode('edit');
    apiGet<{ requirements: RoleDocumentRequirement[]; documents: PersonnelDocumentRecord[] }>(
      `/api/personnel/${p.id}/documents`
    )
      .then((docRes) => {
        setDetailDocs(docRes);
        const mapped: typeof stagedDocs = {};
        for (const d of docRes.documents || []) {
          mapped[d.docKey] = {
            docKey: d.docKey,
            label: d.label,
            sourceType: d.sourceType,
            fileId: d.fileId || undefined,
            fileName: d.fileName || undefined,
            driveUrl: d.driveUrl || undefined,
            driveAccessConfirmed: d.driveAccessConfirmed,
          };
        }
        setStagedDocs(mapped);
        if (mapped['folder_berkas_lengkap']) {
          setDocUploadMode('single_folder');
        }
      })
      .catch(() => {});
    if (updateUrl) navigate(`/personalia/${p.id}/ubah`);
  };

  useEffect(() => {
    if (loading) return;
    if (initialMode === 'import') {
      setTab('impor');
      return;
    }
    if (initialMode === 'create' && can('personalia', 'create')) {
      openCreateForm(false);
      return;
    }
    if ((initialMode === 'detail' || initialMode === 'edit') && initialId && personnel.length > 0) {
      const target = personnel.find((p) => p.id === initialId || p.memberNumber === initialId);
      if (target) {
        if (initialMode === 'edit' && can('personalia', 'edit')) {
          openEditForm(target, false);
        } else if (selected?.id !== target.id) {
          setSelected(target);
          setDetailTab('identitas');
          setHistory(null);
        }
      }
      return;
    }
    if (initialMode === 'history' && personnel.length > 0 && !selected) {
      const mine = personnel.find((p) => p.id === user?.personnelId) || personnel[0];
      if (mine) {
        setSelected(mine);
        setDetailTab('riwayat');
        setHistory(null);
      }
    }
  }, [loading, initialMode, initialId, personnel]);

  const attemptCloseForm = () => {
    if (formDirty) {
      setConfirmDiscardOpen(true);
    } else {
      setFormMode(null);
      navigate('/personalia');
    }
  };

  const updateForm = (patch: Partial<typeof personForm>) => {
    setFormDirty(true);
    setPersonForm((prev) => ({ ...prev, ...patch }));
  };

  const handleSavePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const errs: string[] = [];
    if (!personForm.fullName.trim()) errs.push('Nama lengkap wajib diisi.');
    if (!personForm.email.trim()) errs.push('Alamat email wajib diisi.');
    if (!personForm.schoolName.trim()) errs.push('Nama sekolah wajib diisi.');
    if (formMode === 'create' && personForm.accountAction === 'create_active' && personForm.initialPassword.length < 8) {
      errs.push('Kata sandi awal minimal 8 karakter wajib diisi saat langsung membuat akun aktif.');
    }
    if (errs.length > 0) {
      setFormErrors(errs);
      return;
    }
    setFormErrors([]);
    setSaving(true);
    try {
      if (formMode === 'create') {
        const effectiveBatch =
          personForm.roleCode === 'duta' || personForm.roleCode === 'alumni'
            ? personForm.batchId || resolveDefaultBatchId(batches)
            : '';
        const res = await apiPost<{ referenceNumber: string; inviteToken?: string }>('/api/personnel', {
          ...personForm,
          batchId: effectiveBatch,
          documents: Object.values(stagedDocs),
        });
        if (res.inviteToken) {
          setIssuedToken(res.inviteToken);
          notify(`Personel ${res.referenceNumber} ditambahkan dan undangan aktivasi dikirim.`, 'success');
        } else {
          notify(`Personel ${res.referenceNumber} ditambahkan ke database induk.`, 'success');
        }
      } else if (formMode === 'edit' && editingId) {
        const payload = isNationalAdmin
          ? {
              ...personForm,
              batchId:
                personForm.roleCode === 'duta' || personForm.roleCode === 'alumni'
                  ? personForm.batchId || resolveDefaultBatchId(batches)
                  : '',
            }
          : (() => {
              const { fullName: _fn, email: _em, memberNumber: _mn, roleCode: _rc, accountAction: _aa, initialPassword: _ip, ...rest } = personForm;
              return rest;
            })();
        await apiPatch(`/api/personnel/${editingId}`, payload);
        for (const docItem of Object.values(stagedDocs)) {
          await apiPost(`/api/personnel/${editingId}/documents`, docItem).catch(() => {});
        }
        notify('Perubahan profil personel berhasil disimpan.', 'success');
      }
      setFormDirty(false);
      setFormMode(null);
      setSelected(null);
      navigate('/personalia');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan data personel.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadPersonnelDoc = async (
    persId: string,
    payload: {
      docKey: string;
      label: string;
      sourceType: 'file' | 'drive';
      fileId?: string;
      fileName?: string;
      driveUrl?: string;
      driveAccessConfirmed?: boolean;
    }
  ) => {
    try {
      await apiPost(`/api/personnel/${persId}/documents`, payload);
      notify(`Dokumen "${payload.label}" berhasil tersimpan dan menunggu verifikasi.`, 'success');
      const fresh = await apiGet<{ requirements: RoleDocumentRequirement[]; documents: PersonnelDocumentRecord[] }>(
        `/api/personnel/${persId}/documents`
      );
      setDetailDocs(fresh);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan dokumen personel.', 'error');
    }
  };

  const handleVerifySingleDoc = async (
    persId: string,
    docId: string,
    status: 'terverifikasi' | 'perlu_perbaikan' | 'tidak_valid'
  ) => {
    try {
      await apiPatch(`/api/personnel/${persId}/documents/${docId}/verify`, {
        status,
        note: verifyNote.trim(),
      });
      notify(`Status dokumen diperbarui menjadi ${status.replace(/_/g, ' ')}.`, 'success');
      const fresh = await apiGet<{ requirements: RoleDocumentRequirement[]; documents: PersonnelDocumentRecord[] }>(
        `/api/personnel/${persId}/documents`
      );
      setDetailDocs(fresh);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memverifikasi dokumen.', 'error');
    }
  };

  const handleSaveRoleDocReqs = async () => {
    setSavingRoleReqs(true);
    try {
      await apiPut(`/api/role-document-requirements/${reqEditRole}`, {
        requirements: reqEditRows.map((r, idx) => ({
          ...r,
          sortOrder: (idx + 1) * 10,
        })),
      });
      notify(`Persyaratan dokumen untuk peran ${ROLE_LABELS[reqEditRole]} berhasil disimpan.`, 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan persyaratan dokumen peran.', 'error');
    } finally {
      setSavingRoleReqs(false);
    }
  };

  const handleBatchDispatchInvites = async () => {
    setDispatchingBatchInvites(true);
    try {
      const res = await apiPost<{ dispatchedCount: number; failedCount: number }>('/api/invitations/batch-dispatch', {
        limit: 50,
      });
      notify(
        `Pengiriman massal selesai: ${res.dispatchedCount} undangan terkirim${res.failedCount ? `, ${res.failedCount} gagal` : ''}.`,
        res.failedCount > 0 ? 'warning' : 'success'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim batch undangan.', 'error');
    } finally {
      setDispatchingBatchInvites(false);
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctionModal) return;
    try {
      await apiPost('/api/data-correction-requests', {
        personnelId: correctionModal.personnelId,
        fieldName: correctionModal.fieldName,
        requestedValue: correctionModal.requestedValue,
        reason: correctionModal.reason,
      });
      notify('Permintaan koreksi data inti berhasil diajukan ke Administrator Nasional.', 'success');
      setCorrectionModal(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengajukan koreksi data.', 'error');
    }
  };

  const handleDecideCorrection = async (id: string, decision: 'disetujui' | 'ditolak') => {
    try {
      await apiPost(`/api/data-correction-requests/${id}/decide`, {
        decision,
        note: decision === 'disetujui' ? 'Disetujui dan disinkronkan ke data induk & akun login.' : 'Ditolak karena bukti/alasan belum sesuai.',
      });
      notify(
        decision === 'disetujui' ? 'Koreksi data disetujui dan langsung diperbarui.' : 'Permintaan koreksi data ditolak.',
        decision === 'disetujui' ? 'success' : 'info'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses koreksi data.', 'error');
    }
  };

  const handleVerify = async (id: string, status: string) => {
    try {
      await apiPost(`/api/personnel/${id}/verify`, { status, note: verifyNote });
      notify(`Status verifikasi diperbarui menjadi ${status.replace(/_/g, ' ')}.`, 'success');
      setSelected(null);
      setVerifyNote('');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Verifikasi gagal.', 'error');
    }
  };

  const handleCreateReq = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiPost<{
        referenceNumber: string;
        status?: string;
        autoApproved?: boolean;
        inviteToken?: string | null;
      }>('/api/account-requests', newReq);
      if (res.autoApproved && res.inviteToken) {
        setIssuedToken(res.inviteToken);
        notify(`Permintaan ${res.referenceNumber} disetujui otomatis dan token undangan diterbitkan.`, 'success');
      } else {
        notify(`Permintaan akun ${res.referenceNumber} diajukan ke Sekretariat Nasional.`, 'success');
      }
      setReqOpen(false);
      setNewReq({
        fullName: '',
        email: '',
        phone: '',
        provinceCode: user?.provinceCode || '32',
        batchId: 'batch-3',
        schoolName: '',
        schoolNpsn: '',
        guardianName: '',
        docsChecklist: { pasFoto: false, kartuPelajar: false, suratSekolah: false, izinWali: false },
      });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim permintaan akun.', 'error');
    }
  };

  const handleDecideReq = async (id: string, decision: 'disetujui' | 'perlu_revisi' | 'ditolak', customNote?: string) => {
    try {
      const note =
        customNote?.trim() ||
        (decision === 'disetujui'
          ? 'Disetujui dan tautan undangan satu kali pakai diterbitkan.'
          : decision === 'perlu_revisi'
          ? 'Mohon lengkapi berkas atau perbaiki data calon Duta.'
          : 'Pengajuan akun belum memenuhi persyaratan verifikasi.');
      const res = await apiPost<{ inviteToken?: string | null }>(`/api/account-requests/${id}/decide`, {
        decision,
        note,
      });
      if (res.inviteToken) setIssuedToken(res.inviteToken);
      notify(
        decision === 'disetujui'
          ? 'Permintaan akun disetujui dan undangan aktivasi diterbitkan.'
          : decision === 'perlu_revisi'
          ? 'Permintaan akun dikembalikan untuk revisi.'
          : 'Permintaan akun ditolak.',
        'success'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses permintaan.', 'error');
    }
  };

  const handleResubmitReq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resubmitReqModal) return;
    try {
      await apiPatch(`/api/account-requests/${resubmitReqModal.id}/resubmit`, resubmitForm);
      notify(`Permintaan ${resubmitReqModal.referenceNumber} diperbarui dan diajukan ulang.`, 'success');
      setResubmitReqModal(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengajukan ulang permintaan akun.', 'error');
    }
  };

  const handleArchivePerson = async () => {
    if (!confirmArchive) return;
    try {
      await apiPost(`/api/personnel/${confirmArchive.id}/archive`, {
        reason: confirmArchive.reason.trim() || 'Diarsipkan dari direktori aktif operasional',
      });
      notify(`Data personel ${confirmArchive.fullName} dipindahkan ke arsip.`, 'info');
      setConfirmArchive(null);
      setSelected(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengarsipkan personel.', 'error');
    }
  };

  const handleRestorePerson = async () => {
    if (!confirmRestore) return;
    try {
      await apiPost(`/api/personnel/${confirmRestore.id}/restore`);
      notify(`Data personel ${confirmRestore.fullName} dipulihkan ke direktori aktif.`, 'success');
      setConfirmRestore(null);
      setSelected(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memulihkan personel.', 'error');
    }
  };

  const handleDeletePersonPerm = async () => {
    if (!confirmDeletePerm) return;
    try {
      await apiDelete(`/api/personnel/${confirmDeletePerm.id}`);
      notify(`Data personel ${confirmDeletePerm.fullName} dihapus permanen.`, 'info');
      setConfirmDeletePerm(null);
      setSelected(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus permanen personel.', 'error');
    }
  };

  const parseCsvPreview = async (rawInput?: string, customMap?: Record<string, number>) => {
    const raw = (rawInput ?? csvText).trim();
    const { headers, records } = parseCsvObjects(raw, { maxRows: 1000 });
    if (headers.length === 0) {
      setCsvHeaders([]);
      setCsvPreview([]);
      setImportPreviewReport(null);
      return;
    }
    setCsvHeaders(headers);
    let colMap = customMap ?? csvColumnMap;
    if (!customMap) {
      const autoMap: Record<string, number> = { ...csvColumnMap };
      headers.forEach((h, idx) => {
        const hl = h.toLowerCase();
        if (hl.includes('nama') || hl === 'fullname') autoMap.fullName = idx;
        else if (hl.includes('email')) autoMap.email = idx;
        else if (hl.includes('prov') || hl === 'provincecode') autoMap.provinceCode = idx;
        else if (hl.includes('sekolah') || hl === 'schoolname') autoMap.schoolName = idx;
        else if (hl.includes('batch')) autoMap.batchId = idx;
        else if (hl.includes('nisn')) autoMap.nisn = idx;
        else if (hl.includes('telp') || hl.includes('phone') || hl.includes('hp')) autoMap.phone = idx;
        else if (hl.includes('kab') || hl.includes('regency')) autoMap.regency = idx;
        else if (hl.includes('cv')) autoMap.driveLinkCv = idx;
        else if (hl.includes('rekomendasi')) autoMap.driveLinkRekomendasi = idx;
        else if (hl.includes('pernyataan') || hl.includes('izin')) autoMap.driveLinkSuratPernyataan = idx;
        else if (hl.includes('pendukung') || hl.includes('portofolio')) autoMap.driveLinkPendukung = idx;
      });
      colMap = autoMap;
      setCsvColumnMap(autoMap);
    }

    const pick = (data: Record<string, string>, idx: number | undefined) => {
      if (idx === undefined || idx < 0 || idx >= headers.length) return '';
      return (data[headers[idx]] || '').trim();
    };

    const defaultBatchFallback = importBatchId || resolveDefaultBatchId(batches);
    const parsed = records
      .filter(({ data }) => Boolean(pick(data, colMap.fullName) || pick(data, colMap.email)))
      .map(({ data }) => ({
        fullName: pick(data, colMap.fullName),
        email: pick(data, colMap.email),
        provinceCode: pick(data, colMap.provinceCode) || user?.provinceCode || '31',
        schoolName: pick(data, colMap.schoolName),
        batchId: colMap.batchId !== undefined ? pick(data, colMap.batchId) || defaultBatchFallback : defaultBatchFallback,
        nisn: colMap.nisn !== undefined ? pick(data, colMap.nisn) : '',
        phone: colMap.phone !== undefined ? pick(data, colMap.phone) : '',
        regency: colMap.regency !== undefined ? pick(data, colMap.regency) : '',
        driveLinkCv: colMap.driveLinkCv !== undefined ? pick(data, colMap.driveLinkCv) : '',
        driveLinkRekomendasi: colMap.driveLinkRekomendasi !== undefined ? pick(data, colMap.driveLinkRekomendasi) : '',
        driveLinkSuratPernyataan: colMap.driveLinkSuratPernyataan !== undefined ? pick(data, colMap.driveLinkSuratPernyataan) : '',
        driveLinkPendukung: colMap.driveLinkPendukung !== undefined ? pick(data, colMap.driveLinkPendukung) : '',
      }));
    setCsvPreview(parsed);
    setImportResult(null);
    setAllowDuplicateFile(false);

    if (parsed.length === 0) {
      setImportPreviewReport(null);
      return;
    }
    setCsvValidating(true);
    try {
      const checksum = await computeSha256Hex(raw);
      setCsvChecksum(checksum);
      const previewRes = await apiPost<{
        totalRows: number;
        validCount: number;
        invalidCount: number;
        invalidRows: Array<{ row: number; email: string; fullName: string; reason: string }>;
        duplicateFileWarning: string | null;
      }>('/api/personnel/import/preview', { rows: parsed, fileChecksum: checksum });
      setImportPreviewReport(previewRes);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memvalidasi pratinjau CSV.', 'error');
    } finally {
      setCsvValidating(false);
    }
  };

  const handleCsvFileUpload = async (file: File) => {
    setCsvFileName(file.name);
    const text = await file.text();
    setCsvText(text);
    await parseCsvPreview(text);
  };

  const downloadFailedCsv = () => {
    const failedRows = importPreviewReport?.invalidRows || [];
    if (failedRows.length === 0) return;
    const header = 'Baris,Nama Lengkap,Email,Alasan Penolakan\n';
    const body = failedRows
      .map((r) => [csvSafeCell(r.row), csvSafeCell(r.fullName), csvSafeCell(r.email), csvSafeCell(r.reason)].join(','))
      .join('\n');
    triggerCsvDownload(`baris-gagal-${csvFileName || 'impor.csv'}`, header + body);
  };

  const executeCsvImport = async () => {
    if (csvImporting) return;
    setCsvImporting(true);
    try {
      const res = await apiPost<{
        batchId?: string;
        inserted: number;
        importedDocsCount?: number;
        skipped: { row?: number; email: string; reason: string }[];
        failedRowsData?: Array<Record<string, string>>;
        summaryCsv?: string;
      }>(
        '/api/personnel/import',
        {
          rows: csvPreview,
          batchId: importBatchId || resolveDefaultBatchId(batches),
          fileName: csvFileName,
          fileChecksum: csvChecksum,
          createInvitations: createInvitationsOnImport,
          allowDuplicateFile,
        }
      );
      setImportResult(res);
      notify(
        `Impor selesai: ${res.inserted} personel & ${res.importedDocsCount || 0} berkas Drive masuk antrean verifikasi.`,
        'success'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal impor massal.', 'error');
    } finally {
      setCsvImporting(false);
    }
  };

  const retryFailedCsvImport = async () => {
    if (!importResult?.failedRowsData?.length) return;
    setRetryingFailed(true);
    try {
      const res = await apiPost<{
        batchId?: string;
        inserted: number;
        importedDocsCount?: number;
        skipped: { row?: number; email: string; reason: string }[];
        failedRowsData?: Array<Record<string, string>>;
        summaryCsv?: string;
      }>('/api/personnel/import', {
        rows: importResult.failedRowsData,
        batchId: importBatchId || resolveDefaultBatchId(batches),
        fileName: `retry-${csvFileName || 'gagal.csv'}`,
        createInvitations: createInvitationsOnImport,
        allowDuplicateFile: true,
      });
      setImportResult(res);
      notify(
        `Ulangi baris gagal selesai: ${res.inserted} masuk, ${res.skipped.length} masih gagal.`,
        res.skipped.length > 0 ? 'warning' : 'success'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengulangi baris yang gagal.', 'error');
    } finally {
      setRetryingFailed(false);
    }
  };

  const handleRollbackBatch = async (batchId: string) => {
    try {
      const res = await apiPost<{ deletedCount: number; retainedCount: number }>(
        `/api/personnel/import-batches/${batchId}/rollback`
      );
      notify(`Rollback selesai: ${res.deletedCount} data baru dihapus, ${res.retainedCount} dipertahankan karena memiliki riwayat/akun.`, 'info');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal melakukan rollback batch.', 'error');
    }
  };

  const handleCreateInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const isDutaInv = invForm.role === 'duta' || invForm.role === 'alumni';
      const payload = {
        ...invForm,
        batchId: isDutaInv ? invForm.batchId || resolveDefaultBatchId(batches) : '',
      };
      const res = await apiPost<{ activationLink?: string; inviteToken?: string }>('/api/invitations', payload);
      notify(`Undangan akun untuk ${invForm.fullName} berhasil diterbitkan.`, 'success');
      setLatestInviteLink({ link: res.activationLink, token: res.inviteToken, email: invForm.email });
      setInvModalOpen(false);
      setInvForm({ fullName: '', email: '', role: 'duta', provinceCode: user?.provinceCode || '32', batchId: resolveDefaultBatchId(batches), personnelId: '' });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menerbitkan undangan.', 'error');
    }
  };

  const handleResendInvite = async (inv: InvitationRecord) => {
    try {
      const res = await apiPost<{ activationLink?: string; inviteToken?: string; resendCount: number }>(
        `/api/invitations/${inv.id}/resend`
      );
      notify(`Undangan dikirim ulang (ke-${res.resendCount}).`, 'success');
      if (res.inviteToken || res.activationLink) {
        setLatestInviteLink({ link: res.activationLink, token: res.inviteToken, email: inv.email });
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim ulang undangan.', 'error');
    }
  };

  const handleCancelInvite = async (inv: InvitationRecord) => {
    try {
      await apiPost(`/api/invitations/${inv.id}/cancel`);
      notify(`Undangan untuk ${inv.email} dibatalkan.`, 'info');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membatalkan undangan.', 'error');
    }
  };

  const handleExtendInvite = async (inv: InvitationRecord, hours = 72) => {
    try {
      const res = await apiPost<{ expiresAt: string; extendedCount: number }>(
        `/api/invitations/${inv.id}/extend`,
        { hours }
      );
      notify(
        `Masa berlaku undangan ${inv.email} diperpanjang (+${hours} jam · total perpanjangan ${res.extendedCount}x).`,
        'success'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperpanjang undangan.', 'error');
    }
  };

  const handleRetryInvite = async (inv: InvitationRecord) => {
    try {
      const res = await apiPost<{ activationLink?: string; inviteToken?: string; deliveryStatus?: string; lastError?: string | null }>(
        `/api/invitations/${inv.id}/retry`
      );
      if (res.deliveryStatus === 'gagal') {
        notify(res.lastError || 'Pengiriman ulang masih gagal. Periksa konfigurasi SMTP.', 'error');
      } else {
        notify(`Percobaan pengiriman undangan ke ${inv.email} berhasil diproses (${res.deliveryStatus || 'terkirim'}).`, 'success');
      }
      if (res.inviteToken || res.activationLink) {
        setLatestInviteLink({ link: res.activationLink, token: res.inviteToken, email: inv.email });
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencoba ulang pengiriman undangan.', 'error');
    }
  };

  const handleXlsxUpload = async (file: File) => {
    setXlsxUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('importType', 'personnel');
      const json = await apiPostFormData<any>('/api/v47/import/preview', fd);
      setXlsxPreview(json);
      setXlsxSelectedIds(
        (json.rows || [])
          .filter((r: { status: string }) => r.status === 'valid')
          .map((r: { rowId: string }) => r.rowId)
      );
      notify(`Pratinjau ${json.totalRows} baris selesai (${json.validCount} valid).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membaca berkas Excel/CSV.', 'error');
    } finally {
      setXlsxUploading(false);
    }
  };

  const handleXlsxCommit = async () => {
    if (!xlsxPreview) return;
    const rowsToCommit = xlsxPreview.rows
      .filter((r) => r.status === 'valid' && xlsxSelectedIds.includes(r.rowId))
      .map((r) => r.normalized);
    if (rowsToCommit.length === 0) {
      notify('Pilih minimal 1 baris berstatus valid untuk disimpan.', 'error');
      return;
    }
    setXlsxCommitting(true);
    try {
      const res = await apiPost<{
        committedRows: number;
        importedDocsCount?: number;
        batchId: string;
        summaryCsv?: string;
      }>('/api/v47/import/commit', {
        importType: 'personnel',
        batchId: importBatchId || resolveDefaultBatchId(batches),
        fileName: xlsxPreview.fileName,
        totalRows: xlsxPreview.totalRows,
        duplicateRows: xlsxPreview.duplicateCount,
        errorRows: xlsxPreview.errorCount,
        rows: rowsToCommit,
      });
      setXlsxCommitResult(res);
      notify(
        `Impor atomik berhasil: ${res.committedRows} personel & ${res.importedDocsCount || 0} berkas Drive disimpan (Batch ${res.batchId}).`,
        'success'
      );
      setXlsxPreview(null);
      setXlsxSelectedIds([]);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengimpor data ke database.', 'error');
    } finally {
      setXlsxCommitting(false);
    }
  };

  const exportCsv = () => {
    const header = 'No Anggota,Nama Lengkap,Provinsi,Sekolah,Jabatan,Status Verifikasi\n';
    const body = filtered
      .map((p) => `"${p.memberNumber}","${p.fullName}","${p.provinceName}","${p.schoolName}","${p.positionTitle}","${p.verificationStatus}"`)
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'SATU_DPBI_Personalia.csv';
    a.click();
  };

  if (loading) return <LoadingSkeleton rows={6} />;

  if (formMode) {
    const activeRoleReqs = allRoleRequirements.filter((r) => r.roleCode === personForm.roleCode);
    const activeProvinceName = INDONESIA_PROVINCES.find((pr) => pr.code === personForm.provinceCode)?.name || personForm.provinceCode;
    const hasCompleteDriveFolder = Boolean(stagedDocs['folder_berkas_lengkap']);
    const reqCompletedCount = hasCompleteDriveFolder
      ? activeRoleReqs.length
      : activeRoleReqs.filter((r) => Boolean(stagedDocs[r.docKey])).length;

    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <button
                type="button"
                onClick={attemptCloseForm}
                className="inline-flex items-center gap-1 hover:text-[#0284C7] font-semibold"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Personalia
              </button>
              <span>/</span>
              <span className="text-slate-800 dark:text-slate-200 font-semibold">
                {formMode === 'edit' ? 'Edit Profil Personel' : 'Tambah Personel Baru'}
              </span>
            </div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              {formMode === 'edit' ? `Perbarui Data — ${personForm.fullName || 'Personel'}` : 'Registrasi Personel Induk & Akun SATU DPBI'}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Formulir terstruktur halaman penuh untuk pengisian data induk, penempatan wilayah, kelengkapan dokumen peran, dan opsi akun portal.
            </p>
          </div>
          <button
            type="button"
            onClick={attemptCloseForm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Daftar
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
          <GlassCard className="p-6">
            <form onSubmit={handleSavePerson} className="space-y-5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                {([1, 2, 3] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setFormStep(s)}
                    className={`flex-1 min-w-[140px] py-2 px-3 rounded-lg font-semibold transition-colors ${
                      formStep === s ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-500'
                    }`}
                  >
                    {s === 1 ? '1. Identitas, Role & Akun' : s === 2 ? '2. Pendidikan & Domisili' : '3. Wali & Dokumen Persyaratan'}
                  </button>
                ))}
              </div>

              <FormErrorSummary errors={formErrors} />

              {formStep === 1 && (
                <div className="space-y-4">
                  {duplicates.length > 0 && (
                    <div
                      role="alert"
                      className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 p-3 space-y-1 text-amber-900 dark:text-amber-200"
                    >
                      <p className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" /> Kemungkinan Duplikasi Personel Terdeteksi
                      </p>
                      {duplicates.map((d) => (
                        <p key={d.id} className="text-[11px]">
                          {d.fullName} ({d.memberNumber || 'Pengurus/Staf'} · {d.provinceName}) — {d.reason}
                        </p>
                      ))}
                    </div>
                  )}

                  {formMode === 'edit' && !isNationalAdmin && (
                    <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-start gap-2 text-slate-700 dark:text-slate-200">
                        <Lock className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
                        <span>
                          Identitas inti (Nama Lengkap, Email, Provinsi Asal, dan Role Sistem) dikunci untuk mencegah perubahan sepihak.
                        </span>
                      </div>
                      {editingId && (
                        <button
                          type="button"
                          onClick={() =>
                            setCorrectionModal({
                              personnelId: editingId,
                              personnelName: personForm.fullName,
                              fieldName: 'full_name',
                              currentValue: personForm.fullName,
                              requestedValue: '',
                              reason: '',
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold shrink-0"
                        >
                          Ajukan Koreksi Data
                        </button>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-semibold mb-1">Nama Lengkap *</label>
                      <input
                        required
                        disabled={formMode === 'edit' && !isNationalAdmin}
                        value={personForm.fullName}
                        onChange={(e) => updateForm({ fullName: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Email Resmi *</label>
                      <input
                        type="email"
                        required
                        disabled={formMode === 'edit' && !isNationalAdmin}
                        value={personForm.email}
                        onChange={(e) => updateForm({ email: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Role / Jabatan Organisasi</label>
                      <select
                        disabled={formMode === 'edit' && !isNationalAdmin}
                        value={personForm.roleCode}
                        onChange={(e) => {
                          const rc = e.target.value as RoleCode;
                          const isCohort = rc === 'duta' || rc === 'alumni';
                          updateForm({
                            roleCode: rc,
                            positionTitle: ROLE_LABELS[rc] || personForm.positionTitle,
                            batchId: isCohort ? personForm.batchId || resolveDefaultBatchId(batches) : '',
                          });
                        }}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-60"
                      >
                        <option value="duta">Duta Pelajar Berbudaya</option>
                        <option value="koordinator_wilayah">Koordinator Wilayah Provinsi</option>
                        <option value="pengurus_nasional">Pengurus Nasional</option>
                        <option value="sekretariat_nasional">Sekretariat Nasional</option>
                        {isNationalAdmin && <option value="wakil_super_admin">Wakil Super Admin</option>}
                        <option value="alumni">Alumni Duta Pelajar</option>
                      </select>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {personForm.roleCode === 'duta' || personForm.roleCode === 'alumni'
                          ? 'Mendapat Nomor Anggota resmi DPBI-YYYY-XXXX dan masuk kelompok Angkatan Duta.'
                          : 'Pengurus/Korwil/Sekretariat dicatat dengan kode staf internal (terpisah dari jumlah Angkatan Duta).'}
                      </p>
                    </div>
                    <div>
                      {personForm.roleCode === 'duta' || personForm.roleCode === 'alumni' ? (
                        <>
                          <label className="block font-semibold mb-1">Angkatan / Cohort Duta *</label>
                          <select
                            disabled={formMode === 'edit' && !isNationalAdmin}
                            value={personForm.batchId || resolveDefaultBatchId(batches)}
                            onChange={(e) => updateForm({ batchId: e.target.value })}
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-60"
                          >
                            {batches.map((b) => (
                              <option key={b.id} value={b.id}>
                                Angkatan {b.batchNumber} · {b.name} ({b.status})
                              </option>
                            ))}
                          </select>
                        </>
                      ) : (
                        <div className="rounded-xl border border-violet-200 dark:border-violet-800/70 bg-violet-50/70 dark:bg-violet-950/30 p-3 text-[11px] text-violet-900 dark:text-violet-200">
                          <p className="font-bold">Isolasi Struktural Non-Duta Aktif</p>
                          <p className="mt-0.5 leading-relaxed">
                            Peran {ROLE_LABELS[personForm.roleCode]} tidak terikat ke Angkatan Duta agar statistik &amp; kuota Angkatan Duta tetap akurat.
                          </p>
                        </div>
                      )}
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Bidang Tugas</label>
                      <select
                        value={personForm.bidang}
                        onChange={(e) => updateForm({ bidang: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      >
                        <option value="Umum">Umum / Lintas Bidang</option>
                        {OFFICIAL_BIDANGS.map((b) => (
                          <option key={b.code} value={b.id}>{b.number}. {b.id}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Tempat Lahir</label>
                      <input value={personForm.birthPlace} onChange={(e) => updateForm({ birthPlace: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Tanggal Lahir</label>
                      <input type="date" value={personForm.birthDate} onChange={(e) => updateForm({ birthDate: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">NIK (Opsional · Terlindungi)</label>
                      <input value={personForm.nik} onChange={(e) => updateForm({ nik: e.target.value })} placeholder="16 digit NIK..." className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Nomor Telepon / WhatsApp</label>
                      <input value={personForm.phone} onChange={(e) => updateForm({ phone: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Nomor Kontak Cadangan</label>
                      <input value={personForm.altPhone} onChange={(e) => updateForm({ altPhone: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Provinsi Domisili</label>
                      <select
                        disabled={formMode === 'edit'}
                        value={personForm.provinceCode}
                        onChange={(e) => {
                          updateForm({ provinceCode: e.target.value, regencyCode: '', regency: '', district: '', village: '' });
                          setSelectedDistrictCode('');
                        }}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-60"
                      >
                        {INDONESIA_PROVINCES.map((pr) => <option key={pr.code} value={pr.code}>{pr.name}</option>)}
                      </select>
                    </div>
                  </div>

                  {formMode === 'create' && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-2.5">
                      <p className="font-bold text-slate-900 dark:text-white">Opsi Akun Login Portal</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-semibold mb-1">Tindakan Akun</label>
                          <select
                            value={personForm.accountAction}
                            onChange={(e) => updateForm({ accountAction: e.target.value as 'none' | 'invite' | 'create_active' })}
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                          >
                            <option value="none">Data Induk Saja (Tanpa Akun Dulu)</option>
                            <option value="invite">Data Induk + Kirim Undangan Aktivasi</option>
                            {isNationalAdmin && <option value="create_active">Data Induk + Langsung Buat Akun Aktif</option>}
                          </select>
                        </div>
                        {personForm.accountAction === 'create_active' && (
                          <div>
                            <label className="block font-semibold mb-1">Kata Sandi Awal (min. 8 karakter) *</label>
                            <input
                              type="password"
                              minLength={8}
                              required
                              value={personForm.initialPassword}
                              onChange={(e) => updateForm({ initialPassword: e.target.value })}
                              placeholder="Minimal 8 karakter..."
                              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <FileDropzone
                    label="Foto Profil Personel (JPG / PNG / WebP)"
                    accept="image/png,image/jpeg,image/webp"
                    moduleName="personalia_avatar"
                    uploadedFileName={personForm.avatarFileName}
                    onUploaded={(f) => updateForm({ avatarFileId: f.fileId, avatarFileName: f.fileName })}
                  />
                </div>
              )}

              {formStep === 2 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-semibold mb-1">Nama Sekolah / Perguruan Tinggi *</label>
                      <input required value={personForm.schoolName} onChange={(e) => updateForm({ schoolName: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Jenjang &amp; Kelas</label>
                      <input value={personForm.gradeClass} onChange={(e) => updateForm({ gradeClass: e.target.value })} placeholder="Misal: XI / Semester 3" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">NPSN</label>
                      <input value={personForm.npsn} onChange={(e) => updateForm({ npsn: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">NISN</label>
                      <input value={personForm.nisn} onChange={(e) => updateForm({ nisn: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Provinsi Penugasan DPBI</label>
                      <select
                        value={personForm.assignmentProvinceCode}
                        onChange={(e) => updateForm({ assignmentProvinceCode: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      >
                        {INDONESIA_PROVINCES.map((pr) => (
                          <option key={pr.code} value={pr.code}>{pr.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-end pb-1.5">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={manualLocation}
                          onChange={(e) => setManualLocation(e.target.checked)}
                        />
                        <span>Ketik manual jika daerah belum ada di daftar</span>
                      </label>
                    </div>
                  </div>

                  {!manualLocation && cascadeRegencies.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-semibold mb-1">Kabupaten / Kota (Domisili)</label>
                        <select
                          value={personForm.regencyCode}
                          onChange={(e) => {
                            const code = e.target.value;
                            const found = cascadeRegencies.find((r) => r.code === code);
                            setSelectedDistrictCode('');
                            updateForm({ regencyCode: code, regency: found?.name || '', district: '', village: '' });
                          }}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        >
                          <option value="">Pilih Kab/Kota...</option>
                          {cascadeRegencies.map((r) => (
                            <option key={r.code} value={r.code}>{r.name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Kecamatan</label>
                        <select
                          value={selectedDistrictCode}
                          onChange={(e) => {
                            const code = e.target.value;
                            setSelectedDistrictCode(code);
                            const found = cascadeDistricts.find((d) => d.code === code);
                            updateForm({ district: found?.name || '', village: '' });
                          }}
                          disabled={cascadeDistricts.length === 0}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-60"
                        >
                          <option value="">{cascadeDistricts.length > 0 ? 'Pilih Kecamatan...' : 'Isi manual / belum tersedia'}</option>
                          {cascadeDistricts.map((d) => (
                            <option key={d.code} value={d.code}>{d.name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Desa / Kelurahan</label>
                        <select
                          value={personForm.village}
                          onChange={(e) => updateForm({ village: e.target.value })}
                          disabled={cascadeVillages.length === 0}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-60"
                        >
                          <option value="">{cascadeVillages.length > 0 ? 'Pilih Kelurahan/Desa...' : 'Isi manual / belum tersedia'}</option>
                          {cascadeVillages.map((v) => (
                            <option key={v.code} value={v.name}>{v.name}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-semibold mb-1">Kabupaten / Kota</label>
                        <input value={personForm.regency} onChange={(e) => updateForm({ regency: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Kecamatan</label>
                        <input value={personForm.district} onChange={(e) => updateForm({ district: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Desa / Kelurahan</label>
                        <input value={personForm.village} onChange={(e) => updateForm({ village: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block font-semibold mb-1">Alamat Domisili Lengkap</label>
                    <input value={personForm.fullAddress} onChange={(e) => updateForm({ fullAddress: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  </div>
                </div>
              )}

              {formStep === 3 && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-semibold mb-1">Nama Orang Tua / Wali</label>
                      <input value={personForm.guardianName} onChange={(e) => updateForm({ guardianName: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Nomor Kontak Wali</label>
                      <input value={personForm.guardianPhone} onChange={(e) => updateForm({ guardianPhone: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Minat Budaya &amp; Keahlian</label>
                      <input value={personForm.culturalInterests} onChange={(e) => updateForm({ culturalInterests: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Pengalaman Organisasi</label>
                      <input value={personForm.orgExperience} onChange={(e) => updateForm({ orgExperience: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                  </div>

                  <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <FileText className="w-4 h-4 text-[#0284C7]" /> Dokumen Persyaratan Peran ({ROLE_LABELS[personForm.roleCode]})
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Pilih unggah berkas satu per satu atau lampirkan satu tautan Folder Google Drive yang berisi seluruh berkas persyaratan.
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-[#0284C7] font-semibold">
                        {hasCompleteDriveFolder ? 'Folder Drive Terlampir' : `${reqCompletedCount} / ${activeRoleReqs.length} terlampir`}
                      </span>
                    </div>

                    <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => setDocUploadMode('per_item')}
                        className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                          docUploadMode === 'per_item'
                            ? 'bg-white dark:bg-slate-900 text-[#0284C7] shadow-xs'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Unggah Per Dokumen ({activeRoleReqs.length} Item)
                      </button>
                      <button
                        type="button"
                        onClick={() => setDocUploadMode('single_folder')}
                        className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                          docUploadMode === 'single_folder'
                            ? 'bg-white dark:bg-slate-900 text-[#0284C7] shadow-xs'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Satu Tautan Folder Google Drive
                      </button>
                    </div>

                    {docUploadMode === 'single_folder' && (() => {
                      const folderKey = 'folder_berkas_lengkap';
                      const attachedFolder = stagedDocs[folderKey];
                      const folderDraft = driveDrafts[folderKey] || {
                        url: attachedFolder?.driveUrl || '',
                        confirmed: Boolean(attachedFolder?.driveAccessConfirmed),
                      };
                      return (
                        <div className="rounded-xl border border-sky-200 dark:border-sky-800/80 p-4 space-y-3 bg-sky-50/50 dark:bg-sky-950/20">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                <Link2 className="w-4 h-4 text-[#0284C7]" /> Tautan Folder Berkas Lengkap (Google Drive)
                              </p>
                              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                                Pastikan seluruh dokumen wajib ({activeRoleReqs.filter((r) => r.isRequired).map((r) => r.label).join(', ') || 'dokumen peran'}) telah tersusun rapi di dalam satu folder Google Drive.
                              </p>
                            </div>
                            {attachedFolder ? (
                              <StatusIndicator status="terverifikasi" customLabel="Folder Drive Terpasang" />
                            ) : (
                              <StatusIndicator status="menunggu_verifikasi" customLabel="Belum Dilampirkan" />
                            )}
                          </div>
                          <div>
                            <label htmlFor="pers-drive-folder" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                              URL Folder Google Drive (HTTPS resmi drive.google.com)
                            </label>
                            <input
                              id="pers-drive-folder"
                              type="url"
                              value={folderDraft.url}
                              onChange={(e) =>
                                setDriveDrafts((prev) => ({
                                  ...prev,
                                  [folderKey]: { ...folderDraft, url: e.target.value },
                                }))
                              }
                              placeholder="https://drive.google.com/drive/folders/..."
                              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                            />
                          </div>
                          <label className="flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={folderDraft.confirmed}
                              onChange={(e) =>
                                setDriveDrafts((prev) => ({
                                  ...prev,
                                  [folderKey]: { ...folderDraft, confirmed: e.target.checked },
                                }))
                              }
                              className="mt-0.5"
                            />
                            <span>
                              Saya memastikan pengaturan berbagi Folder Google Drive sudah dibuka (&quot;Siapa saja yang memiliki link dapat melihat&quot; / dibagikan kepada pemeriksa DPBI).
                            </span>
                          </label>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const trimmedUrl = folderDraft.url.trim();
                                try {
                                  const parsed = new URL(trimmedUrl);
                                  if (parsed.protocol !== 'https:' || !['drive.google.com', 'docs.google.com'].includes(parsed.hostname.toLowerCase())) {
                                    notify('Gunakan tautan HTTPS resmi Google Drive (drive.google.com / docs.google.com).', 'error');
                                    return;
                                  }
                                } catch {
                                  notify('Format URL Folder Google Drive tidak valid.', 'error');
                                  return;
                                }
                                if (!folderDraft.confirmed) {
                                  notify('Centang konfirmasi izin akses Folder Google Drive terlebih dahulu.', 'error');
                                  return;
                                }
                                setFormDirty(true);
                                setStagedDocs((prev) => ({
                                  ...prev,
                                  [folderKey]: {
                                    docKey: folderKey,
                                    label: 'Folder Berkas Persyaratan Lengkap (Google Drive)',
                                    sourceType: 'drive',
                                    driveUrl: trimmedUrl,
                                    driveAccessConfirmed: true,
                                  },
                                }));
                                notify('Tautan Folder Google Drive berkas lengkap berhasil disiapkan.', 'success');
                              }}
                              className="px-3.5 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
                            >
                              Pasang Folder Google Drive
                            </button>
                            {attachedFolder?.driveUrl && (
                              <a
                                href={attachedFolder.driveUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline"
                              >
                                <ExternalLink className="w-3.5 h-3.5" /> Buka Tautan Terpasang
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {docUploadMode === 'per_item' && activeRoleReqs.map((reqDoc) => {
                      const attached = stagedDocs[reqDoc.docKey];
                      const driveDraft = driveDrafts[reqDoc.docKey] || { url: attached?.driveUrl || '', confirmed: Boolean(attached?.driveAccessConfirmed) };
                      return (
                        <div key={reqDoc.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-white/60 dark:bg-slate-900/40">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-bold text-slate-900 dark:text-white">
                                {reqDoc.label}{' '}
                                {reqDoc.isRequired ? (
                                  <span className="text-rose-600">* Wajib</span>
                                ) : (
                                  <span className="text-slate-400 font-normal">(Opsional)</span>
                                )}
                              </p>
                              <p className="text-[11px] text-slate-500">{reqDoc.description} · Format: {reqDoc.allowedFormats}</p>
                            </div>
                            {attached ? (
                              <StatusIndicator
                                status="terverifikasi"
                                customLabel={attached.sourceType === 'drive' ? 'Tautan Drive Terpasang' : attached.fileName || 'File Terunggah'}
                              />
                            ) : (
                              <StatusIndicator status="menunggu_verifikasi" customLabel="Belum Dilampirkan" />
                            )}
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                            <FileDropzone
                              label="Unggah Berkas Langsung"
                              accept=".pdf,image/png,image/jpeg,image/webp"
                              moduleName="personalia_docs"
                              uploadedFileName={attached?.sourceType === 'file' ? attached.fileName : undefined}
                              onUploaded={(f) => {
                                setFormDirty(true);
                                setStagedDocs((prev) => ({
                                  ...prev,
                                  [reqDoc.docKey]: {
                                    docKey: reqDoc.docKey,
                                    label: reqDoc.label,
                                    sourceType: 'file',
                                    fileId: f.fileId,
                                    fileName: f.fileName,
                                  },
                                }));
                              }}
                            />

                            {reqDoc.allowDriveLink && (
                              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2 bg-slate-50/70 dark:bg-slate-950/40">
                                <label className="block font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                                  <Link2 className="w-3.5 h-3.5 text-[#0284C7]" /> Atau Tautan Google Drive
                                </label>
                                <input
                                  type="url"
                                  value={driveDraft.url}
                                  onChange={(e) =>
                                    setDriveDrafts((prev) => ({
                                      ...prev,
                                      [reqDoc.docKey]: { ...driveDraft, url: e.target.value },
                                    }))
                                  }
                                  placeholder="https://drive.google.com/file/d/..."
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                                />
                                <label className="flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-300 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={driveDraft.confirmed}
                                    onChange={(e) =>
                                      setDriveDrafts((prev) => ({
                                        ...prev,
                                        [reqDoc.docKey]: { ...driveDraft, confirmed: e.target.checked },
                                      }))
                                    }
                                    className="mt-0.5"
                                  />
                                  <span>
                                    Saya memastikan pengaturan berbagi Google Drive sudah dibuka (&quot;Siapa saja yang memiliki link dapat melihat&quot;).
                                  </span>
                                </label>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!driveDraft.url.trim()) {
                                      notify('Masukkan URL Google Drive terlebih dahulu.', 'error');
                                      return;
                                    }
                                    if (!driveDraft.confirmed) {
                                      notify('Centang konfirmasi izin berbagi Google Drive terlebih dahulu.', 'error');
                                      return;
                                    }
                                    setFormDirty(true);
                                    setStagedDocs((prev) => ({
                                      ...prev,
                                      [reqDoc.docKey]: {
                                        docKey: reqDoc.docKey,
                                        label: reqDoc.label,
                                        sourceType: 'drive',
                                        driveUrl: driveDraft.url.trim(),
                                        driveAccessConfirmed: true,
                                      },
                                    }));
                                    notify(`Tautan Google Drive untuk "${reqDoc.label}" disiapkan.`, 'info');
                                  }}
                                  className="px-3 py-1 rounded-lg bg-[#0284C7] text-white text-[11px] font-semibold"
                                >
                                  Pasang Tautan Drive
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    <div className="flex flex-wrap gap-4 pt-2">
                      {(['pasFoto', 'kartuPelajar', 'suratSekolah', 'izinWali', 'suratKesediaan'] as const).map((k) => (
                        <label key={k} className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(personForm.docsChecklist[k])}
                            onChange={(e) => updateForm({ docsChecklist: { ...personForm.docsChecklist, [k]: e.target.checked } })}
                          />
                          <span>{k}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={attemptCloseForm}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Batal
                </button>
                <div className="flex items-center gap-2">
                  {formStep > 1 && (
                    <button
                      type="button"
                      onClick={() => setFormStep((prev) => (prev === 3 ? 2 : 1))}
                      className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                    >
                      Sebelumnya
                    </button>
                  )}
                  {formStep < 3 ? (
                    <button
                      type="button"
                      onClick={() => setFormStep((prev) => (prev === 1 ? 2 : 3))}
                      className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold"
                    >
                      Lanjut
                    </button>
                  ) : (
                    <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-60">
                      <Save className="w-4 h-4" />
                      <span>{saving ? 'Menyimpan...' : formMode === 'edit' ? 'Simpan Perubahan' : 'Simpan Data Induk'}</span>
                    </button>
                  )}
                </div>
              </div>
            </form>
          </GlassCard>

          <GlassCard className="p-5 space-y-4 lg:sticky lg:top-6 text-xs">
            <p className="font-bold text-sm text-slate-900 dark:text-white">Ringkasan Profil</p>
            <div className="flex items-center gap-3">
              {personForm.avatarFileId ? (
                <img
                  src={apiUrl(`/api/files/${personForm.avatarFileId}/preview`)}
                  alt="Preview avatar"
                  className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-[#0284C7]/10 text-[#0284C7] font-bold text-base flex items-center justify-center">
                  {(personForm.fullName || 'DP').slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="font-bold text-slate-900 dark:text-white truncate">{personForm.fullName || 'Nama Lengkap Baru'}</p>
                <p className="text-slate-500 truncate">{ROLE_LABELS[personForm.roleCode]}</p>
              </div>
            </div>
            <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
              <p><span className="text-slate-400">Email:</span> {personForm.email || '—'}</p>
              <p><span className="text-slate-400">Provinsi:</span> {activeProvinceName}</p>
              <p><span className="text-slate-400">Sekolah:</span> {personForm.schoolName || '—'}</p>
              <p><span className="text-slate-400">Bidang:</span> {personForm.bidang || '—'}</p>
              <p><span className="text-slate-400">Dokumen Peran:</span> {reqCompletedCount} / {activeRoleReqs.length} terlampir</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 text-[11px] text-slate-500 leading-relaxed">
              Pastikan email dan provinsi sesuai karena data tersebut menjadi referensi akses akun dan pemetaan wilayah nasional.
            </div>
          </GlassCard>
        </div>

        <ConfirmDialog
          open={confirmDiscardOpen}
          title="Buang Perubahan Belum Disimpan?"
          message="Anda memiliki perubahan formulir yang belum disimpan. Yakin ingin menutup formulir?"
          confirmLabel="Ya, Tutup Formulir"
          danger
          onConfirm={() => {
            setConfirmDiscardOpen(false);
            setFormDirty(false);
            setFormMode(null);
            navigate('/personalia');
          }}
          onCancel={() => setConfirmDiscardOpen(false)}
        />
      </div>
    );
  }

  if (selected) {
    return (
      <div className="max-w-5xl mx-auto space-y-5">
        <PageShellHeader
          backLabel="Kembali ke Direktori Personalia"
          onBack={() => {
            setSelected(null);
            navigate('/personalia');
          }}
          breadcrumbs={[
            { label: 'Personalia', onClick: () => { setSelected(null); navigate('/personalia'); } },
            { label: selected.memberNumber || selected.referenceNumber },
          ]}
          title={selected.fullName}
          description={`${selected.positionTitle} · ${selected.provinceName} · Kelengkapan ${selected.completenessScore}%`}
          actions={
            <>
              <button
                type="button"
                onClick={() =>
                  setPrintConfig({
                    template: 'arsip',
                    documentNumber: selected.referenceNumber || selected.memberNumber,
                    title: `Ringkasan Profil Personel — ${selected.fullName}`,
                    subtitle: `${selected.positionTitle} · ${selected.batchName}`,
                    issuedDate: new Date().toISOString().slice(0, 10),
                    metadata: [
                      { label: 'Nomor Anggota', value: selected.memberNumber || '—' },
                      { label: 'Provinsi Domisili', value: selected.provinceName },
                      { label: 'Provinsi Penugasan', value: selected.assignmentProvinceName || selected.provinceName },
                      { label: 'Sekolah', value: selected.schoolName || '—' },
                      { label: 'Status Verifikasi', value: selected.verificationStatus.replace(/_/g, ' ') },
                      { label: 'Kelengkapan', value: `${selected.completenessScore}%` },
                    ],
                    sections: [
                      {
                        heading: 'Identitas & Bidang Tugas',
                        body: `Jabatan: ${selected.positionTitle}\nBidang: ${selected.bidang || 'Umum'}\nAngkatan: ${selected.batchName}\nMinat Budaya: ${selected.culturalInterests || '—'}`,
                      },
                      {
                        heading: 'Pendidikan & Pengalaman',
                        body: `Sekolah: ${selected.schoolName || '—'} (${selected.educationLevel} Kelas ${selected.gradeClass})\nKabupaten/Kota: ${selected.regency || '—'}\nPengalaman Organisasi: ${selected.orgExperience || '—'}`,
                      },
                    ],
                    signatoryName: user?.fullName || 'Sekretariat Nasional DPBI',
                    signatoryRole: user?.roleLabel || 'Pengurus DPBI',
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] text-xs font-semibold"
              >
                <Printer className="w-3.5 h-3.5 text-[#0284C7]" /> Cetak Ringkasan A4
              </button>
              {can('personalia', 'edit') && (
                <button
                  type="button"
                  onClick={() => {
                    const target = selected;
                    setSelected(null);
                    openEditForm(target, true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Ubah Data Profil
                </button>
              )}
            </>
          }
        />

        <GlassCard className="p-6 space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3.5">
              {selected.avatarFileId ? (
                <img
                  src={apiUrl(`/api/files/${selected.avatarFileId}/preview`)}
                  alt={`Foto profil ${selected.fullName}`}
                  className="w-16 h-16 rounded-2xl object-cover border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <div className="w-16 h-16 rounded-2xl bg-[#0284C7]/10 text-[#0284C7] font-bold text-xl flex items-center justify-center">
                  {selected.fullName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div>
                <p className="text-base font-bold text-slate-900 dark:text-white">{selected.fullName}</p>
                <p className="text-slate-500">{selected.positionTitle} · {selected.provinceName}</p>
                <div className="mt-1">
                  <StatusIndicator status={selected.verificationStatus} />
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl">
            {(
              [
                ['identitas', 'Identitas'],
                ['pendidikan', 'Pendidikan'],
                ['domisili', 'Domisili & Wali'],
                ['penugasan', 'Jabatan & Masa Tugas'],
                ['dokumen', 'Dokumen & Verifikasi'],
                ['riwayat', 'Riwayat Kegiatan & Organisasi'],
              ] as [DetailTab, string][]
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setDetailTab(k)}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap ${
                  detailTab === k ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {detailTab === 'identitas' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <p><span className="text-slate-500">Nama Panggilan:</span> {selected.nickname || '—'}</p>
                <p><span className="text-slate-500">Tempat, Tanggal Lahir:</span> {selected.birthPlace}, {selected.birthDate}</p>
                <p><span className="text-slate-500">Jenis Kelamin:</span> {selected.gender || '—'}</p>
                <p><span className="text-slate-500">Email Resmi:</span> {selected.email}</p>
                <p><span className="text-slate-500">Nomor Telepon:</span> {selected.phone}</p>
              </div>
              <div className="space-y-2">
                <p><span className="text-slate-500">Minat Budaya:</span> {selected.culturalInterests || '—'}</p>
                <p><span className="text-slate-500">Minat Kegiatan:</span> {selected.activityInterests || '—'}</p>
                <p><span className="text-slate-500">Keahlian:</span> {selected.skills || '—'}</p>
              </div>
            </div>
          )}

          {detailTab === 'pendidikan' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <p><span className="text-slate-500">Asal Sekolah:</span> {selected.schoolName || '—'}</p>
                <p><span className="text-slate-500">Jenjang / Kelas:</span> {selected.educationLevel} · Kelas {selected.gradeClass}</p>
                <p><span className="text-slate-500">Jurusan / Peminatan:</span> {selected.major || '—'}</p>
              </div>
              <div className="space-y-2">
                <p><span className="text-slate-500">NPSN:</span> <span className="font-mono tabular-nums">{selected.npsn || '—'}</span></p>
                <p><span className="text-slate-500">NISN (Terbatas):</span> <span className="font-mono tabular-nums">{selected.nisn || '—'}</span></p>
                <p><span className="text-slate-500">Tahun Masuk / Lulus:</span> <span className="tabular-nums">{selected.entryYear} / {selected.expectedGradYear}</span></p>
              </div>
            </div>
          )}

          {detailTab === 'domisili' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <p className="font-bold text-slate-900 dark:text-white">Domisili & Wilayah</p>
                <p><span className="text-slate-500">Provinsi:</span> {selected.provinceName}</p>
                <p><span className="text-slate-500">Kabupaten / Kota:</span> {selected.regency || '—'}</p>
                <p><span className="text-slate-500">Kecamatan / Kelurahan:</span> {selected.district || '—'} / {selected.village || '—'}</p>
                <p><span className="text-slate-500">Alamat Lengkap (Terbatas):</span> {selected.fullAddress}</p>
              </div>
              <div className="space-y-2">
                <p className="font-bold text-slate-900 dark:text-white">Kontak Orang Tua / Wali (Terbatas)</p>
                <p><span className="text-slate-500">Nama Wali:</span> {selected.guardianName} ({selected.guardianRelation})</p>
                <p><span className="text-slate-500">Kontak Wali:</span> {selected.guardianPhone}</p>
              </div>
            </div>
          )}

          {detailTab === 'penugasan' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <p>
                  <span className="text-slate-500">{selected.codeKind === 'staff' ? 'Kode Staf / Pengurus:' : 'Nomor Anggota Duta:'}</span>{' '}
                  <span className="font-mono tabular-nums font-semibold">{selected.displayCode || selected.memberNumber || selected.staffCode || '—'}</span>
                  {selected.codeIsLegacy && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">Legacy</span>}
                </p>
                <p><span className="text-slate-500">Angkatan:</span> {selected.batchName}</p>
                <p><span className="text-slate-500">Jabatan:</span> {selected.positionTitle}</p>
                <p><span className="text-slate-500">Bidang:</span> {selected.bidang || 'Umum'}</p>
              </div>
              <div className="space-y-2">
                <p><span className="text-slate-500">Status Personel:</span> <StatusIndicator status={selected.personnelStatus} /></p>
                <p><span className="text-slate-500">Status Akun Portal:</span> <StatusIndicator status={selected.accountStatus || 'belum_punya_akun'} /></p>
                {selected.invitationStatus && (
                  <p>
                    <span className="text-slate-500">Status Undangan:</span>{' '}
                    <span className="font-semibold capitalize">{selected.invitationStatus.replace(/_/g, ' ')}</span>
                  </p>
                )}
                <p>
                  <span className="text-slate-500">Kelengkapan &amp; Verifikasi Dokumen:</span>{' '}
                  <StatusIndicator status={selected.verificationStatus} />{' '}
                  {typeof selected.requiredDocsCount === 'number' && selected.requiredDocsCount > 0 && (
                    <span className="ml-1 text-[11px] font-mono text-slate-500 tabular-nums">
                      ({selected.uploadedDocsCount ?? 0}/{selected.requiredDocsCount} berkas)
                    </span>
                  )}
                </p>
                <p><span className="text-slate-500">Tanggal Penetapan:</span> {selected.appointedAt || '—'}</p>
                <p><span className="text-slate-500">Masa Tugas:</span> {selected.termStartsAt || '—'} s/d {selected.termEndsAt || '—'}</p>
              </div>
            </div>
          )}

          {detailTab === 'dokumen' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <p className="flex items-center gap-1.5"><CheckSquare className="w-3.5 h-3.5 text-[#0284C7]" /> Pas Foto: {selected.docsChecklist.pasFoto ? 'Lengkap' : 'Belum'}</p>
                <p className="flex items-center gap-1.5"><CheckSquare className="w-3.5 h-3.5 text-[#0284C7]" /> Kartu Pelajar: {selected.docsChecklist.kartuPelajar ? 'Lengkap' : 'Belum'}</p>
                <p className="flex items-center gap-1.5"><CheckSquare className="w-3.5 h-3.5 text-[#0284C7]" /> Surat Rekomendasi Sekolah: {selected.docsChecklist.suratSekolah ? 'Lengkap' : 'Belum'}</p>
                <p className="flex items-center gap-1.5"><CheckSquare className="w-3.5 h-3.5 text-[#0284C7]" /> Surat Izin Orang Tua/Wali: {selected.docsChecklist.izinWali ? 'Lengkap' : 'Belum'}</p>
                <p className="flex items-center gap-1.5"><CheckSquare className="w-3.5 h-3.5 text-[#0284C7]" /> Surat Kesediaan Mengabdi: {selected.docsChecklist.suratKesediaan ? 'Lengkap' : 'Belum'}</p>
              </div>
              {detailDocs.requirements.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <p className="font-bold text-slate-900 dark:text-white">Berkas Persyaratan Peran ({ROLE_LABELS[selected.roleCode]})</p>
                  {detailDocs.requirements.map((reqItem) => {
                    const uploaded = detailDocs.documents.find((d) => d.docKey === reqItem.docKey);
                    const dDraft = driveDrafts[reqItem.docKey] || { url: uploaded?.driveUrl || '', confirmed: Boolean(uploaded?.driveAccessConfirmed) };
                    return (
                      <div key={reqItem.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">{reqItem.label} {reqItem.isRequired ? <span className="text-rose-600">*</span> : '(Opsional)'}</p>
                            <p className="text-[11px] text-slate-500">{reqItem.description}</p>
                          </div>
                          <StatusIndicator status={uploaded ? uploaded.verificationStatus : 'menunggu_verifikasi'} />
                        </div>
                        {uploaded && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-[11px]">
                            <div className="min-w-0 truncate">
                              {uploaded.sourceType === 'drive' && uploaded.driveUrl ? (
                                <a href={uploaded.driveUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline">
                                  <ExternalLink className="w-3.5 h-3.5" /> Buka Tautan Google Drive
                                </a>
                              ) : uploaded.fileId ? (
                                <a href={apiUrl(`/api/files/${uploaded.fileId}/preview`)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline">
                                  <FileText className="w-3.5 h-3.5" /> {uploaded.fileName || 'Lihat Berkas Terunggah'}
                                </a>
                              ) : null}
                            </div>
                            {can('personalia', 'review') && (
                              <div className="flex items-center gap-1.5">
                                <button type="button" onClick={() => handleVerifySingleDoc(selected.id, uploaded.id, 'terverifikasi')} className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold">Sah</button>
                                <button type="button" onClick={() => handleVerifySingleDoc(selected.id, uploaded.id, 'perlu_perbaikan')} className="px-2 py-1 rounded bg-amber-500 text-white font-semibold">Revisi</button>
                                <button type="button" onClick={() => handleVerifySingleDoc(selected.id, uploaded.id, 'tidak_valid')} className="px-2 py-1 rounded bg-rose-600 text-white font-semibold">Tolak</button>
                              </div>
                            )}
                          </div>
                        )}
                        {(user?.personnelId === selected.id || can('personalia', 'edit')) && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                            <FileDropzone
                              label={uploaded ? 'Ganti dengan File Baru' : 'Unggah File (PDF / Gambar)'}
                              accept=".pdf,image/png,image/jpeg,image/webp"
                              moduleName="personalia_docs"
                              onUploaded={(f) => handleUploadPersonnelDoc(selected.id, { docKey: reqItem.docKey, label: reqItem.label, sourceType: 'file', fileId: f.fileId, fileName: f.fileName })}
                            />
                            {reqItem.allowDriveLink && (
                              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5">
                                <input type="url" value={dDraft.url} onChange={(e) => setDriveDrafts((prev) => ({ ...prev, [reqItem.docKey]: { ...dDraft, url: e.target.value } }))} placeholder="https://drive.google.com/..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px]" />
                                <label className="flex items-start gap-1.5 text-[10px] text-amber-700 dark:text-amber-300 cursor-pointer">
                                  <input type="checkbox" checked={dDraft.confirmed} onChange={(e) => setDriveDrafts((prev) => ({ ...prev, [reqItem.docKey]: { ...dDraft, confirmed: e.target.checked } }))} className="mt-0.5" />
                                  <span>Link Drive terbuka untuk dilihat</span>
                                </label>
                                <button type="button" onClick={() => handleUploadPersonnelDoc(selected.id, { docKey: reqItem.docKey, label: reqItem.label, sourceType: 'drive', driveUrl: dDraft.url, driveAccessConfirmed: dDraft.confirmed })} className="px-2.5 py-1 rounded bg-[#0284C7] text-white text-[11px] font-semibold">Simpan Link Drive</button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {selected.verificationNote && (
                <p className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 text-slate-600 dark:text-slate-300">
                  <strong>Catatan Verifikasi Terakhir:</strong> {selected.verificationNote}
                </p>
              )}
              {can('personalia', 'review') && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <p className="font-bold text-slate-900 dark:text-white">Verifikasi Berkas & Status Profil</p>
                  <input type="text" value={verifyNote} onChange={(e) => setVerifyNote(e.target.value)} placeholder="Catatan pemeriksaan verifikasi..." className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs" />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => handleVerify(selected.id, 'terverifikasi')} className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-semibold">Tandai Terverifikasi</button>
                    <button type="button" onClick={() => handleVerify(selected.id, 'perlu_perbaikan')} className="px-3.5 py-2 rounded-xl bg-amber-500 text-white font-semibold">Perlu Perbaikan</button>
                    <button type="button" onClick={() => handleVerify(selected.id, 'tidak_valid')} className="px-3.5 py-2 rounded-xl bg-rose-600 text-white font-semibold">Tidak Valid</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {detailTab === 'riwayat' && (
            <div className="space-y-4">
              <div>
                <p className="font-bold text-slate-900 dark:text-white mb-1">Pengalaman Organisasi Tercatat</p>
                <p className="text-slate-600 dark:text-slate-300">{selected.orgExperience || 'Belum ada catatan pengalaman organisasi.'}</p>
              </div>
              {historyLoading ? (
                <LoadingSkeleton rows={3} />
              ) : history ? (
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white mb-1">Riwayat Proposal ({history.proposals.length})</p>
                    {history.proposals.length === 0 ? (
                      <p className="text-slate-500">Belum ada proposal yang diajukan.</p>
                    ) : (
                      <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                        {history.proposals.map((pr) => (
                          <div key={pr.id} className="py-1.5 flex items-center justify-between gap-2">
                            <span><span className="font-mono text-[#0284C7]">{pr.reference_number}</span> · {pr.title}</span>
                            <StatusIndicator status={pr.status} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white mb-1">Riwayat LKL ({history.lkl.length})</p>
                    {history.lkl.length === 0 ? (
                      <p className="text-slate-500">Belum ada LKL yang dikirim.</p>
                    ) : (
                      <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                        {history.lkl.map((l) => (
                          <div key={l.id} className="py-1.5 flex items-center justify-between gap-2">
                            <span><span className="font-mono text-[#0284C7]">{l.reference_number}</span> · {l.activity_name} ({l.participant_count} peserta)</span>
                            <StatusIndicator status={l.status} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white mb-1">Riwayat Jabatan &amp; Mutasi Organisasi ({history.positionHistory?.length ?? 0})</p>
                    {!history.positionHistory || history.positionHistory.length === 0 ? (
                      <p className="text-slate-500">Belum ada catatan mutasi jabatan organisasi.</p>
                    ) : (
                      <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                        {history.positionHistory.map((ph) => (
                          <div key={ph.id} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-semibold text-slate-900 dark:text-white">{ph.position_title} ({ph.bidang})</p>
                              <p className="text-[11px] text-slate-500">{ph.change_reason} · {ph.sk_number ? `SK: ${ph.sk_number} · ` : ''}oleh {ph.actor_name}</p>
                            </div>
                            <span className="text-[11px] text-slate-500 tabular-nums">
                              {formatTanggalIndonesia(ph.started_at)} – {ph.ended_at ? formatTanggalIndonesia(ph.ended_at) : 'Aktif'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white mb-1">
                      Sertifikat &amp; Piagam Terbit ({history.certificates?.length ?? 0})
                    </p>
                    {!history.certificates || history.certificates.length === 0 ? (
                      <p className="text-slate-500">Belum ada sertifikat atau piagam resmi yang tertaut ke personel ini.</p>
                    ) : (
                      <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                        {history.certificates.map((cert) => (
                          <div key={cert.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-semibold text-slate-900 dark:text-white">{cert.title}</p>
                              <p className="text-[11px] text-slate-500 font-mono">
                                {cert.documentNumber || cert.verificationId}
                                {cert.issuedDate ? ` · ${cert.issuedDate}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <StatusIndicator status={cert.status} />
                              <a
                                href={cert.verifyUrl || `/verify/${encodeURIComponent(cert.verificationId)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] text-[11px] font-semibold"
                              >
                                <ExternalLink className="w-3 h-3 text-[#0284C7]" />
                                <span>Verify</span>
                              </a>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </GlassCard>
        <A4PrintModal open={Boolean(printConfig)} config={printConfig} onClose={() => setPrintConfig(null)} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            {user?.role === 'duta' ? 'Profil & Kelengkapan Berkas Pribadi' : 'Personalia & Verifikasi Duta'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Data induk personel terpusat dengan pemisahan identitas, pendidikan, domisili, riwayat kegiatan, dan kontrol akses privasi.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {can('personalia', 'edit') && user?.role !== 'duta' && (
            <button
              type="button"
              disabled={reconciling}
              onClick={() => void handleReconcileAccounts()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#0284C7] ${reconciling ? 'animate-spin' : ''}`} />
              {reconciling ? 'Menyinkronkan...' : 'Sinkronkan Akun'}
            </button>
          )}
          {can('personalia', 'export') && (
            <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold">
              <Download className="w-3.5 h-3.5" /> Ekspor CSV
            </button>
          )}
          {can('personalia', 'create') && user?.role !== 'duta' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setTab('permintaan');
                  setReqOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
              >
                <UserCheck className="w-4 h-4 text-[#0284C7]" /> Ajukan Akun Duta
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('impor');
                  navigate('/personalia/import');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#0284C7]" /> Impor Excel
              </button>
              <button type="button" onClick={() => openCreateForm(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold">
                <Plus className="w-4 h-4" /> Tambah Personel
              </button>
            </>
          )}
        </div>
      </div>

      {/* Segmented Tabs */}
      {user?.role !== 'duta' ? (
        <div className="inline-flex flex-wrap p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
          <button type="button" onClick={() => setTab('direktori')} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${tab === 'direktori' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}>
            Daftar Personel ({personnel.length})
          </button>
          <button type="button" onClick={() => setTab('pusat_dokumen')} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${tab === 'pusat_dokumen' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}>
            Pusat Dokumen Personalia
          </button>
          <button type="button" onClick={() => setTab('permintaan')} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${tab === 'permintaan' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}>
            Permintaan Akun Duta ({requests.length})
          </button>
          <button type="button" onClick={() => setTab('undangan')} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${tab === 'undangan' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}>
            Undangan Akun ({invitations.length})
          </button>
          <button type="button" onClick={() => setTab('koreksi')} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${tab === 'koreksi' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}>
            Koreksi Data ({corrections.length})
          </button>
          {can('personalia', 'create') && (
            <button type="button" onClick={() => setTab('impor')} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${tab === 'impor' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}>
              Impor CSV/XLSX &amp; Rollback
            </button>
          )}
          {isNationalAdmin && (
            <button type="button" onClick={() => setTab('syarat_dokumen')} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${tab === 'syarat_dokumen' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}>
              Persyaratan Dokumen Role
            </button>
          )}
        </div>
      ) : (
        <div className="inline-flex flex-wrap p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
          <button type="button" onClick={() => setTab('direktori')} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${tab === 'direktori' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}>
            Profil Pribadi
          </button>
          <button type="button" onClick={() => setTab('koreksi')} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${tab === 'koreksi' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}>
            Permintaan Koreksi Data ({corrections.length})
          </button>
        </div>
      )}

      {tab === 'direktori' && (
        <GlassCard className="p-5 space-y-4">
          {confirmArchive && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-amber-900 dark:text-amber-200">
                  Arsipkan Data Personel: {confirmArchive.fullName}
                </p>
                <button type="button" onClick={() => setConfirmArchive(null)} className="text-slate-500 hover:underline">Batal</button>
              </div>
              <p className="text-slate-600 dark:text-slate-300">
                Data yang diarsipkan akan disembunyikan dari direktori operasional harian namun seluruh riwayat proposal, LKL, dan evaluasinya tetap terjaga dan dapat dipulihkan sewaktu-waktu.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={confirmArchive.reason}
                  onChange={(e) => setConfirmArchive({ ...confirmArchive, reason: e.target.value })}
                  placeholder="Alasan pengarsipan (misal: Selesai masa tugas / pindah domisili)"
                  className="flex-1 min-w-[220px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <button type="button" onClick={handleArchivePerson} className="px-4 py-2 rounded-xl bg-amber-600 text-white font-semibold">
                  Ya, Arsipkan Personel
                </button>
              </div>
            </div>
          )}
          {user?.role !== 'duta' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama, email, kode DPBI/STAF, atau sekolah..."
                  className="flex-1 min-w-[220px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm"
                />
                <select
                  value={provFilter}
                  onChange={(e) => setProvFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="">Semua 38 Provinsi</option>
                  {INDONESIA_PROVINCES.map((pr) => (
                    <option key={pr.code} value={pr.code}>{pr.name}</option>
                  ))}
                </select>
                <select
                  value={batchFilter}
                  onChange={(e) => setBatchFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="">Semua Angkatan</option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="">Semua Peran</option>
                  {(['duta', 'koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'penanggung_jawab', 'wakil_super_admin', 'super_admin', 'alumni'] as RoleCode[]).map((rc) => (
                    <option key={rc} value={rc}>{ROLE_LABELS[rc]}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={bidangFilter}
                  onChange={(e) => setBidangFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="">Semua Bidang</option>
                  {OFFICIAL_BIDANGS.map((bd) => (
                    <option key={bd.id} value={bd.id}>{bd.label}</option>
                  ))}
                </select>
                <select
                  value={accountStatusFilter}
                  onChange={(e) => setAccountStatusFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="">Semua Status Akun</option>
                  <option value="aktif">Akun Aktif</option>
                  <option value="belum_diundang">Belum Diundang</option>
                  <option value="undangan_terkirim">Undangan Terkirim</option>
                  <option value="aktivasi_dibuka">Aktivasi Dibuka</option>
                  <option value="menunggu_persetujuan">Menunggu Persetujuan</option>
                  <option value="undangan_kedaluwarsa">Undangan Kedaluwarsa</option>
                  <option value="nonaktif">Akun Nonaktif</option>
                </select>
                <select
                  value={verifFilter}
                  onChange={(e) => setVerifFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="">Semua Status Dokumen</option>
                  <option value="terverifikasi">Terverifikasi</option>
                  <option value="menunggu_verifikasi">Menunggu Verifikasi</option>
                  <option value="perlu_perbaikan">Perlu Perbaikan</option>
                  <option value="belum_lengkap">Belum Lengkap</option>
                  <option value="tidak_valid">Tidak Valid</option>
                </select>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="name_asc">Urut: Nama A–Z</option>
                  <option value="name_desc">Urut: Nama Z–A</option>
                  <option value="code_asc">Urut: Kode ID</option>
                  <option value="completeness_desc">Urut: Kelengkapan Tertinggi</option>
                </select>
                <select
                  value={groupBy}
                  onChange={(e) => {
                    const next = e.target.value as typeof groupBy;
                    setGroupBy(next);
                    if (next !== 'none') setDirectoryViewMode('flat');
                  }}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="none">Tanpa Pengelompokan</option>
                  <option value="province">Kelompok: Provinsi</option>
                  <option value="batch">Kelompok: Angkatan</option>
                  <option value="role">Kelompok: Peran</option>
                </select>
                <div className="inline-flex p-0.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setDirectoryViewMode('hierarchy')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold ${
                      directoryViewMode === 'hierarchy' ? 'bg-[#0284C7] text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <FolderTree className="w-3.5 h-3.5" /> Hierarki Angkatan
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirectoryViewMode('flat')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold ${
                      directoryViewMode === 'flat' ? 'bg-[#0284C7] text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" /> Daftar Datar
                  </button>
                </div>
                {['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'koordinator_wilayah'].includes(user?.role || '') && (
                  <label className="inline-flex items-center gap-1.5 font-semibold text-slate-600 dark:text-slate-300 cursor-pointer px-2 py-1">
                    <input
                      type="checkbox"
                      checked={includeArchived}
                      onChange={(e) => {
                        setIncludeArchived(e.target.checked);
                        setPage(1);
                      }}
                    />
                    <span>Tampilkan Arsip</span>
                  </label>
                )}
              </div>
            </div>
          )}

          {filtered.length === 0 ? (
            <EmptyState
              variant="search"
              title="Belum ada data personel"
              description="Sesuaikan filter pencarian atau tambahkan data personel baru."
            />
          ) : (() => {
            const renderPersonnelRows = (rows: PersonnelRecord[]) => (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-2.5 pr-4">Kode ID Anggota / Staf</th>
                        <th className="py-2.5 pr-4">Nama Lengkap</th>
                        <th className="py-2.5 pr-4">Provinsi &amp; Sekolah</th>
                        <th className="py-2.5 pr-4">Status Akun</th>
                        <th className="py-2.5 pr-4">Personel &amp; Dokumen</th>
                        <th className="py-2.5 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                      {rows.map((p) => (
                        <tr key={p.id} className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 ${p.archivedAt ? 'opacity-75' : ''}`}>
                          <td className="py-3 pr-4 font-mono tabular-nums">
                            <div className="space-y-1">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold ${
                                  p.codeKind === 'staff'
                                    ? 'bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300'
                                    : 'bg-sky-50 text-[#0284C7] dark:bg-sky-950/50 dark:text-sky-300'
                                }`}
                              >
                                {p.displayCode || p.memberNumber || p.staffCode || '—'}
                              </span>
                              <p className="font-sans text-[10px] text-slate-400">
                                {p.codeKindLabel || (p.codeKind === 'staff' ? 'Kode Staf' : 'ID Duta')}
                                {p.codeIsLegacy ? ' · Legacy' : ''}
                              </p>
                            </div>
                          </td>
                          <td className="py-3 pr-4">
                            <div className="flex items-center gap-2.5">
                              {p.avatarFileId ? (
                                <img
                                  src={apiUrl(`/api/files/${p.avatarFileId}/preview`)}
                                  alt={p.fullName}
                                  className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-lg bg-[#0284C7]/10 text-[#0284C7] font-bold text-[11px] flex items-center justify-center shrink-0">
                                  {p.fullName.slice(0, 2).toUpperCase()}
                                </div>
                              )}
                              <div>
                                <p className="font-semibold text-slate-900 dark:text-white">{p.fullName}</p>
                                <p className="text-[11px] text-slate-500">
                                  {p.positionTitle} · {p.batchName}
                                  {p.archivedAt ? ' · Diarsipkan' : ''}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 pr-4">
                            <p>{p.provinceName}</p>
                            <p className="text-[11px] text-slate-500">
                              {p.schoolName || 'Sekolah belum diisi'} · <span className="font-mono tabular-nums">{p.completenessScore}%</span>
                            </p>
                          </td>
                          <td className="py-3 pr-4">
                            <div className="space-y-1">
                              <StatusIndicator status={p.accountStatus || 'belum_diundang'} />
                              {p.invitationStatus && p.accountStatus !== 'aktif' && (
                                <p className="text-[10px] text-slate-400">Undangan: {p.invitationStatus.replace(/_/g, ' ')}</p>
                              )}
                            </div>
                          </td>
                          <td className="py-3 pr-4">
                            <div className="flex flex-col items-start gap-1">
                              <StatusIndicator status={p.archivedAt ? 'diarsipkan' : p.personnelStatus} />
                              <StatusIndicator status={p.verificationStatus} />
                              {typeof p.requiredDocsCount === 'number' && p.requiredDocsCount > 0 && (
                                <span className="text-[10px] text-slate-500 tabular-nums">
                                  Berkas: {p.uploadedDocsCount ?? 0}/{p.requiredDocsCount}
                                  {p.documentCompletenessStatus === 'belum_lengkap' ? ' (belum lengkap)' : ''}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                            {can('personalia', 'edit') && !p.archivedAt && (
                              <button
                                type="button"
                                onClick={() => openEditForm(p, true)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] text-xs font-semibold"
                              >
                                <Edit3 className="w-3.5 h-3.5" /> Ubah
                              </button>
                            )}
                            {can('personalia', 'edit') && !['duta', 'alumni'].includes(user?.role || '') && (
                              p.archivedAt ? (
                                <button
                                  type="button"
                                  onClick={() => setConfirmRestore({ id: p.id, fullName: p.fullName })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" /> Pulihkan
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmArchive({ id: p.id, fullName: p.fullName, reason: '' })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs font-semibold"
                                >
                                  <Archive className="w-3.5 h-3.5" /> Arsipkan
                                </button>
                              )
                            )}
                            {user?.role === 'super_admin' && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePerm({ id: p.id, fullName: p.fullName })}
                                aria-label={`Hapus permanen ${p.fullName}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-xs font-semibold"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setSelected(p);
                                setDetailTab('identitas');
                                setHistory(null);
                                navigate(`/personalia/${p.id}`);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-[#0284C7] hover:text-white text-xs font-semibold transition-colors"
                            >
                              <Eye className="w-3.5 h-3.5" /> Detail
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800">
                  {rows.map((p) => (
                    <div key={p.id} className={`py-3.5 space-y-2 text-xs ${p.archivedAt ? 'opacity-75' : ''}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          {(p.displayCode || p.memberNumber || p.staffCode) && (
                            <p className="font-mono text-[11px] text-[#0284C7] tabular-nums">
                              {p.displayCode || p.memberNumber || p.staffCode}
                            </p>
                          )}
                          <p className="text-sm font-bold text-slate-900 dark:text-white">{p.fullName}</p>
                          <p className="text-[11px] text-slate-500">
                            {p.positionTitle} · {p.provinceName}
                            {p.archivedAt ? ' · Diarsipkan' : ''}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <StatusIndicator status={p.accountStatus || 'belum_diundang'} />
                          <StatusIndicator status={p.archivedAt ? 'diarsipkan' : p.verificationStatus} />
                        </div>
                      </div>
                      <p className="text-slate-600 dark:text-slate-400">
                        {p.schoolName || 'Sekolah belum diisi'} · Kelengkapan <span className="font-mono tabular-nums font-semibold">{p.completenessScore}%</span>
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(p);
                            setDetailTab('identitas');
                            setHistory(null);
                          }}
                          className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold"
                        >
                          <Eye className="w-3.5 h-3.5" /> Detail Profil
                        </button>
                        {can('personalia', 'edit') && !p.archivedAt && (
                          <button
                            type="button"
                            onClick={() => openEditForm(p)}
                            className="min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Ubah
                          </button>
                        )}
                        {can('personalia', 'edit') && !['duta', 'alumni'].includes(user?.role || '') && (
                          p.archivedAt ? (
                            <button
                              type="button"
                              onClick={() => setConfirmRestore({ id: p.id, fullName: p.fullName })}
                              className="min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Pulihkan
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmArchive({ id: p.id, fullName: p.fullName, reason: '' })}
                              className="min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-semibold"
                            >
                              <Archive className="w-3.5 h-3.5" /> Arsipkan
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            );

            if (directoryViewMode === 'flat' || user?.role === 'duta') {
              return (
                <>
                  {renderPersonnelRows(paged)}
                  <Pagination page={page} totalItems={filtered.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
                </>
              );
            }

            const toggleSection = (key: string) =>
              setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));

            const dutaRecords = filtered.filter((p) => p.roleCode === 'duta' || p.roleCode === 'alumni');
            const nonDutaRecords = filtered.filter((p) => p.roleCode !== 'duta' && p.roleCode !== 'alumni');

            const batchMap = new Map<string, PersonnelRecord[]>();
            for (const p of dutaRecords) {
              const key = p.batchId || 'tanpa-angkatan';
              const list = batchMap.get(key) || [];
              list.push(p);
              batchMap.set(key, list);
            }
            const orderedBatchEntries = Array.from(batchMap.entries()).sort((a, b) => {
              const ba = batches.find((x) => x.id === a[0])?.batchNumber ?? -1;
              const bb = batches.find((x) => x.id === b[0])?.batchNumber ?? -1;
              return bb - ba;
            });

            return (
              <div className="space-y-4">
                {dutaRecords.length > 0 && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleSection('group-duta')}
                      className="w-full px-4 py-3 bg-sky-50/70 dark:bg-sky-950/30 flex items-center justify-between gap-2 text-left text-xs font-bold text-slate-900 dark:text-white"
                    >
                      <span className="inline-flex items-center gap-2">
                        {collapsedSections['group-duta'] ? <ChevronRight className="w-4 h-4 text-[#0284C7]" /> : <ChevronDown className="w-4 h-4 text-[#0284C7]" />}
                        <span>Duta Pelajar &amp; Alumni Berdasarkan Angkatan ({dutaRecords.length} Personel)</span>
                      </span>
                      <span className="text-[11px] font-normal text-slate-500">{orderedBatchEntries.length} Angkatan</span>
                    </button>
                    {!collapsedSections['group-duta'] && (
                      <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                        {orderedBatchEntries.map(([bId, rows]) => {
                          const meta = batches.find((x) => x.id === bId);
                          const secKey = `batch-${bId}`;
                          const isCollapsed = Boolean(collapsedSections[secKey]);
                          return (
                            <div key={bId}>
                              <button
                                type="button"
                                onClick={() => toggleSection(secKey)}
                                className="w-full px-4 py-2.5 bg-slate-50/70 dark:bg-slate-900/50 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 flex items-center justify-between gap-2 text-left text-xs font-semibold text-slate-800 dark:text-slate-200"
                              >
                                <span className="inline-flex items-center gap-2">
                                  {isCollapsed ? <ChevronRight className="w-3.5 h-3.5 text-[#0284C7]" /> : <ChevronDown className="w-3.5 h-3.5 text-[#0284C7]" />}
                                  <span>{meta ? `Angkatan ${meta.batchNumber} — ${meta.name}` : rows[0]?.batchName || bId}</span>
                                  {meta?.status && <StatusIndicator status={meta.status} />}
                                </span>
                                <span className="font-mono text-[11px] text-[#0284C7] font-bold">{rows.length} Duta</span>
                              </button>
                              {!isCollapsed && <div className="p-3 sm:p-4">{renderPersonnelRows(rows)}</div>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {nonDutaRecords.length > 0 && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleSection('group-nonduta')}
                      className="w-full px-4 py-3 bg-violet-50/70 dark:bg-violet-950/30 flex items-center justify-between gap-2 text-left text-xs font-bold text-slate-900 dark:text-white"
                    >
                      <span className="inline-flex items-center gap-2">
                        {collapsedSections['group-nonduta'] ? <ChevronRight className="w-4 h-4 text-violet-600" /> : <ChevronDown className="w-4 h-4 text-violet-600" />}
                        <span>Pengurus, Koordinator Wilayah &amp; Struktural Non-Duta ({nonDutaRecords.length} Personel)</span>
                      </span>
                      <span className="text-[11px] font-normal text-slate-500">Terpisah dari Angkatan Duta</span>
                    </button>
                    {!collapsedSections['group-nonduta'] && (
                      <div className="p-3 sm:p-4">{renderPersonnelRows(nonDutaRecords)}</div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </GlassCard>
      )}

      {tab === 'permintaan' && (
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/70 dark:border-sky-800/60 p-3.5 text-xs">
            <div className="space-y-1 flex-1 min-w-[240px]">
              <p className="font-bold text-slate-900 dark:text-white">
                Jalur 1 Onboarding Duta (Korwil → Verifikasi Sekretariat/Nasional → Undangan Aktivasi)
              </p>
              <p className="text-slate-600 dark:text-slate-300">
                Pengurus &amp; Admin juga dapat menerbitkan akun secara langsung melalui <strong>Jalur 2 (Tab Undangan Akun)</strong>.
              </p>
            </div>
            {can('personalia', 'create') && (
              <button
                type="button"
                onClick={() => setReqOpen((v) => !v)}
                className="px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold shrink-0"
              >
                {reqOpen ? 'Tutup Formulir Pengajuan' : '+ Ajukan Akun Duta Baru'}
              </button>
            )}
          </div>

          {reqOpen && (
            <form onSubmit={handleCreateReq} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <p className="font-bold text-sm text-slate-900 dark:text-white">Ajukan Permintaan Akun Duta Baru (Jalur 1)</p>
                <button type="button" onClick={() => setReqOpen(false)} className="text-slate-500 hover:underline">Tutup</button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Nama Calon Duta *</label>
                  <input required value={newReq.fullName} onChange={(e) => setNewReq({ ...newReq, fullName: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Email *</label>
                  <input type="email" required value={newReq.email} onChange={(e) => setNewReq({ ...newReq, email: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Telepon / WhatsApp *</label>
                  <input required value={newReq.phone} onChange={(e) => setNewReq({ ...newReq, phone: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Provinsi *</label>
                  <select value={newReq.provinceCode} onChange={(e) => setNewReq({ ...newReq, provinceCode: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                    {INDONESIA_PROVINCES.map((pr) => <option key={pr.code} value={pr.code}>{pr.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Asal Sekolah *</label>
                  <input required value={newReq.schoolName} onChange={(e) => setNewReq({ ...newReq, schoolName: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">NPSN Sekolah &amp; Nama Wali</label>
                  <div className="grid grid-cols-2 gap-2">
                    <input value={newReq.schoolNpsn} onChange={(e) => setNewReq({ ...newReq, schoolNpsn: e.target.value })} placeholder="NPSN" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono" />
                    <input value={newReq.guardianName} onChange={(e) => setNewReq({ ...newReq, guardianName: e.target.value })} placeholder="Nama Wali" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-3 pt-1">
                {([['pasFoto', 'Pas Foto'], ['kartuPelajar', 'Kartu Pelajar'], ['suratSekolah', 'Surat Sekolah'], ['izinWali', 'Izin Orang Tua/Wali']] as const).map(([k, lbl]) => (
                  <label key={k} className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={Boolean(newReq.docsChecklist[k])} onChange={(e) => setNewReq({ ...newReq, docsChecklist: { ...newReq.docsChecklist, [k]: e.target.checked } })} />
                    <span>{lbl}</span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setReqOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold">Batal</button>
                <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Kirim Permintaan Akun</button>
              </div>
            </form>
          )}

          {reqDecisionModal && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!reqDecisionModal.note.trim()) {
                  notify('Alasan atau catatan pemeriksa wajib diisi.', 'error');
                  return;
                }
                const target = reqDecisionModal;
                setReqDecisionModal(null);
                await handleDecideReq(target.id, target.decision, target.note);
              }}
              className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <p className="font-bold text-slate-900 dark:text-white">
                  {reqDecisionModal.decision === 'perlu_revisi' ? 'Minta Revisi' : 'Tolak'} Permintaan Akun — {reqDecisionModal.fullName}
                </p>
                <button type="button" onClick={() => setReqDecisionModal(null)} className="text-slate-500 hover:underline">Batal</button>
              </div>
              <textarea
                rows={3}
                required
                value={reqDecisionModal.note}
                onChange={(e) => setReqDecisionModal({ ...reqDecisionModal, note: e.target.value })}
                placeholder="Tuliskan alasan/catatan perbaikan yang jelas untuk Koordinator Wilayah..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setReqDecisionModal(null)} className="px-4 py-2 rounded-xl border font-semibold">Batal</button>
                <button type="submit" className={`px-4 py-2 rounded-xl text-white font-semibold ${reqDecisionModal.decision === 'perlu_revisi' ? 'bg-amber-600' : 'bg-rose-600'}`}>
                  {reqDecisionModal.decision === 'perlu_revisi' ? 'Kembalikan untuk Revisi' : 'Tolak Permintaan'}
                </button>
              </div>
            </form>
          )}

          {resubmitReqModal && (
            <form onSubmit={handleResubmitReq} className="rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/20 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <p className="font-bold text-slate-900 dark:text-white">Perbaiki &amp; Ajukan Ulang — {resubmitReqModal.referenceNumber}</p>
                <button type="button" onClick={() => setResubmitReqModal(null)} className="text-slate-500 hover:underline">Batal</button>
              </div>
              {resubmitReqModal.decisionNote && (
                <p className="text-amber-800 dark:text-amber-200 font-semibold">Catatan Revisi: {resubmitReqModal.decisionNote}</p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input required value={resubmitForm.fullName} onChange={(e) => setResubmitForm({ ...resubmitForm, fullName: e.target.value })} placeholder="Nama Calon Duta *" className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                <input required value={resubmitForm.phone} onChange={(e) => setResubmitForm({ ...resubmitForm, phone: e.target.value })} placeholder="Telepon / WhatsApp *" className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                <input required value={resubmitForm.schoolName} onChange={(e) => setResubmitForm({ ...resubmitForm, schoolName: e.target.value })} placeholder="Asal Sekolah *" className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                <input value={resubmitForm.guardianName} onChange={(e) => setResubmitForm({ ...resubmitForm, guardianName: e.target.value })} placeholder="Nama Wali" className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setResubmitReqModal(null)} className="px-4 py-2 rounded-xl border font-semibold">Batal</button>
                <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Simpan &amp; Ajukan Ulang</button>
              </div>
            </form>
          )}

          {issuedToken && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 p-4 text-xs">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">Token Undangan Satu Kali Pakai Diterbitkan:</p>
              <p className="font-mono mt-1 select-all break-all">{issuedToken}</p>
              <p className="text-emerald-700 dark:text-emerald-300 mt-1">Calon Duta menggunakannya pada halaman Aktivasi Undangan untuk membuat kata sandi sendiri.</p>
            </div>
          )}
          {requests.length === 0 ? (
            <EmptyState title="Belum ada permintaan akun" description="Pengajuan pembuatan akun Duta oleh Koordinator Wilayah akan tampil di sini." />
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
              {requests.map((r) => {
                const canDecide = r.status === 'menunggu' && ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user?.role || '');
                const canResubmit = r.status === 'perlu_revisi' && can('personalia', 'create');
                return (
                  <div key={r.id} className="py-3.5 flex flex-wrap items-start justify-between gap-4 text-xs">
                    <div className="space-y-1 min-w-0 flex-1">
                      <p className="font-mono text-[11px] text-[#0284C7]">
                        {r.referenceNumber}
                        {r.revisionCount ? ` · Revisi ke-${r.revisionCount}` : ''}
                        {r.autoApproved ? ' · Disetujui Otomatis' : ''}
                      </p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">{r.fullName}</p>
                      <p className="text-slate-500">
                        {r.email} · {r.provinceName} · {r.schoolName}
                        {r.schoolNpsn ? ` (NPSN ${r.schoolNpsn})` : ''}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Diajukan oleh: {r.requestedByName}
                        {r.guardianName ? ` · Wali: ${r.guardianName}` : ''}
                      </p>
                      {r.decisionNote && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium pt-0.5">
                          Catatan Pemeriksa: {r.decisionNote}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <StatusIndicator status={r.status} />
                      {canDecide && (
                        <>
                          <button type="button" onClick={() => handleDecideReq(r.id, 'disetujui')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold">
                            Setujui &amp; Buat Undangan
                          </button>
                          <button
                            type="button"
                            onClick={() => setReqDecisionModal({ id: r.id, fullName: r.fullName, decision: 'perlu_revisi', note: '' })}
                            className="px-3 py-1.5 rounded-lg border border-amber-300 text-amber-700 dark:text-amber-300 font-semibold"
                          >
                            Minta Revisi
                          </button>
                          <button
                            type="button"
                            onClick={() => setReqDecisionModal({ id: r.id, fullName: r.fullName, decision: 'ditolak', note: '' })}
                            className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-600 font-semibold"
                          >
                            Tolak
                          </button>
                        </>
                      )}
                      {canResubmit && (
                        <button
                          type="button"
                          onClick={() => {
                            setResubmitReqModal(r);
                            setResubmitForm({
                              fullName: r.fullName,
                              phone: r.phone || '',
                              schoolName: r.schoolName || '',
                              schoolNpsn: r.schoolNpsn || '',
                              guardianName: r.guardianName || '',
                              docsChecklist: {
                                pasFoto: Boolean(r.docsChecklist?.pasFoto),
                                kartuPelajar: Boolean(r.docsChecklist?.kartuPelajar),
                                suratSekolah: Boolean(r.docsChecklist?.suratSekolah),
                                izinWali: Boolean(r.docsChecklist?.izinWali),
                              },
                            });
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                        >
                          Perbaiki &amp; Ajukan Ulang
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>
      )}

      {tab === 'undangan' && (
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Jalur 2 Onboarding — Undangan Aktivasi Akun Langsung</h2>
              <p className="text-xs text-slate-500">
                Terbitkan tautan aktivasi langsung oleh Pengurus/Sekretariat/Super Admin, pantau status (terkirim, dibuka, aktif, kedaluwarsa, dibatalkan), kirim ulang dengan jeda 60 detik, atau batalkan sebelum dipakai.
              </p>
            </div>
            {can('personalia', 'create') && (
              <div className="flex flex-wrap items-center gap-2">
                {invitations.some((i) => i.status === 'siap_diundang') && (
                  <button
                    type="button"
                    disabled={dispatchingBatchInvites}
                    onClick={handleBatchDispatchInvites}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-[#0284C7] dark:text-sky-300 text-xs font-semibold disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {dispatchingBatchInvites
                        ? 'Mengirim Antrean...'
                        : `Kirim Undangan Batch (${invitations.filter((i) => i.status === 'siap_diundang').length})`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setInvModalOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold"
                >
                  <Plus className="w-4 h-4" /> {invModalOpen ? 'Tutup Form Undangan' : 'Kirim Undangan Baru'}
                </button>
              </div>
            )}
          </div>

          {invModalOpen && (
            <form onSubmit={handleCreateInvitation} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <p className="font-bold text-sm text-slate-900 dark:text-white">Kirim Undangan Aktivasi Akun Resmi</p>
                <button type="button" onClick={() => setInvModalOpen(false)} className="text-slate-500 hover:underline">Tutup</button>
              </div>
              <div>
                <label className="block font-semibold mb-1">Tautkan ke Personel Induk (Opsional)</label>
                <select
                  value={invForm.personnelId}
                  onChange={(e) => {
                    const p = personnel.find((item) => item.id === e.target.value);
                    setInvForm((f) => ({
                      ...f,
                      personnelId: e.target.value,
                      fullName: p ? p.fullName : f.fullName,
                      email: p ? p.email : f.email,
                      provinceCode: p ? p.provinceCode : f.provinceCode,
                    }));
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">-- Buat undangan mandiri --</option>
                  {personnel.filter((p) => !p.userId).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName}{p.memberNumber ? ` (${p.memberNumber})` : ` (${p.positionTitle})`}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Nama Lengkap *</label>
                  <input required value={invForm.fullName} onChange={(e) => setInvForm({ ...invForm, fullName: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Email Penerima *</label>
                  <input type="email" required value={invForm.email} onChange={(e) => setInvForm({ ...invForm, email: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Peran Sistem (RBAC)</label>
                  <select value={invForm.role} onChange={(e) => setInvForm({ ...invForm, role: e.target.value as RoleCode })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                    <option value="duta">Duta Pelajar</option>
                    <option value="koordinator_wilayah">Koordinator Wilayah</option>
                    <option value="pengurus_nasional">Pengurus Nasional</option>
                    <option value="sekretariat_nasional">Sekretariat Nasional</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Provinsi</label>
                  <select value={invForm.provinceCode} onChange={(e) => setInvForm({ ...invForm, provinceCode: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                    {INDONESIA_PROVINCES.map((pr) => <option key={pr.code} value={pr.code}>{pr.name}</option>)}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setInvModalOpen(false)} className="px-4 py-2 rounded-xl border font-semibold">Batal</button>
                <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Terbitkan &amp; Kirim Undangan</button>
              </div>
            </form>
          )}

          {latestInviteLink && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 p-4 text-xs space-y-1">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">
                Tautan Aktivasi Undangan untuk {latestInviteLink.email}:
              </p>
              {latestInviteLink.link && <p className="font-mono select-all break-all">{latestInviteLink.link}</p>}
              {latestInviteLink.token && <p className="font-mono select-all break-all">Token: {latestInviteLink.token}</p>}
            </div>
          )}

          {invitations.length === 0 ? (
            <EmptyState title="Belum ada undangan" description="Kirim undangan akun untuk personel yang telah disetujui." />
          ) : (() => {
            const isArchivedInvite = (inv: InvitationRecord) =>
              Boolean(inv.usedAt) ||
              ['selesai', 'aktif', 'dibatalkan', 'ditolak'].includes(inv.status);
            const activeInvitations = invitations.filter((inv) => !isArchivedInvite(inv));
            const archivedInvitations = invitations.filter((inv) => isArchivedInvite(inv));

            const renderInvitationRow = (inv: InvitationRecord) => {
              const canModify = inv.status !== 'aktif' && inv.status !== 'selesai' && inv.status !== 'dibatalkan' && !inv.usedAt;
              const expMs = new Date(inv.expiresAt).getTime();
              const isExpired = inv.status === 'kedaluwarsa' || (Number.isFinite(expMs) && expMs < Date.now() && canModify);
              const hoursLeft = Number.isFinite(expMs) ? (expMs - Date.now()) / 3_600_000 : null;
              const isExpiringSoon = !isExpired && hoursLeft !== null && hoursLeft > 0 && hoursLeft <= 24 && canModify;

              return (
                <div key={inv.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-slate-900 dark:text-white">{inv.fullName}</p>
                      {isExpired && (
                        <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                          · Kedaluwarsa
                        </span>
                      )}
                      {isExpiringSoon && (
                        <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                          · Segera berakhir ({Math.ceil(hoursLeft!)} jam lagi)
                        </span>
                      )}
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">
                      {inv.email} · {inv.roleLabel || ROLE_LABELS[inv.role]} · {inv.provinceName || 'Nasional'}
                      {inv.invitedByName ? ` · Diundang oleh ${inv.invitedByName}` : ''}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Dibuat: {formatTanggalIndonesia(inv.createdAt, true)} · Kirim ulang: {inv.resendCount}x · Perpanjangan: {inv.extendedCount ?? 0}x · Kedaluwarsa:{' '}
                      {formatTanggalIndonesia(inv.expiresAt, true)}
                      {inv.openedAt ? ` · Dibuka: ${formatTanggalIndonesia(inv.openedAt, true)}` : ''}
                      {inv.usedAt ? ` · Diaktivasi: ${formatTanggalIndonesia(inv.usedAt, true)}` : ''}
                    </p>
                    {inv.lastError && (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                        Kendala pengiriman: {inv.lastError}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <StatusIndicator status={inv.status} />
                    {inv.deliveryStatus && <StatusIndicator status={inv.deliveryStatus} />}
                    {canModify && can('personalia', 'create') && (inv.deliveryStatus === 'gagal' || inv.status === 'gagal_kirim') && (
                      <button
                        type="button"
                        onClick={() => handleRetryInvite(inv)}
                        className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30"
                      >
                        Coba Lagi
                      </button>
                    )}
                    {canModify && can('personalia', 'create') && (
                      <button
                        type="button"
                        onClick={() => handleResendInvite(inv)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                      >
                        Kirim Ulang
                      </button>
                    )}
                    {canModify && can('personalia', 'edit') && (
                      <button
                        type="button"
                        onClick={() => handleExtendInvite(inv, 72)}
                        className="px-2.5 py-1.5 rounded-lg border border-sky-200 dark:border-sky-800 text-[#0284C7] dark:text-sky-300 font-semibold hover:bg-sky-50 dark:hover:bg-sky-950/30"
                      >
                        Perpanjang (+72j)
                      </button>
                    )}
                    {canModify && can('personalia', 'edit') && (
                      <button
                        type="button"
                        onClick={() => handleCancelInvite(inv)}
                        className="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 font-semibold"
                      >
                        Batalkan
                      </button>
                    )}
                  </div>
                </div>
              );
            };

            return (
              <div className="space-y-4 text-xs">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80 dark:border-slate-800">
                    <span className="font-bold text-slate-900 dark:text-white">
                      Undangan Aktif &amp; Perlu Tindak Lanjut ({activeInvitations.length})
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Diurutkan prioritas gagal/kedaluwarsa &amp; terbaru (WIB)
                    </span>
                  </div>
                  {activeInvitations.length === 0 ? (
                    <p className="py-4 text-slate-500">
                      Tidak ada undangan aktif atau terkendala saat ini.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {activeInvitations.map(renderInvitationRow)}
                    </div>
                  )}
                </div>

                {archivedInvitations.length > 0 && (
                  <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setShowArchivedInvites((v) => !v)}
                      className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-[#0284C7] cursor-pointer"
                    >
                      <span>{showArchivedInvites ? '▾' : '▸'}</span>
                      <span>Selesai / Arsip Undangan ({archivedInvitations.length})</span>
                    </button>
                    {showArchivedInvites && (
                      <div className="mt-2 divide-y divide-slate-200/70 dark:divide-slate-800">
                        {archivedInvitations.map(renderInvitationRow)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </GlassCard>
      )}

      {tab === 'koreksi' && (
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#0284C7]" /> Antrean Permintaan Koreksi Data Inti
              </h2>
              <p className="text-xs text-slate-500">
                Nama lengkap, email resmi, provinsi asal, jabatan, dan sekolah dikunci terhadap perubahan langsung agar identitas anggota tetap tervalidasi.
              </p>
            </div>
            {personnel.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const p = personnel.find((item) => item.id === user?.personnelId) || personnel[0];
                  setCorrectionModal(
                    correctionModal
                      ? null
                      : {
                          personnelId: p.id,
                          personnelName: p.fullName,
                          fieldName: 'full_name',
                          currentValue: p.fullName,
                          requestedValue: '',
                          reason: '',
                        }
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" /> {correctionModal ? 'Tutup Form Koreksi' : 'Ajukan Koreksi Data'}
              </button>
            )}
          </div>

          {correctionModal && (
            <form onSubmit={handleSubmitCorrection} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <p className="font-bold text-sm text-slate-900 dark:text-white">Ajukan Permintaan Koreksi Data Inti — {correctionModal.personnelName}</p>
                <button type="button" onClick={() => setCorrectionModal(null)} className="text-slate-500 hover:underline">Batal</button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Kolom Data yang Dikoreksi *</label>
                  <select
                    value={correctionModal.fieldName}
                    onChange={(e) => {
                      const fn = e.target.value as 'full_name' | 'email' | 'province_code' | 'position_title' | 'school_name';
                      const target = personnel.find((p) => p.id === correctionModal.personnelId);
                      const curMap: Record<string, string> = {
                        full_name: target?.fullName || '',
                        email: target?.email || '',
                        province_code: target?.provinceCode || '',
                        position_title: target?.positionTitle || '',
                        school_name: target?.schoolName || '',
                      };
                      setCorrectionModal({ ...correctionModal, fieldName: fn, currentValue: curMap[fn] || '' });
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="full_name">Nama Lengkap (full_name)</option>
                    <option value="email">Alamat Email Resmi (email)</option>
                    <option value="school_name">Nama Sekolah (school_name)</option>
                    <option value="position_title">Jabatan (position_title)</option>
                    <option value="province_code">Kode Provinsi (province_code)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Nilai Tercatat Saat Ini</label>
                  <input disabled value={correctionModal.currentValue} className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 px-3 py-2 text-slate-500" />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Nilai Baru yang Diusulkan *</label>
                <input required value={correctionModal.requestedValue} onChange={(e) => setCorrectionModal({ ...correctionModal, requestedValue: e.target.value })} placeholder="Masukkan penulisan yang benar..." className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Alasan / Dasar Koreksi (min. 6 karakter) *</label>
                <textarea rows={2} required minLength={6} value={correctionModal.reason} onChange={(e) => setCorrectionModal({ ...correctionModal, reason: e.target.value })} placeholder="Misal: Perbaikan ejaan ijazah / surat tugas resmi..." className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCorrectionModal(null)} className="px-4 py-2 rounded-xl border font-semibold">Batal</button>
                <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Kirim Permintaan Koreksi</button>
              </div>
            </form>
          )}

          {corrections.length === 0 ? (
            <EmptyState title="Belum ada permintaan koreksi data" description="Permintaan perubahan nama, email, sekolah, atau provinsi akan tercatat dan diproses di sini." />
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
              {corrections.map((c) => (
                <div key={c.id} className="py-3.5 flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0 flex-1">
                    <p className="font-bold text-slate-900 dark:text-white">
                      {c.personnelName} · <span className="font-mono text-[#0284C7]">{c.fieldName}</span>
                    </p>
                    <p className="text-slate-600 dark:text-slate-300">
                      Nilai lama: <span className="line-through text-slate-400">{c.currentValue || '—'}</span> → Usulan baru:{' '}
                      <span className="font-semibold text-slate-900 dark:text-white">{c.requestedValue}</span>
                    </p>
                    <p className="text-slate-500">
                      Alasan: {c.reason} · Pemohon: {c.requesterName} · {formatTanggalIndonesia(c.createdAt, true)}
                    </p>
                    {c.decisionNote && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                        Keputusan ({c.decidedBy}): {c.decisionNote}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <StatusIndicator status={c.status} />
                    {isNationalAdmin && c.status === 'menunggu' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleDecideCorrection(c.id, 'disetujui')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Setujui
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDecideCorrection(c.id, 'ditolak')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 text-rose-600 font-semibold"
                        >
                          <XCircle className="w-3.5 h-3.5" /> Tolak
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {tab === 'pusat_dokumen' && user?.role !== 'duta' && (
        <PersonnelDocumentCenterPanel batches={batches} personnel={personnel} onReloadParent={load} />
      )}

      {tab === 'impor' && (
        <div className="space-y-5">
          {/* Batch target & unified templates */}
          <GlassCard className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="font-bold text-slate-900 dark:text-white">Angkatan Tujuan Impor:</label>
              <select
                value={importBatchId}
                onChange={(e) => setImportBatchId(e.target.value)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-semibold"
              >
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name} ({b.status})</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href={apiUrl('/api/personnel/import-template?format=xlsx')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#0284C7]" /> Unduh Template XLSX
              </a>
              <a
                href={apiUrl('/api/personnel/import-template?format=csv')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
              >
                <Download className="w-3.5 h-3.5 text-[#0284C7]" /> Unduh Template CSV
              </a>
            </div>
          </GlassCard>

          {/* v4.7 Structured Excel (.xlsx) & CSV Import Wizard */}
          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                  <FileSpreadsheet className="w-4 h-4 text-[#0284C7]" /> Wizard Impor Excel (.xlsx) &amp; CSV Terstruktur
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Unggah berkas Excel (.xlsx) atau CSV (mendukung kolom opsional <code className="font-mono">driveLinkCv</code>, <code className="font-mono">driveLinkRekomendasi</code>, <code className="font-mono">driveLinkSuratPernyataan</code>, <code className="font-mono">driveLinkPendukung</code> berprotokol HTTPS <code className="font-mono">drive.google.com</code>). Dokumen Drive otomatis masuk antrean <strong>Menunggu Verifikasi</strong>.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{xlsxUploading ? 'Memvalidasi Berkas...' : 'Unggah File .xlsx / .csv'}</span>
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleXlsxUpload(f);
                  }}
                />
              </label>
            </div>

            {xlsxCommitResult && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                  Impor Excel selesai: {xlsxCommitResult.committedRows} personel &amp; {xlsxCommitResult.importedDocsCount || 0} berkas Drive tercatat ke sistem.
                </p>
                {xlsxCommitResult.summaryCsv && (
                  <button
                    type="button"
                    onClick={() => triggerCsvDownload(`ringkasan-impor-${xlsxCommitResult.batchId}.csv`, xlsxCommitResult.summaryCsv!)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" /> Unduh Ringkasan Hasil (.csv)
                  </button>
                )}
              </div>
            )}

            {xlsxPreview && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs bg-slate-50/70 dark:bg-slate-900/50">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      Pratinjau: {xlsxPreview.fileName} ({xlsxPreview.totalRows} baris)
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                      <span className="text-emerald-600 font-semibold">{xlsxPreview.validCount} Valid</span> ·{' '}
                      <span className="text-amber-600 font-semibold">{xlsxPreview.duplicateCount} Duplikat</span> ·{' '}
                      <span className="text-rose-600 font-semibold">{xlsxPreview.errorCount} Galat</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setXlsxPreview(null)} className="px-3 py-1.5 rounded-lg border font-semibold">Batal</button>
                    <button
                      type="button"
                      disabled={xlsxCommitting || xlsxSelectedIds.length === 0}
                      onClick={() => void handleXlsxCommit()}
                      className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                    >
                      {xlsxCommitting ? 'Menyimpan...' : `Konfirmasi & Impor (${xlsxSelectedIds.length} Baris)`}
                    </button>
                  </div>
                </div>
                <div className="max-h-64 overflow-y-auto border-t border-slate-200 dark:border-slate-800 pt-2 divide-y divide-slate-200/60 dark:divide-slate-800">
                  {xlsxPreview.rows.map((r) => (
                    <label key={r.rowId} className="py-2 flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={r.status !== 'valid'}
                        checked={xlsxSelectedIds.includes(r.rowId)}
                        onChange={(e) =>
                          setXlsxSelectedIds((prev) =>
                            e.target.checked ? [...prev, r.rowId] : prev.filter((id) => id !== r.rowId)
                          )
                        }
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          #{r.rowIndex} · {r.normalized.fullName || '—'} ({r.normalized.email || '—'})
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {r.normalized.provinceName} · {r.normalized.schoolName || 'Sekolah tidak diisi'} · {r.normalized.roleCode}
                        </p>
                        {r.errors.length > 0 && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400">{r.errors.join(' · ')}</p>
                        )}
                      </div>
                      <StatusIndicator status={r.status === 'valid' ? 'terverifikasi' : r.status === 'duplicate' ? 'perlu_revisi' : 'ditolak'} />
                    </label>
                  ))}
                </div>
              </div>
            )}

            {xlsxLogs.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                <p className="font-bold text-slate-900 dark:text-white">Riwayat Impor Excel Terbaru ({xlsxLogs.length})</p>
                <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                  {xlsxLogs.slice(0, 6).map((l) => (
                    <div key={l.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">{l.file_name}</p>
                        <p className="text-[11px] text-slate-500">
                          {l.actor_name} · {l.committed_rows}/{l.total_rows} tersimpan · {formatTanggalIndonesia(l.created_at, true)}
                        </p>
                      </div>
                      <StatusIndicator status={l.status} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#0284C7]" /> Impor CSV Manual &amp; Rollback Batch
              </h2>
              <a
                href={apiUrl('/api/personnel/import-template')}
                download="template-impor-personel-satu-dpbi.csv"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7]"
              >
                <Download className="w-3.5 h-3.5 text-[#0284C7]" /> Unduh Templat CSV Resmi
              </a>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer hover:border-[#0284C7]">
                <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                <span>Pilih File CSV ({csvFileName})</span>
                <input
                  type="file"
                  accept=".csv,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleCsvFileUpload(f);
                  }}
                />
              </label>
              <span className="text-slate-500">atau tempel teks CSV di bawah ini:</span>
            </div>

            <textarea
              rows={5}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 font-mono text-xs"
            />

            {csvHeaders.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                {(
                  [
                    ['fullName', 'Kolom Nama *'],
                    ['email', 'Kolom Email *'],
                    ['provinceCode', 'Kolom Kode Prov'],
                    ['schoolName', 'Kolom Sekolah'],
                  ] as const
                ).map(([field, label]) => (
                  <div key={field}>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">{label}</label>
                    <select
                      value={csvColumnMap[field] ?? 0}
                      onChange={(e) => {
                        const next = { ...csvColumnMap, [field]: Number(e.target.value) };
                        setCsvColumnMap(next);
                        void parseCsvPreview(csvText, next);
                      }}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                    >
                      {csvHeaders.map((h, idx) => (
                        <option key={`${field}-${idx}`} value={idx}>
                          {h || `Kolom ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createInvitationsOnImport}
                  onChange={(e) => setCreateInvitationsOnImport(e.target.checked)}
                />
                <span>Siapkan antrean undangan aktivasi otomatis untuk baris baru</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={csvValidating || csvImporting}
                onClick={() => void parseCsvPreview()}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold disabled:opacity-50"
              >
                {csvValidating ? 'Memvalidasi...' : '1. Validasi & Pratinjau File CSV'}
              </button>
              {csvPreview.length > 0 && (
                <button
                  type="button"
                  onClick={executeCsvImport}
                  disabled={csvImporting || csvValidating || Boolean(importPreviewReport?.duplicateFileWarning && !allowDuplicateFile)}
                  className="px-4 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {csvImporting
                    ? 'Menyimpan Impor...'
                    : `2. Konfirmasi & Jalankan Impor (${importPreviewReport ? `${importPreviewReport.validCount} Valid / ${csvPreview.length} Total` : `${csvPreview.length} Baris`})`}
                </button>
              )}
            </div>

            {importPreviewReport && (
              <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs bg-slate-50/70 dark:bg-slate-900/50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-slate-900 dark:text-white">
                    Hasil Validasi Server: <span className="text-emerald-600">{importPreviewReport.validCount} valid</span> ·{' '}
                    <span className="text-rose-600">{importPreviewReport.invalidCount} ditolak/dilewati</span> (dari {importPreviewReport.totalRows} baris)
                  </p>
                  {importPreviewReport.invalidRows.length > 0 && (
                    <button
                      type="button"
                      onClick={downloadFailedCsv}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-rose-200 text-rose-700 dark:text-rose-300 font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" /> Unduh Baris Gagal (.csv)
                    </button>
                  )}
                </div>

                {importPreviewReport.duplicateFileWarning && (
                  <div className="rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 p-3 text-amber-900 dark:text-amber-200 space-y-2">
                    <p className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" /> {importPreviewReport.duplicateFileWarning}
                    </p>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowDuplicateFile}
                        onChange={(e) => setAllowDuplicateFile(e.target.checked)}
                      />
                      <span>Saya mengerti file ini sama dan tetap ingin melanjutkan impor ulang baris baru</span>
                    </label>
                  </div>
                )}

                {importPreviewReport.invalidRows.length > 0 && (
                  <div className="space-y-1 max-h-40 overflow-y-auto border-t border-slate-200 dark:border-slate-800 pt-2">
                    {importPreviewReport.invalidRows.map((inv, idx) => (
                      <p key={idx} className="text-rose-700 dark:text-rose-300">
                        Baris {inv.row} · {inv.fullName} ({inv.email}): {inv.reason}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}

            {csvPreview.length > 0 && (
              <div className="text-xs border rounded-xl p-3 border-slate-200 dark:border-slate-800 space-y-1 max-h-48 overflow-y-auto">
                {csvPreview.map((row, idx) => (
                  <p key={idx}>
                    {idx + 1}. {row.fullName} · {row.email} · Prov {row.provinceCode} · {row.schoolName} {row.nisn ? `· NISN ${row.nisn}` : ''}
                  </p>
                ))}
              </div>
            )}
            {importResult && (
              <div className="text-xs rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    Hasil Impor: {importResult.inserted} personel berhasil masuk
                    {typeof importResult.importedDocsCount === 'number' && importResult.importedDocsCount > 0
                      ? ` (${importResult.importedDocsCount} berkas Drive masuk antrean verifikasi)`
                      : ''}
                    , {importResult.skipped.length} dilewati.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {importResult.summaryCsv && (
                      <button
                        type="button"
                        onClick={() => triggerCsvDownload(`ringkasan-csv-${importResult.batchId || 'impor'}.csv`, importResult.summaryCsv!)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                      >
                        <Download className="w-3.5 h-3.5 text-[#0284C7]" /> Unduh Ringkasan Hasil (.csv)
                      </button>
                    )}
                    {importResult.failedRowsData && importResult.failedRowsData.length > 0 && (
                      <button
                        type="button"
                        disabled={retryingFailed}
                        onClick={retryFailedCsvImport}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold hover:bg-[#0369A1] disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        {retryingFailed
                          ? 'Mengulangi...'
                          : `Ulangi Hanya Baris Gagal (${importResult.failedRowsData.length} Baris)`}
                      </button>
                    )}
                  </div>
                </div>
                {importResult.skipped.map((s, i) => (
                  <p key={i} className="text-amber-600">
                    {s.row ? `Baris ${s.row} · ` : ''}{s.email}: {s.reason}
                  </p>
                ))}
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Riwayat Batch Impor &amp; Rollback Aman</h3>
            {importBatches.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada riwayat batch impor CSV.</p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
                {importBatches.map((b) => (
                  <div key={b.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">{b.file_name || b.fileName}</p>
                      <p className="text-slate-500">
                        Oleh {b.imported_by_name || b.importedByName} · Masuk: {b.success_count ?? b.successCount} · Dilewati: {b.skipped_count ?? b.skippedCount} ·{' '}
                        {formatTanggalIndonesia(b.created_at || b.createdAt, true)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusIndicator status={b.status} />
                      {b.status !== 'dibatalkan_rollback' && can('personalia', 'manage') && (
                        <button
                          type="button"
                          onClick={() => handleRollbackBatch(b.id)}
                          className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold"
                        >
                          Rollback Batch
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {tab === 'syarat_dokumen' && isNationalAdmin && (
        <GlassCard className="p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#0284C7]" /> Konfigurasi Persyaratan Dokumen Per Peran
              </h2>
              <p className="text-slate-500 mt-0.5">
                Tentukan daftar dokumen wajib maupun opsional untuk setiap peran (Duta, Koordinator Wilayah, Pengurus Nasional, Sekretariat Nasional, Alumni).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={reqEditRole}
                onChange={(e) => setReqEditRole(e.target.value as RoleCode)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold"
              >
                {(['duta', 'koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'alumni'] as RoleCode[]).map((rc) => (
                  <option key={rc} value={rc}>
                    {ROLE_LABELS[rc]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() =>
                  setReqEditRows((prev) => [
                    ...prev,
                    {
                      docKey: `dok_${prev.length + 1}`,
                      label: 'Dokumen Tambahan',
                      description: 'Lampirkan PDF atau gambar yang sah',
                      isRequired: false,
                      allowedFormats: 'PDF / JPG / PNG / Google Drive',
                      allowDriveLink: true,
                    },
                  ])
                }
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
              >
                <Plus className="w-3.5 h-3.5" /> Tambah Syarat
              </button>
              <button
                type="button"
                disabled={savingRoleReqs}
                onClick={handleSaveRoleDocReqs}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" /> {savingRoleReqs ? 'Menyimpan...' : 'Simpan Konfigurasi'}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {reqEditRows.map((row, idx) => (
              <div key={`${row.docKey}-${idx}`} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 grid grid-cols-1 md:grid-cols-[140px_1fr_1fr_auto] gap-3 items-center">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Kunci Unik</label>
                  <input
                    value={row.docKey}
                    onChange={(e) =>
                      setReqEditRows((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, docKey: e.target.value } : item))
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Nama Dokumen</label>
                  <input
                    value={row.label}
                    onChange={(e) =>
                      setReqEditRows((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item))
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Keterangan &amp; Format</label>
                  <input
                    value={row.description}
                    onChange={(e) =>
                      setReqEditRows((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, description: e.target.value } : item))
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-4 md:pt-0">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={row.isRequired}
                      onChange={(e) =>
                        setReqEditRows((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, isRequired: e.target.checked } : item))
                        )
                      }
                    />
                    <span>Wajib</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={row.allowDriveLink}
                      onChange={(e) =>
                        setReqEditRows((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, allowDriveLink: e.target.checked } : item))
                        )
                      }
                    />
                    <span>Izinkan Drive</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setReqEditRows((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    title="Hapus syarat"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      <ConfirmDialog
        open={Boolean(confirmRestore)}
        title="Pulihkan Personel dari Arsip?"
        message={confirmRestore ? `Kembalikan ${confirmRestore.fullName} ke daftar direktori personel aktif?` : ''}
        confirmLabel="Ya, Pulihkan"
        onConfirm={handleRestorePerson}
        onCancel={() => setConfirmRestore(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmDeletePerm)}
        title="Hapus Permanen Data Personel?"
        message={
          confirmDeletePerm
            ? `Hapus permanen data ${confirmDeletePerm.fullName}? Operasi ini hanya diizinkan jika personel belum memiliki riwayat akun, proposal, LKL, atau evaluasi terkait.`
            : ''
        }
        confirmLabel="Ya, Hapus Permanen"
        danger
        onConfirm={handleDeletePersonPerm}
        onCancel={() => setConfirmDeletePerm(null)}
      />

      <A4PrintModal open={Boolean(printConfig)} config={printConfig} onClose={() => setPrintConfig(null)} />
    </div>
  );
}
