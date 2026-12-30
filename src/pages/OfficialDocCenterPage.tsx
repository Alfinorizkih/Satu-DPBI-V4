import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileBadge,
  FilePlus2,
  FileText,
  GitBranch,
  GitCompare,
  Hash,
  History,
  Layers,
  Link2,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiUrl } from '../lib/api';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import {
  CERTIFICATE_TYPE_CODES,
  LETTER_TYPE_CODES,
  OFFICIAL_DOC_FIELD_DEFINITIONS,
  OFFICIAL_DOCUMENT_TYPES,
  OFFICIAL_VERIFICATION_FOOTER_TEXT,
  PROPOSAL_ACTIVITY_CODES,
  buildDefaultFieldRulesForType,
  type OfficialDocFieldKey,
  type OfficialDocFieldRuleMode,
  type OfficialDocumentKind,
  type OfficialDocumentTypeRecord,
} from '../lib/documentVerify';
import { formatTanggalIndonesia } from '../lib/rbac';
import type {
  DocumentCertificateTypeRecord,
  DocumentTemplateRecord,
  LetterheadConfigRecord,
  NumberingSummaryCategory,
  OfficialDocumentRecord,
} from '../lib/types';
import { SuperAdminReviewTab } from '../components/doc-center/SuperAdminReviewTab';
import { BulkCertificatesTab } from '../components/doc-center/BulkCertificatesTab';
import { WatermarkStudioTab } from '../components/doc-center/WatermarkStudioTab';
import { DocLifecycleHistoryTab } from '../components/doc-center/DocLifecycleHistoryTab';
import {
  DeleteDocumentModal,
  type DocLifecycleModalTarget,
  PermanentDeleteModal,
  ReissueDocumentModal,
  RevokeDocumentModal,
} from '../components/doc-center/DocLifecycleModals';
import { EditPublishedDocModal } from '../components/doc-center/EditPublishedDocModal';
import { PdfExtractHelper } from '../components/PdfExtractHelper';
import { DocumentShareLinksModal } from '../components/DocumentShareLinksModal';
import {
  AutosaveBadge,
  DraftRecoveryAndConflictBanner,
  useWorkDraft,
} from '../components/AutosaveStatus';
import {
  Button,
  Card,
  EmptyState,
  Input,
  PageContainer,
  PageHeader,
  PageShellHeader,
  ProcessTracker,
  Select,
  Skeleton,
  StatusIndicator,
  Tabs,
  Textarea,
} from '../components/ui';

interface OverviewResponse {
  stats: {
    totalVisible: number;
    waitingSuperAdmin: number;
    issuedCount: number;
    needsRevisionCount: number;
    revokedCount: number;
    draftCount: number;
    totalBatches: number;
    pendingBatches: number;
  };
  capabilities: {
    canApproveDocs: boolean;
    canSignInternalTte: boolean;
    canRevokeDocs: boolean;
    canManageTemplates: boolean;
    canManageKopRegional?: boolean;
    canManageNumbering: boolean;
    canCreateDocs: boolean;
    canRunBulkCertificates: boolean;
    approvalScope?: string | null;
  };
  signerCandidates: { userId: string; fullName: string; role: string; positionTitle: string }[];
  certificateTypes?: DocumentCertificateTypeRecord[];
  settings?: { officialDocFooterText: string };
  recentAudit: {
    id: string;
    documentId: string | null;
    batchId: string | null;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    actorName: string;
    actorRole: string;
    note: string;
    createdAt: string;
  }[];
}

interface NumberingResponse {
  prefix: string;
  jakartaNow: { year: number; month: number; romanMonth: string; dateIso: string };
  sequences: { categoryKey: string; periodKey: string; lastSeq: number; updatedAt: string }[];
}

function normalizeDocTab(tab?: string): string {
  if (!tab || tab === 'dokumen') return 'ringkasan';
  if (tab === 'koreksi-massal') return 'koreksi_massal';
  if (tab === 'inventaris-sertifikat' || tab === 'inventaris') return 'inventaris_sertifikat';
  if (tab === 'watermark-pdf' || tab === 'studio-watermark') return 'watermark_pdf';
  if (tab === 'riwayat-hapus' || tab === 'pencabutan-sampah' || tab === 'sampah') return 'riwayat_hapus';
  return tab;
}

export function OfficialDocCenterPage({
  initialTab = 'ringkasan',
  initialDocId,
}: {
  initialTab?: string;
  initialDocId?: string;
}) {
  const { user, navigate, notify } = useAuth();
  const [activeTab, setActiveTab] = useState(() => normalizeDocTab(initialTab));
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [documents, setDocuments] = useState<OfficialDocumentRecord[]>([]);
  const [templates, setTemplates] = useState<DocumentTemplateRecord[]>([]);
  const [numbering, setNumbering] = useState<NumberingResponse | null>(null);
  const [numberingSummary, setNumberingSummary] = useState<{
    timezone: string;
    dateIso: string;
    year: string;
    categories: NumberingSummaryCategory[];
  } | null>(null);
  const [docTypes, setDocTypes] = useState<OfficialDocumentTypeRecord[]>([]);
  const [revokeTarget, setRevokeTarget] = useState<DocLifecycleModalTarget | null>(null);
  const [reissueTarget, setReissueTarget] = useState<DocLifecycleModalTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocLifecycleModalTarget | null>(null);
  const [permanentDeleteTarget, setPermanentDeleteTarget] = useState<DocLifecycleModalTarget | null>(null);
  const [editPublishedTarget, setEditPublishedTarget] = useState<OfficialDocumentRecord | null>(null);
  const [lifecycleRefreshKey, setLifecycleRefreshKey] = useState(0);

  // Create Doc state
  const [createForm, setCreateForm] = useState({
    documentKind: 'surat_keputusan' as OfficialDocumentKind,
    typeCode: 'SK',
    activityCode: '',
    title: '',
    subject: '',
    recipientName: '',
    provinceCode: user?.provinceCode || '',
    unitOrRegion: user?.provinceName || 'Nasional',
    batchCode: 'Angkatan IV',
    issuedDate: new Date().toISOString().slice(0, 10),
    expiresAt: '',
    templateId: 'dtpl-sk-nasional-v1',
    letterheadId: '',
    signerUserId: '',
    signerName: '',
    signerTitle: '',
    description: '',
    publicPreviewAllowed: true,
    submitImmediately: true,
    watermarkEnabled: true,
  });
  const [uploadPdfFile, setUploadPdfFile] = useState<File | null>(null);
  const [creatingDoc, setCreatingDoc] = useState(false);

  // Berita Acara generator state
  const [baForm, setBaForm] = useState({
    title: 'Berita Acara Rapat Koordinasi & Pengesahan Kegiatan',
    hariTanggalWaktu: `${formatTanggalIndonesia(new Date().toISOString())}, Pukul 13.00 WIB`,
    tempat: user?.provinceName ? `Sekretariat DPBI Wilayah ${user.provinceName}` : 'Sekretariat Nasional DPBI',
    agenda: 'Koordinasi Program & Penetapan Langkah Strategis Duta Pelajar Berbudaya Indonesia',
    pimpinan: user?.fullName || '',
    provinceCode: user?.provinceCode || '',
    unitOrRegion: user?.provinceName || 'Nasional',
    pesertaText: '',
    hasilKeputusan: '',
    catatan: '',
    issuedDate: new Date().toISOString().slice(0, 10),
    letterheadId: '',
    signerUserId: '',
    signerName: '',
    signerTitle: '',
    watermarkEnabled: true,
    publicPreviewAllowed: false,
    submitImmediately: true,
  });
  const [savingBa, setSavingBa] = useState(false);
  const [exportingBaDocx, setExportingBaDocx] = useState(false);

  const docDirty = Boolean(
    createForm.title.trim() ||
      createForm.subject.trim() ||
      createForm.recipientName.trim() ||
      createForm.description.trim()
  );
  const baDirty = Boolean(
    baForm.hasilKeputusan.trim() || baForm.pesertaText.trim() || baForm.catatan.trim()
  );

  const docWorkDraft = useWorkDraft('official_doc_new', 'new', createForm, {
    enabled: activeTab === 'buat',
    dirty: docDirty,
    onApplyServerDraft: (payload) => {
      setCreateForm((prev) => ({ ...prev, ...payload }));
      notify('Draf pengajuan dokumen dari server diterapkan.', 'info');
    },
  });
  const baWorkDraft = useWorkDraft('berita_acara_new', 'new', baForm, {
    enabled: activeTab === 'berita_acara',
    dirty: baDirty,
    onApplyServerDraft: (payload) => {
      setBaForm((prev) => ({ ...prev, ...payload }));
      notify('Draf Berita Acara dari server diterapkan.', 'info');
    },
  });

  // Letterhead / Kop Surat & Watermark state
  const [letterheads, setLetterheads] = useState<LetterheadConfigRecord[]>([]);
  const [letterhead, setLetterhead] = useState<LetterheadConfigRecord | null>(null);
  const [savingLetterhead, setSavingLetterhead] = useState(false);
  const [uploadingKopImg, setUploadingKopImg] = useState(false);
  const [parsingKopDocx, setParsingKopDocx] = useState(false);

  // External document registration state
  const [extRegOpen, setExtRegOpen] = useState(false);
  const [extRegFile, setExtRegFile] = useState<File | null>(null);
  const [extRegSaving, setExtRegSaving] = useState(false);
  const [extRegForm, setExtRegForm] = useState({
    documentNumber: '',
    title: '',
    documentKind: 'sertifikat' as OfficialDocumentKind,
    issuerName: '',
    recipientName: '',
    issuedDate: new Date().toISOString().slice(0, 10),
    classification: 'internal' as 'publik' | 'internal' | 'terbatas' | 'rahasia',
    description: '',
    publicPreviewAllowed: true,
  });

  // Archive search/detail state
  const [archiveSearch, setArchiveSearch] = useState('');
  const [archiveStatus, setArchiveStatus] = useState('');
  const [archiveKind, setArchiveKind] = useState('');
  const [detailModalDocId, setDetailModalDocId] = useState<string | null>(null);
  const [docDetail, setDocDetail] = useState<{
    document: OfficialDocumentRecord;
    versions: {
      id: string;
      versionNumber: number;
      fileName: string;
      fileSha256: string;
      isSignedFinal: boolean;
      inspectionStatus: string;
      changeNote: string;
      uploadedByName: string;
      createdAt: string;
    }[];
    verification: {
      verificationId: string;
      verifyUrl: string;
      checkCount: number;
      lastCheckedAt: string | null;
    } | null;
    attachments?: {
      id: string;
      fileId: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      createdAt: string;
    }[];
    canEdit: boolean;
    canApprove?: boolean;
  } | null>(null);
  const [newVersionNote, setNewVersionNote] = useState('');
  const [uploadingVersion, setUploadingVersion] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);

  // Template preview / creation state
  const [previewTemplate, setPreviewTemplate] = useState<DocumentTemplateRecord | null>(null);
  const [newTplOpen, setNewTplOpen] = useState(false);
  const [tplForm, setTplForm] = useState({
    code: '',
    name: '',
    documentKind: 'surat_resmi' as OfficialDocumentKind,
    orientation: 'portrait' as 'portrait' | 'landscape',
    letterheadTitle: 'PENGURUS PUSAT DUTA PELAJAR BERBUDAYA INDONESIA',
    numberingRule: '[001]/DPBI/[KODE]/[ROMAWI]/[TAHUN]',
    bodyTemplate:
      'Dengan hormat,\n\nSehubungan dengan {{nama_kegiatan}}, kami sampaikan kepada {{nama_penerima}} untuk melaksanakan tugas pada {{unit_wilayah}}.\n\n{{catatan}}',
  });
  const [savingTpl, setSavingTpl] = useState(false);

  // Numbering & collision test state
  const [collisionForm, setCollisionForm] = useState({
    documentKind: 'surat_keputusan' as OfficialDocumentKind,
    typeCode: 'SK',
    activityCode: '',
    batchCode: 'A4',
    candidateNumber: '',
  });
  const [collisionResult, setCollisionResult] = useState<{
    categoryKey: string;
    periodKey: string;
    currentLastSeq: number;
    nextNumberPreview: string;
    checkedNumber: string;
    hasCollision: boolean;
  } | null>(null);
  const [seqAdjust, setSeqAdjust] = useState<{ categoryKey: string; periodKey: string; lastSeq: number } | null>(null);
  const [footerEditorText, setFooterEditorText] = useState(OFFICIAL_VERIFICATION_FOOTER_TEXT);
  const [savingFooter, setSavingFooter] = useState(false);

  // Configurable certificate types (Super Admin)
  const [newCertForm, setNewCertForm] = useState({ code: '', label: '', description: '' });
  const [savingCertType, setSavingCertType] = useState(false);
  const [busyCertCode, setBusyCertCode] = useState<string | null>(null);
  const [editingCertType, setEditingCertType] = useState<DocumentCertificateTypeRecord | null>(null);

  // Configurable Master Official Document Types & 15-field rules (Super Admin)
  const [newDocTypeForm, setNewDocTypeForm] = useState({
    kind: '',
    label: '',
    category: 'surat',
    numberingKind: 'surat' as 'surat' | 'proposal' | 'sertifikat',
    defaultLetterCode: 'INT',
    numberFormat: '[000]/DPBI/[KODE]/[ROMAWI]/[TAHUN]',
    description: '',
    fieldRules: buildDefaultFieldRulesForType({
      kind: 'surat_resmi',
      label: 'Kustom',
      defaultLetterCode: 'INT',
      numberingKind: 'surat',
      requiresActivityCode: false,
      showsRecipient: false,
      showsUnitRegion: true,
      showsBatch: false,
      showsExpiry: false,
      showsSubject: true,
      defaultOrientation: 'portrait',
    }),
  });
  const [savingDocType, setSavingDocType] = useState(false);
  const [busyDocTypeKind, setBusyDocTypeKind] = useState<string | null>(null);
  const [editingDocType, setEditingDocType] = useState<OfficialDocumentTypeRecord | null>(null);

  // v4.7: AI Writing Assistant (Berita Acara), Version Diff, Restore Status, Cert Inventory, Bulk Correction
  const [aiDrafting, setAiDrafting] = useState(false);
  const [aiDisclaimer, setAiDisclaimer] = useState('');
  const [diffV1, setDiffV1] = useState<number>(1);
  const [diffV2, setDiffV2] = useState<number>(2);
  const [diffResult, setDiffResult] = useState<{
    checksumChanged: boolean;
    v1: { versionNumber: number; fileName: string; fileSha256: string; inspectionStatus: string; changeNote: string; uploadedByName: string; createdAt: string; isSignedFinal: boolean };
    v2: { versionNumber: number; fileName: string; fileSha256: string; inspectionStatus: string; changeNote: string; uploadedByName: string; createdAt: string; isSignedFinal: boolean };
  } | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [restoreReason, setRestoreReason] = useState('');
  const [restoringDoc, setRestoringDoc] = useState(false);

  const [certInventory, setCertInventory] = useState<OfficialDocumentRecord[]>([]);
  const [certInvLoading, setCertInvLoading] = useState(false);
  const [certQuery, setCertQuery] = useState('');
  const [certStatusFilter, setCertStatusFilter] = useState('');
  const [certYearFilter, setCertYearFilter] = useState('');
  const [certBatchFilter, setCertBatchFilter] = useState('');

  const [selectedBulkDocIds, setSelectedBulkDocIds] = useState<string[]>([]);
  const [bulkPatch, setBulkPatch] = useState({ unitOrRegion: '', signerName: '', signerTitle: '', subjectPrefix: '' });
  const [bulkPreview, setBulkPreview] = useState<{
    eligibleCount: number;
    skippedCount: number;
    eligible: { id: string; title: string; status: string }[];
    skipped: { id: string; title: string; status: string; reason: string }[];
  } | null>(null);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, docsRes, tplsRes, numRes, numSumRes, lhRes, bootRes] = await Promise.all([
        apiGet<OverviewResponse>('/api/doc-center/overview'),
        apiGet<{ documents: OfficialDocumentRecord[] }>('/api/doc-center/documents'),
        apiGet<{ templates: DocumentTemplateRecord[] }>('/api/doc-center/templates'),
        apiGet<NumberingResponse>('/api/doc-center/numbering'),
        apiGet<{
          timezone: string;
          dateIso: string;
          year: string;
          categories: NumberingSummaryCategory[];
        }>('/api/doc-center/numbering-summary', true).catch(() => null),
        apiGet<{ defaultLetterhead?: LetterheadConfigRecord; letterheads?: LetterheadConfigRecord[] }>(
          '/api/doc-center/letterheads'
        ).catch(() => ({
          defaultLetterhead: undefined,
          letterheads: [],
        })),
        apiGet<{ documentTypes?: OfficialDocumentTypeRecord[] }>('/api/doc-center/bootstrap').catch(() => ({
          documentTypes: [],
        })),
      ]);
      setOverview(ov);
      if (numSumRes?.categories) {
        setNumberingSummary(numSumRes);
      }
      if (bootRes?.documentTypes && bootRes.documentTypes.length > 0) {
        setDocTypes(bootRes.documentTypes);
      }
      const lhList = lhRes?.letterheads || (lhRes?.defaultLetterhead ? [lhRes.defaultLetterhead] : []);
      setLetterheads(lhList);
      if (lhRes?.defaultLetterhead || lhList.length > 0) {
        const preferred =
          (user?.role === 'koordinator_wilayah' && user.provinceCode
            ? lhList.find((l) => l.provinceCode === user.provinceCode)
            : undefined) ||
          lhRes.defaultLetterhead ||
          lhList[0];
        setLetterhead((prev) => (prev && lhList.some((l) => l.id === prev.id) ? lhList.find((l) => l.id === prev.id)! : preferred));
        setCreateForm((prev) => ({ ...prev, letterheadId: prev.letterheadId || preferred.id }));
        setBaForm((prev) => ({ ...prev, letterheadId: prev.letterheadId || preferred.id }));
      }
      if (ov.settings?.officialDocFooterText) {
        setFooterEditorText(ov.settings.officialDocFooterText);
      }
      setDocuments(docsRes.documents || []);
      setTemplates(tplsRes.templates || []);
      setNumbering(numRes);
      if (ov.signerCandidates.length > 0) {
        setCreateForm((prev) =>
          prev.signerUserId
            ? prev
            : {
                ...prev,
                signerUserId: ov.signerCandidates[0].userId,
                signerName: ov.signerCandidates[0].fullName,
                signerTitle: ov.signerCandidates[0].positionTitle,
              }
        );
        setBaForm((prev) =>
          prev.signerUserId
            ? prev
            : {
                ...prev,
                signerUserId: ov.signerCandidates[0].userId,
                signerName: ov.signerCandidates[0].fullName,
                signerTitle: ov.signerCandidates[0].positionTitle,
              }
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat Pusat Dokumen Resmi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify, user?.provinceCode, user?.role]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    setActiveTab(normalizeDocTab(initialTab));
  }, [initialTab]);

  useEffect(() => {
    if (initialDocId) {
      setDetailModalDocId(initialDocId);
      setDiffResult(null);
      apiGet<typeof docDetail>(`/api/doc-center/documents/${encodeURIComponent(initialDocId)}`)
        .then((res) => {
          setDocDetail(res);
          if (res && res.versions.length >= 2) {
            setDiffV1(res.versions[0].versionNumber);
            setDiffV2(res.versions[res.versions.length - 1].versionNumber);
          }
        })
        .catch((err) => {
          notify(err instanceof Error ? err.message : 'Gagal memuat rincian dokumen.', 'error');
        });
    } else if (initialTab !== 'dokumen') {
      setDetailModalDocId(null);
      setDocDetail(null);
    }
  }, [initialDocId, initialTab, notify]);

  const loadCertInventory = useCallback(async () => {
    setCertInvLoading(true);
    try {
      const qs = new URLSearchParams();
      if (certQuery.trim()) qs.set('q', certQuery.trim());
      if (certStatusFilter) qs.set('status', certStatusFilter);
      if (certYearFilter.trim()) qs.set('year', certYearFilter.trim());
      if (certBatchFilter.trim()) qs.set('batchCode', certBatchFilter.trim());
      const res = await apiGet<{ certificates: OfficialDocumentRecord[] }>(`/api/doc-center/certificates?${qs.toString()}`);
      setCertInventory(res.certificates || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat inventaris sertifikat.', 'error');
    } finally {
      setCertInvLoading(false);
    }
  }, [certBatchFilter, certQuery, certStatusFilter, certYearFilter, notify]);

  useEffect(() => {
    if (activeTab === 'inventaris_sertifikat') {
      void loadCertInventory();
    }
  }, [activeTab, loadCertInventory]);

  const allDocumentTypes = useMemo<OfficialDocumentTypeRecord[]>(
    () =>
      docTypes.length > 0
        ? docTypes
        : OFFICIAL_DOCUMENT_TYPES.map((t, idx) => ({
            ...t,
            category: t.numberingKind === 'sertifikat' ? 'sertifikat' : t.numberingKind === 'proposal' ? 'proposal' : 'surat',
            numberFormat:
              t.numberingKind === 'sertifikat'
                ? '[000]/DPBI-SERT/[KODE]/[ANGKATAN]/[TAHUN]'
                : '[000]/DPBI/[KODE]/[ROMAWI]/[TAHUN]',
            description: '',
            scopeLevel: 'semua' as const,
            isSystem: true,
            isActive: true,
            sortOrder: (idx + 1) * 10,
            fieldRules: buildDefaultFieldRulesForType(t),
            signerRules: [],
            requiredDocs: [],
          })),
    [docTypes]
  );

  const activeDocumentTypes = useMemo(
    () => allDocumentTypes.filter((t) => t.isActive),
    [allDocumentTypes]
  );

  const selectedTypeDef =
    allDocumentTypes.find((t) => t.kind === createForm.documentKind) || activeDocumentTypes[0];

  const getFieldRule = (key: OfficialDocFieldKey): OfficialDocFieldRuleMode => {
    return selectedTypeDef?.fieldRules?.[key] || 'optional';
  };

  const allCertificateTypes = useMemo<DocumentCertificateTypeRecord[]>(
    () =>
      overview?.certificateTypes && overview.certificateTypes.length > 0
        ? overview.certificateTypes
        : CERTIFICATE_TYPE_CODES.map((c, idx) => ({
            code: c.code,
            label: c.label,
            description: '',
            isSystem: true,
            isActive: true,
            sortOrder: (idx + 1) * 10,
            createdBy: 'system',
            createdAt: '',
            updatedAt: '',
          })),
    [overview?.certificateTypes]
  );

  const activeCertificateTypes = useMemo(
    () => allCertificateTypes.filter((c) => c.isActive),
    [allCertificateTypes]
  );

  const handleKindChange = (kind: OfficialDocumentKind) => {
    const def = allDocumentTypes.find((t) => t.kind === kind);
    const matchingTpl = templates.find((t) => t.documentKind === kind);
    const fallbackCode =
      def?.numberingKind === 'sertifikat'
        ? activeCertificateTypes[0]?.code || 'PK'
        : def?.defaultLetterCode || 'INT';
    setCreateForm((prev) => ({
      ...prev,
      documentKind: kind,
      typeCode: fallbackCode,
      templateId: matchingTpl?.id || prev.templateId,
    }));
  };

  const handleCreateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.title.trim()) {
      notify('Judul dokumen wajib diisi.', 'error');
      return;
    }
    const checkRequired: Array<[OfficialDocFieldKey, string, string]> = [
      ['subject', 'Perihal / Subjek', createForm.subject],
      ['recipientName', 'Nama Penerima / Tujuan', createForm.recipientName],
      ['unitOrRegion', 'Unit / Wilayah Penerbit', createForm.unitOrRegion],
      ['batchCode', 'Kode Angkatan / Batch', createForm.batchCode],
      ['description', 'Isi / Deskripsi Naskah', createForm.description],
      ['documentDate', 'Tanggal Rencana Terbit', createForm.issuedDate],
    ];
    for (const [fKey, fLabel, fVal] of checkRequired) {
      if (getFieldRule(fKey) === 'required' && !String(fVal || '').trim()) {
        notify(`${fLabel} wajib diisi untuk jenis dokumen ini.`, 'error');
        return;
      }
    }
    setCreatingDoc(true);
    try {
      let jsonRes: {
        ok: boolean;
        id?: string;
        verificationId?: string;
        status?: string;
        document?: { id?: string; verificationId?: string; status?: string };
      };
      if (uploadPdfFile) {
        const fd = new FormData();
        fd.append('file', uploadPdfFile);
        fd.append('payloadJson', JSON.stringify(createForm));
        const res = await fetch(apiUrl('/api/doc-center/documents'), {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'SATU-DPBI' },
          body: fd,
        });
        jsonRes = await res.json();
        if (!res.ok) throw new Error((jsonRes as unknown as { error?: string }).error || 'Gagal mengunggah PDF.');
      } else {
        jsonRes = await apiPost('/api/doc-center/documents', createForm);
      }

      const verId = jsonRes.verificationId || jsonRes.document?.verificationId || '';
      const docStatus = jsonRes.status || jsonRes.document?.status || '';
      notify(
        docStatus === 'menunggu_persetujuan_super_admin'
          ? `Dokumen ${verId} dibuat dan diajukan ke antrean Super Admin.`
          : `Draf dokumen ${verId} berhasil disimpan.`,
        'success'
      );
      setUploadPdfFile(null);
      setCreateForm((prev) => ({ ...prev, title: '', subject: '', recipientName: '', description: '' }));
      await docWorkDraft.clearServerDraft().catch(() => {});
      await loadAll();
      setActiveTab(overview?.capabilities.canApproveDocs && createForm.submitImmediately ? 'antrean' : 'arsip');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat dokumen resmi.', 'error');
    } finally {
      setCreatingDoc(false);
    }
  };

  const openDocumentDetail = async (docId: string, pushRoute = true) => {
    setDetailModalDocId(docId);
    setDiffResult(null);
    setRestoreReason('');
    if (pushRoute) {
      navigate(`/pusat-dokumen/dokumen/${encodeURIComponent(docId)}`);
    }
    try {
      const res = await apiGet<typeof docDetail>(`/api/doc-center/documents/${encodeURIComponent(docId)}`);
      setDocDetail(res);
      if (res && res.versions.length >= 2) {
        setDiffV1(res.versions[0].versionNumber);
        setDiffV2(res.versions[res.versions.length - 1].versionNumber);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat rincian dokumen.', 'error');
    }
  };

  const closeDocumentDetail = () => {
    setDetailModalDocId(null);
    setDocDetail(null);
    setDiffResult(null);
    if (initialDocId) {
      navigate('/pusat-dokumen');
    }
  };

  const handleCompareVersions = async () => {
    if (!detailModalDocId || diffV1 === diffV2) {
      notify('Pilih dua nomor versi yang berbeda untuk dibandingkan.', 'info');
      return;
    }
    setLoadingDiff(true);
    try {
      const res = await apiGet<typeof diffResult>(
        `/api/doc-center/documents/${encodeURIComponent(detailModalDocId)}/compare?v1=${diffV1}&v2=${diffV2}`
      );
      setDiffResult(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membandingkan versi dokumen.', 'error');
    } finally {
      setLoadingDiff(false);
    }
  };

  const handleRestoreDocumentStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailModalDocId || restoreReason.trim().length < 5) {
      notify('Alasan pemulihan status dokumen minimal 5 karakter.', 'error');
      return;
    }
    setRestoringDoc(true);
    try {
      await apiPost(`/api/doc-center/documents/${encodeURIComponent(detailModalDocId)}/restore`, {
        reason: restoreReason.trim(),
      });
      notify('Dokumen berhasil dipulihkan ke status Perlu Perbaikan.', 'success');
      setRestoreReason('');
      await Promise.all([openDocumentDetail(detailModalDocId, false), loadAll()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memulihkan dokumen.', 'error');
    } finally {
      setRestoringDoc(false);
    }
  };

  const handleDraftBaWithAi = async () => {
    setAiDrafting(true);
    try {
      const res = await apiPost<{ ok: boolean; draftText: string; aiDisclaimer: string; mode: string }>(
        '/api/v47/writing-assistant/draft',
        {
          kind: 'berita_acara',
          topic: baForm.agenda || baForm.title || 'Rapat Koordinasi Program Budaya Pelajar',
          context: `Tempat: ${baForm.tempat}, Pimpinan: ${baForm.pimpinan}, Wilayah: ${baForm.unitOrRegion}`,
          tone: 'resmi',
        }
      );
      setBaForm((prev) => ({
        ...prev,
        hasilKeputusan: res.draftText || prev.hasilKeputusan,
      }));
      setAiDisclaimer(res.aiDisclaimer || 'Draf berbantuan AI. Periksa akurasi sebelum disahkan.');
      notify('Draf Berita Acara siap disunting.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyusun draf berbantuan AI.', 'error');
    } finally {
      setAiDrafting(false);
    }
  };

  const handleBulkCorrectPreview = async () => {
    if (selectedBulkDocIds.length === 0) {
      notify('Pilih minimal 1 dokumen pada daftar untuk simulasi koreksi massal.', 'info');
      return;
    }
    setBulkBusy(true);
    try {
      const res = await apiPost<NonNullable<typeof bulkPreview>>('/api/doc-center/bulk-correct-preview', {
        documentIds: selectedBulkDocIds,
        patch: {
          unitOrRegion: bulkPatch.unitOrRegion.trim() || undefined,
          signerName: bulkPatch.signerName.trim() || undefined,
          signerTitle: bulkPatch.signerTitle.trim() || undefined,
          subjectPrefix: bulkPatch.subjectPrefix.trim() || undefined,
        },
      });
      setBulkPreview(res);
      notify(`Simulasi selesai: ${res.eligibleCount} layak, ${res.skippedCount} dilewati.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mensimulasikan koreksi massal.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkCorrectCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedBulkDocIds.length === 0 || bulkReason.trim().length < 5) {
      notify('Pilih dokumen dan isi alasan koreksi massal minimal 5 karakter.', 'error');
      return;
    }
    setBulkBusy(true);
    try {
      const res = await apiPost<{ ok: boolean; updatedCount: number }>('/api/doc-center/bulk-correct-commit', {
        documentIds: selectedBulkDocIds,
        patch: {
          unitOrRegion: bulkPatch.unitOrRegion.trim() || undefined,
          signerName: bulkPatch.signerName.trim() || undefined,
          signerTitle: bulkPatch.signerTitle.trim() || undefined,
          subjectPrefix: bulkPatch.subjectPrefix.trim() || undefined,
        },
        reason: bulkReason.trim(),
      });
      notify(`Berhasil memperbarui ${res.updatedCount} dokumen draf/revisi.`, 'success');
      setSelectedBulkDocIds([]);
      setBulkPreview(null);
      setBulkReason('');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menerapkan koreksi massal.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleUploadNewVersion = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detailModalDocId) return;
    setUploadingVersion(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('changeNote', newVersionNote || 'Pembaruan revisi berkas PDF');
      const res = await fetch(apiUrl(`/api/doc-center/documents/${detailModalDocId}/upload-version`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'SATU-DPBI' },
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mengunggah versi PDF baru.');
      notify(`Versi berkas baru v${json.versionNumber} tersimpan.`, 'success');
      setNewVersionNote('');
      await Promise.all([openDocumentDetail(detailModalDocId), loadAll()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah revisi berkas.', 'error');
    } finally {
      setUploadingVersion(false);
    }
  };

  const handleUploadAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detailModalDocId) return;
    setUploadingAttachment(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(apiUrl(`/api/doc-center/documents/${detailModalDocId}/attachments`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'SATU-DPBI' },
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mengunggah lampiran pendukung.');
      notify(`Lampiran "${file.name}" ditambahkan.`, 'success');
      await openDocumentDetail(detailModalDocId);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah lampiran.', 'error');
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleDeleteAttachment = async (attachmentId: string) => {
    if (!detailModalDocId) return;
    try {
      await apiDelete(`/api/doc-center/documents/${detailModalDocId}/attachments/${attachmentId}`);
      notify('Lampiran dihapus.', 'info');
      await openDocumentDetail(detailModalDocId);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus lampiran.', 'error');
    }
  };

  const handleSubmitDocFromArchive = async (docId: string) => {
    try {
      await apiPost(`/api/doc-center/documents/${docId}/submit`, {
        note: 'Diajukan untuk peninjauan dan pengesahan resmi',
      });
      notify('Dokumen berhasil diajukan ke antrean persetujuan.', 'success');
      await Promise.all([loadAll(), detailModalDocId ? openDocumentDetail(detailModalDocId) : Promise.resolve()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengajukan dokumen.', 'error');
    }
  };

  const handleCreateTemplateVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTpl(true);
    try {
      const res = await apiPost<{ version: number }>('/api/doc-center/templates', tplForm);
      notify(`Templat ${tplForm.code} versi v${res.version} berhasil disimpan.`, 'success');
      setNewTplOpen(false);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan versi templat.', 'error');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleTestCollision = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiPost<typeof collisionResult>('/api/doc-center/numbering/test-collision', collisionForm);
      setCollisionResult(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memeriksa simulasi nomor.', 'error');
    }
  };

  const handleSaveSequenceAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seqAdjust) return;
    try {
      await apiPatch('/api/doc-center/numbering', seqAdjust);
      notify(`Nomor urut ${seqAdjust.categoryKey} (${seqAdjust.periodKey}) diperbarui.`, 'success');
      setSeqAdjust(null);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui counter penomoran.', 'error');
    }
  };

  const handleSaveFooterText = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingFooter(true);
    try {
      const res = await apiPatch<{ officialDocFooterText: string }>('/api/doc-center/settings', {
        officialDocFooterText: footerEditorText,
      });
      setFooterEditorText(res.officialDocFooterText);
      notify('Teks footer verifikasi resmi PDF berhasil diperbarui.', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan teks footer resmi.', 'error');
    } finally {
      setSavingFooter(false);
    }
  };

  const handleUploadLetterheadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !letterhead) return;
    setUploadingKopImg(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(apiUrl('/api/doc-center/letterheads/upload-image'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'SATU-DPBI' },
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mengunggah gambar kop surat.');
      setLetterhead((prev) =>
        prev ? { ...prev, headerImageFileId: json.fileId, borderStyle: 'custom_image' } : prev
      );
      notify('Gambar kop surat kustom berhasil diunggah. Klik Simpan Kop Surat untuk menerapkan.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah gambar kop surat.', 'error');
    } finally {
      setUploadingKopImg(false);
    }
  };

  const handleParseKopDocx = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !letterhead) return;
    setParsingKopDocx(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(apiUrl('/api/doc-center/letterheads/parse-docx'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'SATU-DPBI' },
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mengekstrak Kop Surat dari file DOCX.');
      const ext = json.extracted || {};
      setLetterhead((prev) =>
        prev
          ? {
              ...prev,
              orgLine1: ext.orgLine1 || prev.orgLine1,
              orgLine2: ext.orgLine2 || prev.orgLine2,
              unitName: ext.unitName ?? prev.unitName,
              addressLine: ext.addressLine ?? prev.addressLine,
              phoneLine: ext.phoneLine ?? prev.phoneLine,
              emailLine: ext.emailLine || prev.emailLine,
              websiteLine: ext.websiteLine || prev.websiteLine,
              headerImageFileId: json.logoFileId || prev.headerImageFileId,
              borderStyle: prev.borderStyle === 'custom_image' ? 'double_black' : prev.borderStyle,
            }
          : prev
      );
      notify(
        `Struktur Kop Surat berhasil diekstrak dari "${file.name}". Periksa pratinjau lalu klik Simpan.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membaca berkas DOCX Kop Surat.', 'error');
    } finally {
      setParsingKopDocx(false);
    }
  };

  const handleSaveLetterhead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!letterhead) return;
    setSavingLetterhead(true);
    try {
      const res = await apiPut<{ letterhead: LetterheadConfigRecord }>(
        `/api/doc-center/letterheads/${encodeURIComponent(letterhead.id || 'kop-dpbi-resmi')}`,
        letterhead
      );
      if (res.letterhead) setLetterhead(res.letterhead);
      notify('Konfigurasi Kop Surat & Watermark PDF Resmi berhasil diperbarui.', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan kop surat resmi.', 'error');
    } finally {
      setSavingLetterhead(false);
    }
  };

  const handleStartNewLetterhead = () => {
    const isKorwil = user?.role === 'koordinator_wilayah';
    const provCode = isKorwil ? user?.provinceCode || '' : '';
    const provName = isKorwil ? user?.provinceName || 'Wilayah' : 'Unit';
    const suffix = Date.now().toString(36).slice(-4);
    const newId = isKorwil && provCode ? `kop-korwil-${provCode.toLowerCase()}` : `kop-custom-${suffix}`;
    setLetterhead({
      id: newId,
      name: isKorwil ? `Kop Surat Wilayah ${provName}` : 'Kop Surat Khusus DPBI',
      scope: isKorwil ? 'korwil' : 'sekretariat',
      provinceCode: isKorwil ? provCode || null : null,
      orgLine1: 'DUTA PELAJAR',
      orgLine2: 'BERBUDAYA INDONESIA',
      unitName: isKorwil ? `KOORDINATOR WILAYAH ${provName.toUpperCase()}` : 'SEKRETARIAT NASIONAL DPBI',
      addressLine: '',
      phoneLine: '',
      emailLine: 'E-mail: dutapelajarberbudayaindonesia@gmail.com',
      websiteLine: 'Website: linktr.ee/dutapelajarberbudaya',
      logoUrl: '/assets/aistudio/logotp_bf31c116.png',
      borderStyle: 'double_black',
      fontFamily: 'TimesRoman',
      fontSize: 17,
      spacingPx: 6,
      textAlign: 'center',
      dividerThickness: 2,
      headerImageFileId: null,
      watermarkEnabled: true,
      watermarkText: '',
      watermarkOpacity: 15,
      watermarkSize: 36,
      watermarkPosition: 'diagonal',
      watermarkSpacing: 140,
      watermarkRepeat: true,
      watermarkSource: 'logo',
      watermarkRotation: -32,
      isDefault: false,
      updatedBy: user?.fullName || 'system',
      updatedAt: '',
    });
  };

  const handleSaveBeritaAcara = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!baForm.title.trim()) {
      notify('Judul Berita Acara wajib diisi.', 'error');
      return;
    }
    setSavingBa(true);
    try {
      const pesertaList = baForm.pesertaText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiPost<{ ok: boolean; verificationId?: string; status?: string }>('/api/doc-center/documents', {
        documentKind: 'berita_acara',
        typeCode: 'BA',
        title: baForm.title.trim(),
        subject: baForm.agenda.trim() || baForm.title.trim(),
        provinceCode: user?.role === 'koordinator_wilayah' ? user.provinceCode : baForm.provinceCode || null,
        unitOrRegion: baForm.unitOrRegion.trim() || 'Nasional',
        issuedDate: baForm.issuedDate,
        letterheadId: baForm.letterheadId || null,
        signerUserId: baForm.signerUserId || null,
        signerName: baForm.signerName || user?.fullName || 'Pejabat DPBI',
        signerTitle: baForm.signerTitle || 'Pejabat Berwenang DPBI',
        watermarkEnabled: baForm.watermarkEnabled,
        publicPreviewAllowed: baForm.publicPreviewAllowed,
        submitImmediately: baForm.submitImmediately,
        beritaAcaraData: {
          hariTanggalWaktu: baForm.hariTanggalWaktu.trim(),
          tempat: baForm.tempat.trim(),
          agenda: baForm.agenda.trim(),
          pimpinan: baForm.pimpinan.trim(),
          pesertaList,
          hasilKeputusan: baForm.hasilKeputusan.trim(),
          catatan: baForm.catatan.trim(),
        },
      });
      notify(
        res.status === 'menunggu_persetujuan_super_admin'
          ? `Berita Acara ${res.verificationId || ''} tersimpan & diajukan ke antrean persetujuan.`
          : `Draf Berita Acara ${res.verificationId || ''} berhasil disimpan.`,
        'success'
      );
      await baWorkDraft.clearServerDraft().catch(() => {});
      await loadAll();
      setActiveTab('arsip');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan Berita Acara.', 'error');
    } finally {
      setSavingBa(false);
    }
  };

  const handleExportBeritaAcaraDocx = async () => {
    setExportingBaDocx(true);
    try {
      const pesertaList = baForm.pesertaText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch(apiUrl('/api/doc-center/berita-acara/export-docx'), {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SATU-DPBI',
        },
        body: JSON.stringify({
          title: baForm.title.trim() || 'Berita Acara Resmi DPBI',
          hariTanggalWaktu: baForm.hariTanggalWaktu.trim(),
          tempat: baForm.tempat.trim(),
          agenda: baForm.agenda.trim(),
          pimpinan: baForm.pimpinan.trim(),
          provinceCode: user?.role === 'koordinator_wilayah' ? user.provinceCode : baForm.provinceCode || null,
          unitOrRegion: baForm.unitOrRegion.trim() || 'Nasional',
          pesertaList,
          hasilKeputusan: baForm.hasilKeputusan.trim(),
          catatan: baForm.catatan.trim(),
          issuedDate: baForm.issuedDate,
          letterheadId: baForm.letterheadId || null,
          signerName: baForm.signerName || user?.fullName,
          signerTitle: baForm.signerTitle || 'Pejabat Berwenang DPBI',
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Gagal mengekspor berkas DOCX.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `berita-acara-${baForm.issuedDate || 'dpbi'}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify('Berkas Berita Acara (.docx) berhasil diunduh.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengekspor Berita Acara ke DOCX.', 'error');
    } finally {
      setExportingBaDocx(false);
    }
  };

  const handleRegisterExternalDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extRegForm.title.trim() || !extRegForm.documentNumber.trim()) {
      notify('Judul dan nomor dokumen eksternal wajib diisi.', 'error');
      return;
    }
    setExtRegSaving(true);
    try {
      const payload = {
        ...extRegForm,
        externalNumber: extRegForm.documentNumber.trim(),
      };
      let jsonRes: { verificationId?: string; status?: string; error?: string };
      if (extRegFile) {
        const fd = new FormData();
        fd.append('file', extRegFile);
        fd.append('payloadJson', JSON.stringify(payload));
        const res = await fetch(apiUrl('/api/doc-center/documents/register-external'), {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'SATU-DPBI' },
          body: fd,
        });
        jsonRes = await res.json();
        if (!res.ok) throw new Error(jsonRes.error || 'Gagal mendaftarkan dokumen eksternal.');
      } else {
        jsonRes = await apiPost('/api/doc-center/documents/register-external', payload);
      }
      notify(
        `Dokumen eksternal terdaftar (${jsonRes.verificationId || ''}). Status: ${jsonRes.status || 'tercatat'}.`,
        'success'
      );
      setExtRegOpen(false);
      setExtRegFile(null);
      setExtRegForm({
        documentNumber: '',
        title: '',
        documentKind: 'sertifikat',
        issuerName: '',
        recipientName: '',
        issuedDate: new Date().toISOString().slice(0, 10),
        classification: 'internal',
        description: '',
        publicPreviewAllowed: true,
      });
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mendaftarkan dokumen eksternal.', 'error');
    } finally {
      setExtRegSaving(false);
    }
  };

  const handleCreateCertType = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = newCertForm.code.trim().toUpperCase();
    if (!/^[A-Z0-9]{2,10}$/.test(cleanCode)) {
      notify('Kode sertifikat wajib 2–10 huruf kapital atau angka tanpa spasi.', 'error');
      return;
    }
    if (newCertForm.label.trim().length < 3) {
      notify('Label nama jenis sertifikat minimal 3 karakter.', 'error');
      return;
    }
    setSavingCertType(true);
    try {
      await apiPost('/api/doc-center/certificate-types', {
        code: cleanCode,
        label: newCertForm.label.trim(),
        description: newCertForm.description.trim(),
      });
      notify(`Kode jenis sertifikat ${cleanCode} berhasil ditambahkan.`, 'success');
      setNewCertForm({ code: '', label: '', description: '' });
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambah kode jenis sertifikat.', 'error');
    } finally {
      setSavingCertType(false);
    }
  };

  const handleToggleCertTypeActive = async (ct: DocumentCertificateTypeRecord) => {
    setBusyCertCode(ct.code);
    try {
      await apiPatch(`/api/doc-center/certificate-types/${encodeURIComponent(ct.code)}`, {
        isActive: !ct.isActive,
      });
      notify(`Status kode ${ct.code} diubah menjadi ${!ct.isActive ? 'Aktif' : 'Nonaktif'}.`, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah status kode sertifikat.', 'error');
    } finally {
      setBusyCertCode(null);
    }
  };

  const handleSaveEditedCertType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCertType) return;
    setBusyCertCode(editingCertType.code);
    try {
      await apiPatch(`/api/doc-center/certificate-types/${encodeURIComponent(editingCertType.code)}`, {
        label: editingCertType.label.trim(),
        description: editingCertType.description.trim(),
        isActive: editingCertType.isActive,
      });
      notify(`Kode jenis sertifikat ${editingCertType.code} berhasil diperbarui.`, 'success');
      setEditingCertType(null);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui kode sertifikat.', 'error');
    } finally {
      setBusyCertCode(null);
    }
  };

  const handleDeleteCertType = async (ct: DocumentCertificateTypeRecord) => {
    setBusyCertCode(ct.code);
    try {
      await apiDelete(`/api/doc-center/certificate-types/${encodeURIComponent(ct.code)}`);
      notify(`Kode jenis sertifikat ${ct.code} dihapus.`, 'info');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus kode sertifikat.', 'error');
    } finally {
      setBusyCertCode(null);
    }
  };

  const handleCreateDocType = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDocType(true);
    try {
      await apiPost('/api/doc-center/doc-types', {
        ...newDocTypeForm,
        kind: newDocTypeForm.kind.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_'),
        label: newDocTypeForm.label.trim(),
        defaultLetterCode: newDocTypeForm.defaultLetterCode.trim().toUpperCase() || 'INT',
      });
      notify(`Jenis dokumen resmi "${newDocTypeForm.label}" berhasil ditambahkan.`, 'success');
      setNewDocTypeForm({
        kind: '',
        label: '',
        category: 'surat',
        numberingKind: 'surat',
        defaultLetterCode: 'INT',
        numberFormat: '[000]/DPBI/[KODE]/[ROMAWI]/[TAHUN]',
        description: '',
        fieldRules: buildDefaultFieldRulesForType({
          kind: 'surat_resmi',
          label: 'Kustom',
          defaultLetterCode: 'INT',
          numberingKind: 'surat',
          requiresActivityCode: false,
          showsRecipient: false,
          showsUnitRegion: true,
          showsBatch: false,
          showsExpiry: false,
          showsSubject: true,
          defaultOrientation: 'portrait',
        }),
      });
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambahkan jenis dokumen.', 'error');
    } finally {
      setSavingDocType(false);
    }
  };

  const handleSaveEditedDocType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDocType) return;
    setBusyDocTypeKind(editingDocType.kind);
    try {
      await apiPatch(`/api/doc-center/doc-types/${encodeURIComponent(editingDocType.kind)}`, {
        label: editingDocType.label.trim(),
        description: editingDocType.description,
        defaultLetterCode: editingDocType.defaultLetterCode,
        numberFormat: editingDocType.numberFormat,
        isActive: editingDocType.isActive,
        fieldRules: editingDocType.fieldRules,
      });
      notify(`Aturan jenis dokumen "${editingDocType.label}" disimpan.`, 'success');
      setEditingDocType(null);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui aturan jenis dokumen.', 'error');
    } finally {
      setBusyDocTypeKind(null);
    }
  };

  const handleToggleDocTypeActive = async (dt: OfficialDocumentTypeRecord) => {
    setBusyDocTypeKind(dt.kind);
    try {
      await apiPatch(`/api/doc-center/doc-types/${encodeURIComponent(dt.kind)}`, {
        isActive: !dt.isActive,
      });
      notify(`Jenis dokumen "${dt.label}" ${!dt.isActive ? 'diaktifkan' : 'dinonaktifkan'}.`, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah status jenis dokumen.', 'error');
    } finally {
      setBusyDocTypeKind(null);
    }
  };

  const handleDeleteDocType = async (dt: OfficialDocumentTypeRecord) => {
    setBusyDocTypeKind(dt.kind);
    try {
      await apiDelete(`/api/doc-center/doc-types/${encodeURIComponent(dt.kind)}`);
      notify(`Jenis dokumen kustom "${dt.label}" dihapus.`, 'info');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus jenis dokumen.', 'error');
    } finally {
      setBusyDocTypeKind(null);
    }
  };

  const filteredArchiveDocs = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    return documents.filter((d) => {
      if (archiveStatus && d.status !== archiveStatus) return false;
      if (archiveKind && d.documentKind !== archiveKind) return false;
      if (q) {
        return (
          d.title.toLowerCase().includes(q) ||
          (d.documentNumber || '').toLowerCase().includes(q) ||
          d.verificationId.toLowerCase().includes(q) ||
          d.issuerName.toLowerCase().includes(q) ||
          d.recipientName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [documents, archiveSearch, archiveStatus, archiveKind]);

  if (loading || !overview) {
    return (
      <PageContainer>
        <PageHeader title="Pusat Dokumen Resmi, TTE Internal & Verifikasi" />
        <Skeleton rows={6} />
      </PageContainer>
    );
  }

  const refreshLifecycleState = async (closeDetailIfDeletedId?: string) => {
    setLifecycleRefreshKey((k) => k + 1);
    await loadAll();
    if (detailModalDocId) {
      if (closeDetailIfDeletedId && closeDetailIfDeletedId === detailModalDocId) {
        closeDocumentDetail();
      } else {
        await openDocumentDetail(detailModalDocId);
      }
    }
  };

  const lifecycleModals = (
    <>
      <RevokeDocumentModal
        open={Boolean(revokeTarget)}
        target={revokeTarget}
        onClose={() => setRevokeTarget(null)}
        onSuccess={() => refreshLifecycleState()}
        notify={notify}
      />
      <ReissueDocumentModal
        open={Boolean(reissueTarget)}
        target={reissueTarget}
        onClose={() => setReissueTarget(null)}
        onReissued={async (newDoc) => {
          setLifecycleRefreshKey((k) => k + 1);
          await loadAll();
          await openDocumentDetail(newDoc.id);
        }}
        notify={notify}
      />
      <DeleteDocumentModal
        open={Boolean(deleteTarget)}
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onSuccess={() => refreshLifecycleState(deleteTarget?.id)}
        notify={notify}
      />
      <PermanentDeleteModal
        open={Boolean(permanentDeleteTarget)}
        target={permanentDeleteTarget}
        onClose={() => setPermanentDeleteTarget(null)}
        onSuccess={() => refreshLifecycleState(permanentDeleteTarget?.id)}
        notify={notify}
      />
      <EditPublishedDocModal
        open={Boolean(editPublishedTarget)}
        document={editPublishedTarget}
        letterheads={letterheads}
        onClose={() => setEditPublishedTarget(null)}
        onSuccess={() => refreshLifecycleState()}
        notify={notify}
      />
    </>
  );

  // Routed Full-Page Document Detail View (replaces heavy Modal)
  if (detailModalDocId && docDetail) {
    const canRestore =
      Boolean(overview.capabilities.canApproveDocs) &&
      ['ditolak', 'dicabut', 'kedaluwarsa'].includes(docDetail.document.status);
    const canRevokeThis =
      Boolean(overview.capabilities.canRevokeDocs) && docDetail.document.status === 'diterbitkan';
    const canReissueThis =
      (Boolean(overview.capabilities.canRevokeDocs) || docDetail.canEdit) &&
      ['dicabut', 'kedaluwarsa'].includes(docDetail.document.status);
    const canDeleteThis =
      Boolean(overview.capabilities.canRevokeDocs) ||
      (docDetail.canEdit &&
        !['diterbitkan', 'dicabut'].includes(docDetail.document.status) &&
        !docDetail.document.documentNumber);
    const detailModalTarget: DocLifecycleModalTarget = {
      id: docDetail.document.id,
      verificationId: docDetail.document.verificationId,
      documentNumber: docDetail.document.documentNumber,
      title: docDetail.document.title,
      status: docDetail.document.status,
    };

    return (
      <PageContainer>
        <PageShellHeader
          backLabel="Kembali ke Pusat Dokumen"
          onBack={closeDocumentDetail}
          breadcrumbs={[
            { label: 'Pusat Dokumen Resmi', onClick: closeDocumentDetail },
            { label: docDetail.document.verificationId },
          ]}
          title={docDetail.document.title}
          description={`${docDetail.document.documentNumber || 'Belum bernomor resmi'} · ${docDetail.document.verificationId} · ${docDetail.document.documentKindLabel}`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={apiUrl(`/api/doc-center/documents/${docDetail.document.id}/pdf?download=1`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" /> Unduh PDF
              </a>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const targetKey =
                    docDetail.document.status === 'diterbitkan' && docDetail.document.documentNumber
                      ? docDetail.document.documentNumber
                      : docDetail.document.verificationId;
                  const slug = encodeURIComponent(targetKey.replace(/\//g, '-'));
                  navigate(docDetail.document.status === 'diterbitkan' ? `/verify/valid/${slug}` : `/verify/invalid/${slug}`);
                }}
              >
                <ExternalLink className="w-3.5 h-3.5" /> Buka /verify
              </Button>
            </div>
          }
        />

        <div className="space-y-5 text-xs">
          <Card className="p-5 space-y-4">
            <ProcessTracker
              steps={['Draft', 'Diajukan', 'Diperiksa', 'Disetujui', 'Diterbitkan']}
              currentIndex={
                docDetail.document.status === 'diterbitkan'
                  ? 4
                  : docDetail.document.status === 'menunggu_persetujuan_super_admin'
                  ? 2
                  : docDetail.document.status === 'siap_diajukan'
                  ? 1
                  : docDetail.document.status === 'dicabut'
                  ? 4
                  : docDetail.document.status === 'ditolak'
                  ? 2
                  : docDetail.document.status === 'perlu_perbaikan'
                  ? 2
                  : 0
              }
              branchLabel={
                docDetail.document.status === 'perlu_perbaikan'
                  ? 'Perlu Perbaikan'
                  : docDetail.document.status === 'ditolak'
                  ? 'Pengajuan Ditolak'
                  : docDetail.document.status === 'dicabut'
                  ? 'Dokumen Dicabut'
                  : null
              }
              branchTone={docDetail.document.status === 'perlu_perbaikan' ? 'warning' : 'danger'}
            />

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-start pt-2">
              <div className="md:col-span-2 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusIndicator status={docDetail.document.status} />
                  {docDetail.document.submissionNumber && (
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      No. Pengajuan: {docDetail.document.submissionNumber}
                    </span>
                  )}
                  <span className="font-mono text-slate-500">Versi aktif: v{docDetail.document.currentVersion}</span>
                </div>

                {docDetail.document.finalPdfSha256 && (
                  <p className="font-mono text-[11px] break-all text-slate-600 dark:text-slate-300">
                    SHA-256 Final: {docDetail.document.finalPdfSha256}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  {docDetail.document.documentKind === 'berita_acara' && (
                    <a
                      href={apiUrl(`/api/doc-center/documents/${docDetail.document.id}/docx`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0284C7] font-semibold"
                    >
                      <Download className="w-3.5 h-3.5 text-[#0284C7]" /> Unduh Word (.docx)
                    </a>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await navigator.clipboard.writeText(docDetail.document.verificationUrl);
                      notify('Tautan verifikasi disalin.', 'success');
                    }}
                  >
                    <Copy className="w-3.5 h-3.5" /> Salin Link Verify
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShareModalOpen(true)}
                  >
                    <Link2 className="w-3.5 h-3.5 text-[#0284C7]" /> Tautan Berbagi
                  </Button>
                  {docDetail.canEdit &&
                    ['draft', 'perlu_perbaikan', 'siap_diajukan'].includes(docDetail.document.status) && (
                      <Button size="sm" onClick={() => handleSubmitDocFromArchive(docDetail.document.id)}>
                        <Send className="w-3.5 h-3.5" /> Ajukan untuk Persetujuan
                      </Button>
                    )}
                </div>

                {docDetail.canEdit &&
                  ['draft', 'perlu_perbaikan', 'siap_diajukan'].includes(docDetail.document.status) && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                      <p className="font-bold text-slate-900 dark:text-white">Unggah Revisi Berkas Baru (.pdf / .docx)</p>
                      <Input
                        label="Catatan Perubahan Versi"
                        value={newVersionNote}
                        onChange={(e) => setNewVersionNote(e.target.value)}
                        placeholder="Mis. Perbaikan lampiran halaman 2"
                      />
                      <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer font-semibold hover:border-[#0284C7]">
                        <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                        {uploadingVersion ? 'Mengunggah...' : 'Pilih PDF / DOCX Versi Baru'}
                        <input
                          type="file"
                          accept="application/pdf,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx"
                          onChange={handleUploadNewVersion}
                          className="hidden"
                        />
                      </label>
                    </div>
                  )}

                {canRestore && (
                  <form
                    onSubmit={handleRestoreDocumentStatus}
                    className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/20 p-3.5 space-y-2.5"
                  >
                    <p className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                      <RotateCcw className="w-3.5 h-3.5" /> Pemulihan Status Dokumen (Khusus Super Admin)
                    </p>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      Dokumen yang berstatus {docDetail.document.status} dapat dipulihkan menjadi &ldquo;Perlu Perbaikan&rdquo; agar dapat direvisi dan diajukan kembali. Nomor resmi yang pernah terbit tetap tercatat di audit.
                    </p>
                    <Input
                      label="Alasan Pemulihan Status *"
                      required
                      value={restoreReason}
                      onChange={(e) => setRestoreReason(e.target.value)}
                      placeholder="Minimal 5 karakter alasan pemulihan..."
                    />
                    <Button type="submit" size="sm" loading={restoringDoc}>
                      <RotateCcw className="w-3.5 h-3.5" /> Pulihkan ke Perlu Perbaikan
                    </Button>
                  </form>
                )}

                {docDetail.document.signers && docDetail.document.signers.length > 0 && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3.5 space-y-2">
                    <p className="font-bold text-slate-900 dark:text-white">
                      Status Multi-Penandatangan ({docDetail.document.signingMode === 'parallel' ? 'Paralel' : 'Berurutan'})
                    </p>
                    <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                      {docDetail.document.signers.map((sig) => (
                        <div key={sig.id} className="py-1.5 flex items-center justify-between gap-2">
                          <span>
                            #{sig.signerOrder} · <strong>{sig.signerName}</strong> ({sig.signerTitle})
                          </span>
                          <span
                            className={`font-semibold ${
                              sig.signingStatus === 'sudah_ttd'
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {sig.signingStatus === 'sudah_ttd' ? 'Sudah TTE' : 'Menunggu TTE'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {docDetail.document.status === 'dicabut' && (
                  <div
                    data-testid="detail-revoked-banner"
                    className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 space-y-1.5"
                  >
                    <p className="font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                      <Ban className="w-4 h-4 shrink-0" /> Dokumen Ini Telah Dicabut &amp; Tidak Berlaku
                    </p>
                    <p className="text-slate-700 dark:text-slate-200">
                      Dicabut oleh: <strong>{docDetail.document.revokedByName || 'Super Admin'}</strong>
                      {docDetail.document.revokedAt ? ` pada ${formatTanggalIndonesia(docDetail.document.revokedAt, true)}` : ''}
                    </p>
                    <p className="text-slate-700 dark:text-slate-200">
                      Alasan Pencabutan: <strong>{docDetail.document.revocationReasonPublic || '-'}</strong>
                    </p>
                  </div>
                )}

                {(docDetail.document.reissuedFromId || docDetail.document.replacedById) && (
                  <div className="rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/60 dark:bg-sky-950/25 p-3.5 space-y-2">
                    <p className="font-bold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                      <GitBranch className="w-4 h-4 text-[#0284C7]" /> Hubungan Riwayat Penerbitan Ulang
                    </p>
                    {docDetail.document.reissuedFromId && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-700 dark:text-slate-200">
                          Diterbitkan ulang dari: <strong>{docDetail.document.reissuedFromNumber || docDetail.document.reissuedFromId}</strong>
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openDocumentDetail(docDetail.document.reissuedFromId!)}
                        >
                          Lihat Dokumen Sebelumnya
                        </Button>
                      </div>
                    )}
                    {docDetail.document.replacedById && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-700 dark:text-slate-200">
                          Digantikan oleh: <strong>{docDetail.document.replacedByNumber || docDetail.document.replacedByVerificationId || docDetail.document.replacedById}</strong>
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openDocumentDetail(docDetail.document.replacedById!)}
                        >
                          Lihat Dokumen Pengganti
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {(canRevokeThis || canReissueThis || canDeleteThis) && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                    <p className="font-bold text-slate-900 dark:text-white">
                      Pengelolaan Keabsahan &amp; Penghapusan Dokumen
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {user?.role === 'super_admin' && docDetail.document.status === 'diterbitkan' && (
                        <Button
                          size="sm"
                          variant="outline"
                          data-testid="detail-edit-published-btn"
                          onClick={() => setEditPublishedTarget(docDetail.document)}
                        >
                          <Pencil className="w-3.5 h-3.5 text-[#0284C7]" /> Ubah Dokumen
                        </Button>
                      )}
                      {canRevokeThis && (
                        <Button
                          size="sm"
                          variant="danger"
                          data-testid="detail-revoke-btn"
                          onClick={() => setRevokeTarget(detailModalTarget)}
                        >
                          <Ban className="w-3.5 h-3.5" /> Cabut Dokumen
                        </Button>
                      )}
                      {canReissueThis && (
                        <Button
                          size="sm"
                          variant="outline"
                          data-testid="detail-reissue-btn"
                          onClick={() => setReissueTarget(detailModalTarget)}
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-[#0284C7]" /> Terbitkan Ulang
                        </Button>
                      )}
                      {canDeleteThis && (
                        <Button
                          size="sm"
                          variant="outline"
                          data-testid="detail-delete-btn"
                          onClick={() => setDeleteTarget(detailModalTarget)}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-600" /> Hapus Dokumen
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col items-center gap-2 bg-slate-50 dark:bg-slate-900/50">
                <img
                  src={apiUrl(`/api/public/verify/${encodeURIComponent(docDetail.document.verificationId)}/qr.svg`)}
                  alt={`QR ${docDetail.document.verificationId}`}
                  className="w-32 h-32 bg-white p-1.5 rounded-lg border border-slate-200"
                />
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <a
                    href={apiUrl(`/api/public/verify/${encodeURIComponent(docDetail.document.verificationId)}/qr.png?download=1`)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold hover:border-[#0284C7]"
                  >
                    <Download className="w-3 h-3 text-[#0284C7]" /> QR PNG
                  </a>
                  <a
                    href={apiUrl(`/api/public/verify/${encodeURIComponent(docDetail.document.verificationId)}/qr.svg?download=1`)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold hover:border-[#0284C7]"
                  >
                    <Download className="w-3 h-3 text-[#0284C7]" /> QR SVG
                  </a>
                </div>
                {docDetail.verification && (
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    Dicek publik: <strong>{docDetail.verification.checkCount}×</strong>
                  </p>
                )}
              </div>
            </div>
          </Card>

          <DocumentShareLinksModal
            open={shareModalOpen}
            onClose={() => setShareModalOpen(false)}
            docSource="official_documents"
            documentId={docDetail.document.id}
            documentTitle={docDetail.document.title}
          />

          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-slate-900 dark:text-white">
                Lampiran Pendukung &amp; Berkas Sumber ({docDetail.attachments?.length || 0})
              </p>
              {docDetail.canEdit &&
                !['diterbitkan', 'dicabut'].includes(docDetail.document.status) && (
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer font-semibold hover:border-[#0284C7]">
                    <Upload className="w-3 h-3 text-[#0284C7]" />
                    {uploadingAttachment ? 'Mengunggah...' : 'Tambah Lampiran'}
                    <input
                      type="file"
                      accept=".pdf,.docx,.png,.jpg,.jpeg,.webp,.xlsx,.csv"
                      onChange={handleUploadAttachment}
                      className="hidden"
                    />
                  </label>
                )}
            </div>
            {(!docDetail.attachments || docDetail.attachments.length === 0) ? (
              <p className="text-slate-500">Belum ada lampiran pendukung pada pengajuan ini.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {docDetail.attachments.map((att) => (
                  <div key={att.id} className="py-2 flex items-center justify-between gap-2">
                    <span className="truncate font-medium">
                      {att.fileName} ({(att.sizeBytes / 1024).toFixed(1)} KB)
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <a
                        href={apiUrl(`/api/doc-center/attachments/${encodeURIComponent(att.id)}/download`)}
                        className="text-[#0284C7] font-semibold hover:underline"
                      >
                        Unduh
                      </a>
                      {docDetail.canEdit &&
                        !['diterbitkan', 'dicabut'].includes(docDetail.document.status) && (
                          <button
                            type="button"
                            onClick={() => handleDeleteAttachment(att.id)}
                            className="text-rose-600 font-semibold hover:underline"
                          >
                            Hapus
                          </button>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-slate-900 dark:text-white">Riwayat Versi Berkas ({docDetail.versions.length})</p>
              {docDetail.versions.length >= 2 && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Versi pertama pembanding"
                    value={diffV1}
                    onChange={(e) => setDiffV1(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                  >
                    {docDetail.versions.map((v) => (
                      <option key={v.id} value={v.versionNumber}>
                        v{v.versionNumber}
                      </option>
                    ))}
                  </select>
                  <span className="text-slate-400">vs</span>
                  <select
                    aria-label="Versi kedua pembanding"
                    value={diffV2}
                    onChange={(e) => setDiffV2(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                  >
                    {docDetail.versions.map((v) => (
                      <option key={v.id} value={v.versionNumber}>
                        v{v.versionNumber}
                      </option>
                    ))}
                  </select>
                  <Button size="sm" variant="outline" loading={loadingDiff} onClick={handleCompareVersions}>
                    <GitCompare className="w-3.5 h-3.5" /> Bandingkan Versi
                  </Button>
                </div>
              )}
            </div>

            {diffResult && (
              <div className="rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/50 dark:bg-sky-950/20 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">
                    Perbandingan Hash &amp; Metadata: v{diffResult.v1.versionNumber} vs v{diffResult.v2.versionNumber}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      diffResult.checksumChanged
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                    }`}
                  >
                    {diffResult.checksumChanged ? 'Checksum SHA-256 Berubah' : 'Checksum Identik'}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                  {[diffResult.v1, diffResult.v2].map((ver) => (
                    <div key={ver.versionNumber} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 space-y-1">
                      <p className="font-bold text-[#0284C7]">Versi v{ver.versionNumber} · {ver.fileName}</p>
                      <p className="font-mono break-all text-slate-500">SHA-256: {ver.fileSha256}</p>
                      <p>Pengunggah: {ver.uploadedByName} · {formatTanggalIndonesia(ver.createdAt, true)}</p>
                      <p className="text-slate-600 dark:text-slate-300">Catatan: {ver.changeNote || '-'}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {docDetail.versions.map((v) => (
                <div key={v.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      v{v.versionNumber} · {v.fileName}{' '}
                      {v.isSignedFinal ? '(Salinan Final Bertanda Tangan)' : ''}
                    </p>
                    <p className="text-slate-500">{v.changeNote || 'Unggahan berkas'}</p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">
                    {formatTanggalIndonesia(v.createdAt, true)}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
        {lifecycleModals}
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Pusat Dokumen Resmi, TTE Internal & Verifikasi"
        description="Penomoran otomatis terpusat, persetujuan tunggal Super Admin, stempel TTE Internal & QR berlogo DPBI, serta generator sertifikat massal."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => navigate('/verify')}>
              <QrCode className="w-3.5 h-3.5" /> Portal Verifikasi Publik
            </Button>
            {overview.capabilities.canCreateDocs && (
              <Button size="sm" onClick={() => setActiveTab('buat')}>
                <Plus className="w-3.5 h-3.5" /> Buat Dokumen Resmi
              </Button>
            )}
          </div>
        }
      />

      <Tabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'ringkasan', label: 'Ringkasan' },
          { id: 'antrean', label: `Antrean Persetujuan (${overview.stats.waitingSuperAdmin})` },
          { id: 'buat', label: 'Buat Dokumen' },
          { id: 'berita_acara', label: 'Berita Acara (PDF & DOCX)' },
          { id: 'sertifikat', label: `Sertifikat Massal (${overview.stats.totalBatches})` },
          { id: 'inventaris_sertifikat', label: 'Inventaris Sertifikat' },
          { id: 'koreksi_massal', label: 'Koreksi Massal' },
          { id: 'arsip', label: `Arsip & Pencarian (${documents.length})` },
          { id: 'riwayat_hapus', label: 'Pencabutan & Sampah' },
          { id: 'watermark_pdf', label: 'Studio Watermark PDF' },
          { id: 'template', label: `Templat & Kop (${templates.length})` },
          { id: 'penomoran', label: 'Penomoran & Collision' },
          { id: 'audit', label: 'Riwayat Audit' },
        ]}
      />

      {/* TAB 1: RINGKASAN */}
      {activeTab === 'ringkasan' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
            <Card className="p-5 space-y-1">
              <p className="text-xs font-medium text-slate-500">Menunggu Persetujuan Super Admin</p>
              <p className="font-display text-2xl font-bold text-amber-600 dark:text-amber-400">
                {overview.stats.waitingSuperAdmin}
              </p>
              <p className="text-[11px] text-slate-500">Butuh pemeriksaan PDF &amp; pembubuhan TTE</p>
            </Card>
            <Card className="p-5 space-y-1">
              <p className="text-xs font-medium text-slate-500">Dokumen Terbit &amp; Sah</p>
              <p className="font-display text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                {overview.stats.issuedCount}
              </p>
              <p className="text-[11px] text-slate-500">Aktif di portal satu.dutapelajarberbudaya.web.id/verify</p>
            </Card>
            <Card className="p-5 space-y-1">
              <p className="text-xs font-medium text-slate-500">Draf / Perlu Perbaikan</p>
              <p className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                {overview.stats.draftCount + overview.stats.needsRevisionCount}
              </p>
              <p className="text-[11px] text-slate-500">
                Revisi: {overview.stats.needsRevisionCount} · Dicabut: {overview.stats.revokedCount}
              </p>
            </Card>
            <Card className="p-5 space-y-1">
              <p className="text-xs font-medium text-slate-500">Batch Sertifikat Massal</p>
              <p className="font-display text-2xl font-bold text-[#0284C7]">{overview.stats.totalBatches}</p>
              <p className="text-[11px] text-slate-500">Menunggu pengesahan: {overview.stats.pendingBatches}</p>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card className="p-5 space-y-3">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Tata Kelola Pengesahan &amp; Kepatuhan Domain Resmi
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Seluruh dokumen resmi menggunakan URL verifikasi tunggal{' '}
                <span className="font-mono font-semibold text-[#0284C7] break-all">
                  https://satu.dutapelajarberbudaya.web.id/verify/[ID_VERIFIKASI]
                </span>
                . Nomor urut diproses terpusat pada zona waktu Asia/Jakarta dan tidak pernah dipakai ulang meskipun
                dokumen dicabut.
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" onClick={() => setActiveTab('antrean')}>
                  <ShieldCheck className="w-3.5 h-3.5" /> Buka Antrean Persetujuan
                </Button>
                <Button size="sm" variant="outline" onClick={() => setActiveTab('sertifikat')}>
                  <Layers className="w-3.5 h-3.5" /> Generator Sertifikat Massal
                </Button>
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Aktivitas Audit Dokumen Terakhir
              </h2>
              {overview.recentAudit.length === 0 ? (
                <p className="text-xs text-slate-500">Belum ada catatan aktivitas dokumen.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {overview.recentAudit.slice(0, 5).map((a) => (
                    <div key={a.id} className="py-2 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-[#0284C7]">{a.action}</p>
                        <p className="text-slate-600 dark:text-slate-300 truncate">{a.note || a.actorName}</p>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-slate-400 shrink-0">
                        {formatTanggalIndonesia(a.createdAt, true)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: ANTREAN PERSETUJUAN (SUPER ADMIN & KORWIL WILAYAH) */}
      {activeTab === 'antrean' && (
        <SuperAdminReviewTab
          documents={documents}
          canApprove={overview.capabilities.canApproveDocs}
          canRevoke={overview.capabilities.canRevokeDocs}
          canManageNumbering={overview.capabilities.canManageNumbering}
          approvalScope={overview.capabilities.approvalScope}
          signerCandidates={overview.signerCandidates}
          onRefresh={loadAll}
          notify={notify}
          onOpenVerify={(vid) => {
            const matched = documents.find((doc) => doc.verificationId === vid);
            const idOrNum = matched?.status === 'diterbitkan' && matched.documentNumber ? matched.documentNumber : vid;
            const slug = encodeURIComponent(idOrNum.replace(/\//g, '-'));
            const pathStr =
              matched?.status === 'diterbitkan'
                ? `/verify/valid/${slug}`
                : `/verify/invalid/${slug}`;
            navigate(pathStr);
          }}
        />
      )}

      {/* TAB 3: BUAT DOKUMEN */}
      {activeTab === 'buat' && (
        <Card className="p-5 sm:p-6 space-y-5 max-w-4xl">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FilePlus2 className="w-5 h-5 text-[#0284C7]" /> Buat Pengajuan Dokumen Resmi Baru
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Anda dapat menghasilkan PDF otomatis dari templat resmi SATU DPBI atau mengunggah berkas PDF naskah Anda
                sendiri untuk diperiksa dan disahkan Super Admin.
              </p>
            </div>
            <AutosaveBadge status={docWorkDraft.status} lastSavedAt={docWorkDraft.lastSavedAt} />
          </div>

          <DraftRecoveryAndConflictBanner
            serverDraft={docWorkDraft.serverDraft}
            conflictInfo={docWorkDraft.conflictInfo}
            onRecover={docWorkDraft.recoverServerDraft}
            onDismiss={docWorkDraft.dismissServerDraft}
            onReloadLatest={() => void docWorkDraft.reloadLatestAfterConflict()}
            onForceOverwrite={() => void docWorkDraft.forceSaveDraft()}
          />

          <PdfExtractHelper
            existingValues={{
              title: createForm.title,
              subject: createForm.subject,
              applicantName: createForm.recipientName,
              eventDate: createForm.issuedDate,
              location: createForm.unitOrRegion,
              summary: createForm.description,
            }}
            onApplyFields={(fields) => {
              setCreateForm((prev) => ({
                ...prev,
                title: fields.title ?? prev.title,
                subject: fields.subject ?? prev.subject,
                recipientName: fields.applicantName ?? prev.recipientName,
                issuedDate: fields.eventDate ?? prev.issuedDate,
                unitOrRegion: fields.location ?? prev.unitOrRegion,
                description: fields.summary ?? prev.description,
              }));
              notify('Field terpilih dari PDF diterapkan ke formulir.', 'success');
            }}
          />

          <form onSubmit={handleCreateDocument} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Select
                label="Jenis Dokumen Resmi *"
                value={createForm.documentKind}
                onChange={(e) => handleKindChange(e.target.value as OfficialDocumentKind)}
              >
                {activeDocumentTypes.map((t) => (
                  <option key={t.kind} value={t.kind}>
                    {t.label} ({t.numberingKind})
                  </option>
                ))}
              </Select>

              {selectedTypeDef?.numberingKind === 'sertifikat' ? (
                <Select
                  label="Kode Jenis Sertifikat *"
                  value={createForm.typeCode}
                  onChange={(e) => setCreateForm({ ...createForm, typeCode: e.target.value })}
                >
                  {activeCertificateTypes.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.label}
                    </option>
                  ))}
                </Select>
              ) : selectedTypeDef?.numberingKind === 'proposal' ? (
                <Select
                  label="Kode Program / Kegiatan Proposal *"
                  value={createForm.activityCode || 'PRO-SOS'}
                  onChange={(e) =>
                    setCreateForm({
                      ...createForm,
                      activityCode: e.target.value,
                      typeCode: e.target.value.replace(/^PRO-/, ''),
                    })
                  }
                >
                  {PROPOSAL_ACTIVITY_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.label}
                    </option>
                  ))}
                </Select>
              ) : (
                <Select
                  label="Kode Jenis Surat / Dokumen *"
                  value={createForm.typeCode}
                  onChange={(e) => setCreateForm({ ...createForm, typeCode: e.target.value })}
                >
                  {LETTER_TYPE_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.label}
                    </option>
                  ))}
                </Select>
              )}

              <Input
                label="Judul Dokumen *"
                required
                value={createForm.title}
                onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })}
                placeholder="Mis. Surat Keputusan Pengurus Nasional Periode 2026"
              />
              {getFieldRule('subject') !== 'hidden' && (
                <Input
                  label={getFieldRule('subject') === 'required' ? 'Perihal / Subjek *' : 'Perihal / Subjek'}
                  required={getFieldRule('subject') === 'required'}
                  value={createForm.subject}
                  onChange={(e) => setCreateForm({ ...createForm, subject: e.target.value })}
                  placeholder="Ringkasan perihal naskah"
                />
              )}
              {getFieldRule('recipientName') !== 'hidden' && (
                <Input
                  label={getFieldRule('recipientName') === 'required' ? 'Nama Penerima / Tujuan *' : 'Nama Penerima / Tujuan (Opsional)'}
                  required={getFieldRule('recipientName') === 'required'}
                  value={createForm.recipientName}
                  onChange={(e) => setCreateForm({ ...createForm, recipientName: e.target.value })}
                />
              )}
              {getFieldRule('scope') !== 'hidden' && (
                <Select
                  label={getFieldRule('scope') === 'required' ? 'Cakupan Wilayah Dokumen *' : 'Cakupan Wilayah Dokumen'}
                  disabled={user?.role === 'koordinator_wilayah'}
                  value={createForm.provinceCode}
                  onChange={(e) => {
                    const pCode = e.target.value;
                    const prov = INDONESIA_PROVINCES.find((p) => p.code === pCode);
                    setCreateForm({
                      ...createForm,
                      provinceCode: pCode,
                      unitOrRegion: prov ? prov.name : 'Nasional',
                    });
                  }}
                >
                  <option value="">Tingkat Nasional (Persetujuan Super Admin)</option>
                  {INDONESIA_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>
                      Wilayah: {p.name}
                    </option>
                  ))}
                </Select>
              )}
              {getFieldRule('unitOrRegion') !== 'hidden' && (
                <Input
                  label={getFieldRule('unitOrRegion') === 'required' ? 'Unit / Wilayah Penerbit *' : 'Unit / Wilayah Penerbit'}
                  required={getFieldRule('unitOrRegion') === 'required'}
                  value={createForm.unitOrRegion}
                  onChange={(e) => setCreateForm({ ...createForm, unitOrRegion: e.target.value })}
                />
              )}
              {getFieldRule('batchCode') !== 'hidden' && (
                <Input
                  label={getFieldRule('batchCode') === 'required' ? 'Kode Angkatan / Batch *' : 'Kode Angkatan / Batch'}
                  required={getFieldRule('batchCode') === 'required'}
                  value={createForm.batchCode}
                  onChange={(e) => setCreateForm({ ...createForm, batchCode: e.target.value })}
                />
              )}
              <Select
                label="Templat Tata Letak Resmi"
                value={createForm.templateId}
                onChange={(e) => setCreateForm({ ...createForm, templateId: e.target.value })}
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.orientation}, v{t.version})
                  </option>
                ))}
              </Select>
              {getFieldRule('signerInfo') !== 'hidden' && (
                <Select
                  label={getFieldRule('signerInfo') === 'required' ? 'Penandatangan Resmi *' : 'Penandatangan Resmi'}
                  value={createForm.signerUserId}
                  onChange={(e) => {
                    const found = overview.signerCandidates.find((s) => s.userId === e.target.value);
                    setCreateForm({
                      ...createForm,
                      signerUserId: e.target.value,
                      signerName: found?.fullName || createForm.signerName,
                      signerTitle: found?.positionTitle || createForm.signerTitle,
                    });
                  }}
                >
                  {overview.signerCandidates.map((s) => (
                    <option key={s.userId} value={s.userId}>
                      {s.fullName} — {s.positionTitle}
                    </option>
                  ))}
                </Select>
              )}
              <Select
                label="Kop Surat yang Digunakan"
                value={createForm.letterheadId}
                onChange={(e) => setCreateForm({ ...createForm, letterheadId: e.target.value })}
              >
                {letterheads.map((lhItem) => (
                  <option key={lhItem.id} value={lhItem.id}>
                    {lhItem.name} ({lhItem.scope})
                  </option>
                ))}
              </Select>
              {getFieldRule('documentDate') !== 'hidden' && (
                <Input
                  label={getFieldRule('documentDate') === 'required' ? 'Tanggal Rencana Terbit *' : 'Tanggal Rencana Terbit'}
                  type="date"
                  required={getFieldRule('documentDate') === 'required'}
                  value={createForm.issuedDate}
                  onChange={(e) => setCreateForm({ ...createForm, issuedDate: e.target.value })}
                />
              )}
              {selectedTypeDef?.showsExpiry && (
                <Input
                  label="Masa Berlaku / Berakhir (Opsional)"
                  type="date"
                  value={createForm.expiresAt}
                  onChange={(e) => setCreateForm({ ...createForm, expiresAt: e.target.value })}
                />
              )}
            </div>

            {getFieldRule('description') !== 'hidden' && (
              <Textarea
                label={
                  getFieldRule('description') === 'required'
                    ? 'Isi / Deskripsi Naskah Resmi (Wajib) *'
                    : 'Isi / Deskripsi Naskah Resmi (untuk pembuatan PDF otomatis dari templat)'
                }
                required={getFieldRule('description') === 'required'}
                rows={4}
                value={createForm.description}
                onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
                placeholder="Tuliskan isi pokok surat, ketetapan, atau catatan pengesahan dokumen..."
              />
            )}

            {getFieldRule('draftFile') !== 'hidden' && (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-4 space-y-2 text-xs">
                <p className="font-semibold text-slate-700 dark:text-slate-200">
                  Atau Unggah Berkas Naskah Sendiri — PDF atau DOCX ({getFieldRule('draftFile') === 'required' ? 'Wajib' : 'Opsional'})
                </p>
                <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer hover:border-[#0284C7] font-semibold">
                  <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                  {uploadPdfFile ? `Berkas Dipilih: ${uploadPdfFile.name}` : 'Pilih Berkas PDF / DOCX (.pdf, .docx)'}
                  <input
                    type="file"
                    accept="application/pdf,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx"
                    onChange={(e) => setUploadPdfFile(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
                {uploadPdfFile && (
                  <button
                    type="button"
                    onClick={() => setUploadPdfFile(null)}
                    className="ml-3 text-rose-600 font-semibold hover:underline"
                  >
                    Batalkan unggahan file (pakai templat)
                  </button>
                )}
                <p className="text-[11px] text-slate-500">
                  Untuk unggahan DOCX, sistem otomatis memvalidasi keutuhan struktur OpenXML bebas makro dan menghasilkan salinan pratinjau PDF untuk penempatan QR pengesahan.
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="space-y-1.5 text-xs">
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={createForm.watermarkEnabled}
                    onChange={(e) => setCreateForm({ ...createForm, watermarkEnabled: e.target.checked })}
                  />
                  <span>Beri watermark diagonal resmi (~15% opasitas) pada salinan PDF templat</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={createForm.publicPreviewAllowed}
                    onChange={(e) => setCreateForm({ ...createForm, publicPreviewAllowed: e.target.checked })}
                  />
                  <span>Izinkan pratinjau PDF publik setelah disahkan pada halaman verifikasi</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-900 dark:text-white">
                  <input
                    type="checkbox"
                    checked={createForm.submitImmediately}
                    onChange={(e) => setCreateForm({ ...createForm, submitImmediately: e.target.checked })}
                  />
                  <span>Langsung ajukan ke antrean pemeriksaan &amp; pengesahan berwenang</span>
                </label>
              </div>
              <Button type="submit" loading={creatingDoc}>
                <Send className="w-4 h-4" /> Simpan &amp; Proses Dokumen
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* TAB 3B: BERITA ACARA DEDICATED GENERATOR (PDF & DOCX + LIVE PREVIEW) */}
      {activeTab === 'berita_acara' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <Card className="xl:col-span-7 p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileText className="w-5 h-5 text-[#0284C7]" /> Generator Berita Acara Resmi (PDF &amp; Word .docx)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Susun Berita Acara rapat, kegiatan lapangan, atau serah terima jabatan dengan Kop Surat terpilih, penomoran otomatis, serta ekspor langsung ke Word (.docx) dan PDF resmi.
                </p>
              </div>
              <AutosaveBadge status={baWorkDraft.status} lastSavedAt={baWorkDraft.lastSavedAt} />
            </div>

            <DraftRecoveryAndConflictBanner
              serverDraft={baWorkDraft.serverDraft}
              conflictInfo={baWorkDraft.conflictInfo}
              onRecover={baWorkDraft.recoverServerDraft}
              onDismiss={baWorkDraft.dismissServerDraft}
              onReloadLatest={() => void baWorkDraft.reloadLatestAfterConflict()}
              onForceOverwrite={() => void baWorkDraft.forceSaveDraft()}
            />

            <PdfExtractHelper
              existingValues={{
                title: baForm.title,
                subject: baForm.agenda,
                location: baForm.tempat,
                applicantName: baForm.pimpinan,
                eventDate: baForm.issuedDate,
                summary: baForm.hasilKeputusan,
              }}
              onApplyFields={(fields) => {
                setBaForm((prev) => ({
                  ...prev,
                  title: fields.title ?? prev.title,
                  agenda: fields.subject ?? prev.agenda,
                  tempat: fields.location ?? prev.tempat,
                  pimpinan: fields.applicantName ?? prev.pimpinan,
                  issuedDate: fields.eventDate ?? prev.issuedDate,
                  hasilKeputusan: fields.summary ?? prev.hasilKeputusan,
                }));
                notify('Field terpilih dari PDF diterapkan ke Berita Acara.', 'success');
              }}
            />

            <form onSubmit={handleSaveBeritaAcara} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Judul Berita Acara *"
                  required
                  value={baForm.title}
                  onChange={(e) => setBaForm({ ...baForm, title: e.target.value })}
                />
                <Select
                  label="Kop Surat yang Digunakan"
                  value={baForm.letterheadId}
                  onChange={(e) => setBaForm({ ...baForm, letterheadId: e.target.value })}
                >
                  {letterheads.map((lhItem) => (
                    <option key={lhItem.id} value={lhItem.id}>
                      {lhItem.name} ({lhItem.scope})
                    </option>
                  ))}
                </Select>
                <Input
                  label="Hari / Tanggal / Waktu Pelaksanaan *"
                  required
                  value={baForm.hariTanggalWaktu}
                  onChange={(e) => setBaForm({ ...baForm, hariTanggalWaktu: e.target.value })}
                  placeholder="Mis. Jumat, 11 Desember 2026, Pukul 14.00 WIB"
                />
                <Input
                  label="Tempat / Lokasi *"
                  required
                  value={baForm.tempat}
                  onChange={(e) => setBaForm({ ...baForm, tempat: e.target.value })}
                  placeholder="Mis. Aula Sekretariat DPBI / Daring Zoom"
                />
                <Input
                  label="Agenda / Nama Kegiatan *"
                  required
                  value={baForm.agenda}
                  onChange={(e) => setBaForm({ ...baForm, agenda: e.target.value })}
                />
                <Input
                  label="Pimpinan Rapat / Penanggung Jawab *"
                  required
                  value={baForm.pimpinan}
                  onChange={(e) => setBaForm({ ...baForm, pimpinan: e.target.value })}
                />
                <Select
                  label="Cakupan Wilayah"
                  disabled={user?.role === 'koordinator_wilayah'}
                  value={baForm.provinceCode}
                  onChange={(e) => {
                    const pCode = e.target.value;
                    const prov = INDONESIA_PROVINCES.find((p) => p.code === pCode);
                    setBaForm({
                      ...baForm,
                      provinceCode: pCode,
                      unitOrRegion: prov ? prov.name : 'Nasional',
                    });
                  }}
                >
                  <option value="">Tingkat Nasional</option>
                  {INDONESIA_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>
                      Wilayah: {p.name}
                    </option>
                  ))}
                </Select>
                <Input
                  label="Unit / Wilayah Penerbit"
                  value={baForm.unitOrRegion}
                  onChange={(e) => setBaForm({ ...baForm, unitOrRegion: e.target.value })}
                />
                <Select
                  label="Penandatangan Resmi"
                  value={baForm.signerUserId}
                  onChange={(e) => {
                    const found = overview.signerCandidates.find((s) => s.userId === e.target.value);
                    setBaForm({
                      ...baForm,
                      signerUserId: e.target.value,
                      signerName: found?.fullName || baForm.signerName,
                      signerTitle: found?.positionTitle || baForm.signerTitle,
                    });
                  }}
                >
                  {overview.signerCandidates.map((s) => (
                    <option key={s.userId} value={s.userId}>
                      {s.fullName} — {s.positionTitle}
                    </option>
                  ))}
                </Select>
                <Input
                  label="Tanggal Berita Acara"
                  type="date"
                  value={baForm.issuedDate}
                  onChange={(e) => setBaForm({ ...baForm, issuedDate: e.target.value })}
                />
              </div>

              <Textarea
                label="Daftar Peserta / Pihak yang Hadir (satu nama per baris)"
                rows={3}
                value={baForm.pesertaText}
                onChange={(e) => setBaForm({ ...baForm, pesertaText: e.target.value })}
                placeholder={'Ketua Umum DPBI\nSekretaris Jenderal DPBI\nKoordinator Wilayah Jawa Barat'}
              />
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-semibold text-slate-800 dark:text-slate-200">
                    Hasil Pembahasan &amp; Keputusan *
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={aiDrafting}
                    onClick={handleDraftBaWithAi}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#0284C7]" /> Bantu Susun Draf (AI)
                  </Button>
                </div>
                <Textarea
                  rows={4}
                  required
                  value={baForm.hasilKeputusan}
                  onChange={(e) => setBaForm({ ...baForm, hasilKeputusan: e.target.value })}
                  placeholder="Tuliskan poin keputusan resmi yang disepakati..."
                />
                {aiDisclaimer && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-lg px-2.5 py-1.5">
                    {aiDisclaimer}
                  </p>
                )}
              </div>
              <Textarea
                label="Catatan Tambahan (Opsional)"
                rows={2}
                value={baForm.catatan}
                onChange={(e) => setBaForm({ ...baForm, catatan: e.target.value })}
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 cursor-pointer font-medium">
                    <input
                      type="checkbox"
                      checked={baForm.watermarkEnabled}
                      onChange={(e) => setBaForm({ ...baForm, watermarkEnabled: e.target.checked })}
                    />
                    <span>Sertakan watermark resmi (~15% opasitas) pada PDF</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-900 dark:text-white">
                    <input
                      type="checkbox"
                      checked={baForm.submitImmediately}
                      onChange={(e) => setBaForm({ ...baForm, submitImmediately: e.target.checked })}
                    />
                    <span>Langsung ajukan ke antrean pengesahan berwenang</span>
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    loading={exportingBaDocx}
                    onClick={handleExportBeritaAcaraDocx}
                  >
                    <Download className="w-3.5 h-3.5" /> Unduh Word (.docx)
                  </Button>
                  <Button type="submit" loading={savingBa}>
                    <Send className="w-3.5 h-3.5" /> Simpan &amp; Proses PDF
                  </Button>
                </div>
              </div>
            </form>
          </Card>

          {/* Live A4 Preview Berita Acara */}
          <Card className="xl:col-span-5 p-5 space-y-3 bg-slate-50 dark:bg-slate-950/60">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-[#0284C7]">
                Pratinjau Dokumen Berita Acara
              </p>
              <span className="text-[11px] font-mono text-slate-500">A4 Portrait</span>
            </div>
            {(() => {
              const previewLh =
                letterheads.find((l) => l.id === baForm.letterheadId) || letterhead || letterheads[0] || null;
              const peserta = baForm.pesertaText
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean);
              const alignCls = previewLh?.textAlign === 'left' ? 'text-left' : 'text-center';
              const fontCls = previewLh?.fontFamily === 'Helvetica' ? 'font-sans' : 'font-serif';
              return (
                <div className="relative rounded-xl bg-white text-slate-900 border border-slate-200 shadow-sm p-5 text-[11px] leading-relaxed overflow-hidden">
                  {baForm.watermarkEnabled && previewLh?.watermarkEnabled !== false && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center justify-center select-none"
                      style={{ opacity: Math.min(0.35, Math.max(0.05, (previewLh?.watermarkOpacity ?? 15) / 100)) }}
                    >
                      <img
                        src="/assets/aistudio/logotp_bf31c116.png"
                        alt=""
                        className="w-36 h-36 object-contain grayscale -rotate-12"
                      />
                    </div>
                  )}
                  <div
                    className={`relative pb-3 mb-3 ${
                      previewLh?.borderStyle === 'single_navy'
                        ? 'border-b-2 border-slate-900'
                        : 'border-b-4 border-double border-slate-900'
                    }`}
                  >
                    <div className={`flex items-center gap-3 ${previewLh?.textAlign === 'left' ? 'justify-start' : 'justify-center'}`}>
                      <img
                        src={
                          previewLh?.headerImageFileId
                            ? apiUrl(`/api/files/${encodeURIComponent(previewLh.headerImageFileId)}/preview`)
                            : '/assets/aistudio/logotp_bf31c116.png'
                        }
                        alt="Logo Kop Surat"
                        className="w-11 h-11 object-contain shrink-0"
                      />
                      <div className={`${alignCls} ${fontCls} min-w-0`}>
                        <p className="font-bold text-xs tracking-wide uppercase">
                          {previewLh?.orgLine1 || 'DUTA PELAJAR'}
                        </p>
                        <p className="font-bold text-xs tracking-wide uppercase">
                          {previewLh?.orgLine2 || 'BERBUDAYA INDONESIA'}
                        </p>
                        {previewLh?.unitName && (
                          <p className="text-[10px] font-bold text-[#0284C7] uppercase">{previewLh.unitName}</p>
                        )}
                        {previewLh?.addressLine && <p className="text-[9px] text-slate-600">{previewLh.addressLine}</p>}
                        <p className="text-[9px] italic text-blue-700">
                          {[previewLh?.phoneLine, previewLh?.emailLine || 'E-mail: dutapelajarberbudayaindonesia@gmail.com']
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="relative space-y-2.5">
                    <div className="text-center">
                      <p className="font-bold text-xs tracking-wider uppercase">BERITA ACARA</p>
                      <p className="font-semibold text-slate-800">{baForm.title || 'Judul Berita Acara'}</p>
                      <p className="text-[10px] text-slate-500 font-mono">Nomor: [Dialokasikan saat pengesahan]</p>
                    </div>
                    <div className="rounded-lg border border-slate-200 divide-y divide-slate-200 text-[10px]">
                      <div className="grid grid-cols-3 p-1.5 gap-2">
                        <span className="font-semibold text-slate-500">Hari/Tanggal</span>
                        <span className="col-span-2">{baForm.hariTanggalWaktu || '-'}</span>
                      </div>
                      <div className="grid grid-cols-3 p-1.5 gap-2">
                        <span className="font-semibold text-slate-500">Tempat</span>
                        <span className="col-span-2">{baForm.tempat || '-'}</span>
                      </div>
                      <div className="grid grid-cols-3 p-1.5 gap-2">
                        <span className="font-semibold text-slate-500">Agenda</span>
                        <span className="col-span-2">{baForm.agenda || '-'}</span>
                      </div>
                      <div className="grid grid-cols-3 p-1.5 gap-2">
                        <span className="font-semibold text-slate-500">Pimpinan / PJ</span>
                        <span className="col-span-2">{baForm.pimpinan || '-'}</span>
                      </div>
                    </div>
                    {peserta.length > 0 && (
                      <div>
                        <p className="font-bold text-[10px] uppercase text-slate-600">Peserta Hadir:</p>
                        <ol className="list-decimal list-inside text-[10px] text-slate-700">
                          {peserta.slice(0, 6).map((p, idx) => (
                            <li key={idx}>{p}</li>
                          ))}
                          {peserta.length > 6 && <li>... +{peserta.length - 6} peserta lainnya</li>}
                        </ol>
                      </div>
                    )}
                    <div>
                      <p className="font-bold text-[10px] uppercase text-slate-600">Hasil &amp; Keputusan:</p>
                      <p className="text-[10px] text-slate-700 whitespace-pre-line">
                        {baForm.hasilKeputusan || 'Hasil pembahasan dan keputusan akan tampil di sini.'}
                      </p>
                    </div>
                    <div className="pt-4 text-right text-[10px]">
                      <p>
                        {baForm.unitOrRegion || 'Jakarta'}, {formatTanggalIndonesia(baForm.issuedDate)}
                      </p>
                      <p className="font-semibold">{baForm.signerTitle || 'Pejabat Berwenang DPBI'}</p>
                      <p className="font-bold mt-6 underline">{baForm.signerName || user?.fullName}</p>
                    </div>
                  </div>
                </div>
              );
            })()}
          </Card>
        </div>
      )}

      {/* TAB 4: SERTIFIKAT MASSAL */}
      {activeTab === 'sertifikat' && (
        <BulkCertificatesTab
          templates={templates}
          certificateTypes={activeCertificateTypes}
          signerCandidates={overview.signerCandidates}
          canCreateBatch={overview.capabilities.canRunBulkCertificates}
          canApproveBatch={overview.capabilities.canApproveDocs}
          notify={notify}
          onRefreshAll={loadAll}
          onOpenVerify={(vid) => navigate(`/verify/valid/${encodeURIComponent(vid)}`)}
        />
      )}

      {/* TAB 4B: INVENTARIS SERTIFIKAT */}
      {activeTab === 'inventaris_sertifikat' && (
        <div className="space-y-4">
          <Card className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <Input
              label="Cari Penerima / Nomor"
              value={certQuery}
              onChange={(e) => setCertQuery(e.target.value)}
              placeholder="Nama, nomor, ID verify..."
            />
            <Select label="Status Sertifikat" value={certStatusFilter} onChange={(e) => setCertStatusFilter(e.target.value)}>
              <option value="">Semua Status</option>
              <option value="diterbitkan">Diterbitkan</option>
              <option value="menunggu_persetujuan_super_admin">Menunggu Pengesahan</option>
              <option value="dicabut">Dicabut</option>
            </Select>
            <Input
              label="Tahun"
              value={certYearFilter}
              onChange={(e) => setCertYearFilter(e.target.value)}
              placeholder="2026"
            />
            <Input
              label="Kode Angkatan / Batch"
              value={certBatchFilter}
              onChange={(e) => setCertBatchFilter(e.target.value.toUpperCase())}
              placeholder="A4"
            />
            <Button size="sm" onClick={loadCertInventory} loading={certInvLoading}>
              <Search className="w-3.5 h-3.5" /> Filter Inventaris
            </Button>
          </Card>

          <Card className="p-5">
            {certInvLoading ? (
              <Skeleton rows={5} />
            ) : certInventory.length === 0 ? (
              <EmptyState
                variant="document"
                title="Belum ada data sertifikat cocok"
                description="Sesuaikan filter pencarian atau terbitkan sertifikat tunggal/massal untuk mengisi inventaris."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Nomor Sertifikat</th>
                      <th className="py-2 pr-4">Penerima &amp; Kegiatan</th>
                      <th className="py-2 pr-4">Angkatan</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {certInventory.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 pr-4">
                          <p className="font-mono font-bold text-[#0284C7]">{c.documentNumber || 'Menunggu Nomor'}</p>
                          <p className="font-mono text-[11px] text-slate-500">{c.verificationId}</p>
                        </td>
                        <td className="py-2.5 pr-4">
                          <p className="font-semibold text-slate-900 dark:text-white">{c.recipientName || '-'}</p>
                          <p className="text-[11px] text-slate-500">{c.title}</p>
                        </td>
                        <td className="py-2.5 pr-4 font-mono">{c.batchCode || '-'}</td>
                        <td className="py-2.5 pr-4"><StatusIndicator status={c.status} /></td>
                        <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                          <Button size="sm" variant="outline" onClick={() => openDocumentDetail(c.id)}>
                            <Eye className="w-3.5 h-3.5" /> Rincian
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => navigate(`/verify/valid/${encodeURIComponent((c.documentNumber || c.verificationId).replace(/\//g, '-'))}`)}
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Verify
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 4C: KOREKSI MASSAL DOKUMEN DRAF / REVISI */}
      {activeTab === 'koreksi_massal' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Koreksi Metadata Massal (Dry-Run &amp; Commit Terkendali)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Hanya dokumen berstatus <strong>Draft</strong>, <strong>Perlu Perbaikan</strong>, atau <strong>Siap Diajukan</strong> yang dapat dikoreksi massal. Dokumen yang sudah terbit resmi tetap terkunci (immutable).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <Input
                label="Ubah Unit / Wilayah (Opsional)"
                value={bulkPatch.unitOrRegion}
                onChange={(e) => setBulkPatch({ ...bulkPatch, unitOrRegion: e.target.value })}
                placeholder="Mis. Wilayah Jawa Barat"
              />
              <Input
                label="Ubah Nama Penandatangan (Opsional)"
                value={bulkPatch.signerName}
                onChange={(e) => setBulkPatch({ ...bulkPatch, signerName: e.target.value })}
              />
              <Input
                label="Ubah Jabatan Penandatangan (Opsional)"
                value={bulkPatch.signerTitle}
                onChange={(e) => setBulkPatch({ ...bulkPatch, signerTitle: e.target.value })}
              />
              <Input
                label="Awalan Subjek Baru (Opsional)"
                value={bulkPatch.subjectPrefix}
                onChange={(e) => setBulkPatch({ ...bulkPatch, subjectPrefix: e.target.value })}
                placeholder="Mis. [REVISI]"
              />
            </div>

            <div className="overflow-x-auto max-h-72 border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 px-3">Pilih</th>
                    <th className="py-2 pr-3">Judul &amp; Verifikasi</th>
                    <th className="py-2 pr-3">Unit/Wilayah</th>
                    <th className="py-2 pr-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {documents.slice(0, 60).map((d) => {
                    const checked = selectedBulkDocIds.includes(d.id);
                    return (
                      <tr key={d.id}>
                        <td className="py-2 px-3">
                          <input
                            type="checkbox"
                            aria-label={`Pilih ${d.title}`}
                            checked={checked}
                            onChange={(e) =>
                              setSelectedBulkDocIds((prev) =>
                                e.target.checked ? [...prev, d.id] : prev.filter((id) => id !== d.id)
                              )
                            }
                          />
                        </td>
                        <td className="py-2 pr-3">
                          <p className="font-semibold text-slate-900 dark:text-white">{d.title}</p>
                          <p className="font-mono text-[11px] text-slate-500">{d.verificationId}</p>
                        </td>
                        <td className="py-2 pr-3">{d.unitOrRegion || '-'}</td>
                        <td className="py-2 pr-3"><StatusIndicator status={d.status} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-500 tabular-nums">
                {selectedBulkDocIds.length} dokumen dipilih
              </span>
              <Button type="button" variant="outline" loading={bulkBusy} onClick={handleBulkCorrectPreview}>
                <Eye className="w-3.5 h-3.5" /> Simulasikan Dry-Run
              </Button>
            </div>

            {bulkPreview && (
              <form onSubmit={handleBulkCorrectCommit} className="rounded-xl border border-sky-200 dark:border-sky-800/60 bg-sky-50/40 dark:bg-sky-950/20 p-4 space-y-3 text-xs">
                <p className="font-bold text-slate-900 dark:text-white tabular-nums">
                  Hasil Simulasi: <span className="text-emerald-600">{bulkPreview.eligibleCount} layak diubah</span> ·{' '}
                  <span className="text-amber-600">{bulkPreview.skippedCount} dilewati (immutable)</span>
                </p>
                {bulkPreview.skipped.length > 0 && (
                  <ul className="list-disc list-inside text-[11px] text-amber-700 dark:text-amber-300 space-y-0.5">
                    {bulkPreview.skipped.slice(0, 5).map((s) => (
                      <li key={s.id}>{s.title} — {s.reason}</li>
                    ))}
                  </ul>
                )}
                {bulkPreview.eligibleCount > 0 && (
                  <>
                    <Input
                      label="Alasan Koreksi Massal (Wajib dicatat di audit log) *"
                      required
                      value={bulkReason}
                      onChange={(e) => setBulkReason(e.target.value)}
                      placeholder="Mis. Penyesuaian nomenklatur Korwil Jawa Barat 2026"
                    />
                    <Button type="submit" loading={bulkBusy}>
                      <CheckCircle2 className="w-3.5 h-3.5" /> Terapkan Koreksi ke {bulkPreview.eligibleCount} Dokumen
                    </Button>
                  </>
                )}
              </form>
            )}
          </Card>
        </div>
      )}

      {/* TAB 5: ARSIP & PENCARIAN */}
      {activeTab === 'arsip' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={archiveSearch}
                onChange={(e) => setArchiveSearch(e.target.value)}
                placeholder="Cari nomor dokumen, ID verifikasi, judul, atau penerima..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <Select
              aria-label="Filter status dokumen"
              value={archiveStatus}
              onChange={(e) => setArchiveStatus(e.target.value)}
            >
              <option value="">Semua Status</option>
              <option value="draft">Draft</option>
              <option value="menunggu_persetujuan_super_admin">Menunggu Super Admin</option>
              <option value="perlu_perbaikan">Perlu Perbaikan</option>
              <option value="diterbitkan">Diterbitkan</option>
              <option value="ditolak">Ditolak</option>
              <option value="dicabut">Dicabut</option>
            </Select>
            <Select
              aria-label="Filter jenis dokumen"
              value={archiveKind}
              onChange={(e) => setArchiveKind(e.target.value)}
            >
              <option value="">Semua Jenis</option>
              {OFFICIAL_DOCUMENT_TYPES.map((t) => (
                <option key={t.kind} value={t.kind}>
                  {t.label}
                </option>
              ))}
            </Select>
            {user?.role !== 'alumni' && (
              <Button size="sm" variant="outline" onClick={() => setExtRegOpen((v) => !v)}>
                <FilePlus2 className="w-3.5 h-3.5" /> {extRegOpen ? 'Tutup Form Eksternal' : 'Registrasi Dokumen Eksternal'}
              </Button>
            )}
          </Card>

          {extRegOpen && (
            <Card className="p-5 space-y-4 border-sky-200 dark:border-sky-800/70">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    Registrasi Dokumen / Sertifikat Eksternal ke /verify
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Catat dokumen terbitan luar (SK, MoU, Sertifikat, Undangan) agar terindeks verifikasi SHA-256 dan nomor unik DPBI.
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => setExtRegOpen(false)}>
                  Tutup
                </Button>
              </div>
              <form onSubmit={handleRegisterExternalDoc} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Nomor Dokumen Eksternal *"
                    required
                    value={extRegForm.documentNumber}
                    onChange={(e) => setExtRegForm({ ...extRegForm, documentNumber: e.target.value })}
                    placeholder="Mis. 042/KEMENBUD/XI/2026"
                  />
                  <Select
                    label="Jenis Dokumen"
                    value={extRegForm.documentKind}
                    onChange={(e) => setExtRegForm({ ...extRegForm, documentKind: e.target.value as OfficialDocumentKind })}
                  >
                    {OFFICIAL_DOCUMENT_TYPES.map((t) => (
                      <option key={t.kind} value={t.kind}>
                        {t.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <Input
                  label="Judul Dokumen Eksternal *"
                  required
                  value={extRegForm.title}
                  onChange={(e) => setExtRegForm({ ...extRegForm, title: e.target.value })}
                  placeholder="Mis. Nota Kesepahaman Mitra Budaya 2026"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Input
                    label="Instansi / Penerbit"
                    value={extRegForm.issuerName}
                    onChange={(e) => setExtRegForm({ ...extRegForm, issuerName: e.target.value })}
                    placeholder={user?.fullName || 'Nama instansi'}
                  />
                  <Input
                    label="Tanggal Terbit"
                    type="date"
                    value={extRegForm.issuedDate}
                    onChange={(e) => setExtRegForm({ ...extRegForm, issuedDate: e.target.value })}
                  />
                  <Select
                    label="Klasifikasi"
                    value={extRegForm.classification}
                    onChange={(e) =>
                      setExtRegForm({
                        ...extRegForm,
                        classification: e.target.value as 'publik' | 'internal' | 'terbatas' | 'rahasia',
                      })
                    }
                  >
                    <option value="publik">Publik</option>
                    <option value="internal">Internal</option>
                    <option value="terbatas">Terbatas</option>
                    <option value="rahasia">Rahasia</option>
                  </Select>
                </div>
                <Input
                  label="Nama Penerima / Tujuan (Opsional)"
                  value={extRegForm.recipientName}
                  onChange={(e) => setExtRegForm({ ...extRegForm, recipientName: e.target.value })}
                />
                <Textarea
                  label="Keterangan Dokumen Eksternal"
                  rows={2}
                  value={extRegForm.description}
                  onChange={(e) => setExtRegForm({ ...extRegForm, description: e.target.value })}
                />
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 space-y-1.5">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer font-semibold hover:border-[#0284C7]">
                    <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                    {extRegFile ? `Berkas: ${extRegFile.name}` : 'Unggah Berkas Eksternal (Opsional · PDF, Office, Gambar, ZIP)'}
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.zip"
                      onChange={(e) => setExtRegFile(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                  </label>
                </div>
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={extRegForm.publicPreviewAllowed}
                    onChange={(e) => setExtRegForm({ ...extRegForm, publicPreviewAllowed: e.target.checked })}
                  />
                  <span>Izinkan verifikasi publik di portal /verify</span>
                </label>
                <div className="flex justify-end gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setExtRegOpen(false)}>
                    Batal
                  </Button>
                  <Button type="submit" loading={extRegSaving}>
                    Daftarkan Dokumen Eksternal
                  </Button>
                </div>
              </form>
            </Card>
          )}

          <Card className="p-5">
            {filteredArchiveDocs.length === 0 ? (
              <EmptyState
                variant="search"
                title="Tidak ada dokumen cocok"
                description="Sesuaikan kata kunci atau filter status untuk melihat arsip dokumen resmi."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2.5 pr-4">Nomor &amp; ID Verifikasi</th>
                      <th className="py-2.5 pr-4">Judul Dokumen</th>
                      <th className="py-2.5 pr-4">Jenis</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredArchiveDocs.map((d) => (
                      <tr key={d.id}>
                        <td className="py-3 pr-4">
                          <p className="font-mono font-bold text-[#0284C7]">{d.documentNumber || 'Belum Bernomor'}</p>
                          <p className="font-mono text-[11px] text-slate-500">{d.verificationId}</p>
                        </td>
                        <td className="py-3 pr-4">
                          <p className="font-semibold text-slate-900 dark:text-white">{d.title}</p>
                          <p className="text-[11px] text-slate-500">
                            Pengaju: {d.issuerName} · v{d.currentVersion}
                          </p>
                        </td>
                        <td className="py-3 pr-4">{d.documentKindLabel}</td>
                        <td className="py-3 pr-4">
                          <StatusIndicator status={d.status} />
                        </td>
                        <td className="py-3 text-right whitespace-nowrap space-x-1.5">
                          <Button size="sm" variant="outline" onClick={() => openDocumentDetail(d.id)}>
                            <Eye className="w-3.5 h-3.5" /> Rincian
                          </Button>
                          {user?.role === 'super_admin' && d.status === 'diterbitkan' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setEditPublishedTarget(d)}
                            >
                              <Pencil className="w-3.5 h-3.5 text-[#0284C7]" /> Ubah
                            </Button>
                          )}
                          {overview.capabilities.canRevokeDocs && d.status === 'diterbitkan' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setRevokeTarget({
                                  id: d.id,
                                  verificationId: d.verificationId,
                                  documentNumber: d.documentNumber,
                                  title: d.title,
                                  status: d.status,
                                })
                              }
                            >
                              <Ban className="w-3.5 h-3.5 text-rose-600" /> Cabut
                            </Button>
                          )}
                          {(overview.capabilities.canRevokeDocs ||
                            user?.role === 'sekretariat_nasional' ||
                            d.issuerUserId === user?.id) &&
                            ['dicabut', 'kedaluwarsa'].includes(d.status) && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  setReissueTarget({
                                    id: d.id,
                                    verificationId: d.verificationId,
                                    documentNumber: d.documentNumber,
                                    title: d.title,
                                    status: d.status,
                                  })
                                }
                              >
                                <RefreshCw className="w-3.5 h-3.5 text-[#0284C7]" /> Terbitkan Ulang
                              </Button>
                            )}
                          {(overview.capabilities.canRevokeDocs ||
                            (!d.documentNumber && !['diterbitkan', 'dicabut'].includes(d.status))) && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setDeleteTarget({
                                  id: d.id,
                                  verificationId: d.verificationId,
                                  documentNumber: d.documentNumber,
                                  title: d.title,
                                  status: d.status,
                                })
                              }
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-600" /> Hapus
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const targetKey = d.status === 'diterbitkan' && d.documentNumber ? d.documentNumber : d.verificationId;
                              const slug = encodeURIComponent(targetKey.replace(/\//g, '-'));
                              navigate(
                                d.status === 'diterbitkan'
                                  ? `/verify/valid/${slug}`
                                  : `/verify/invalid/${slug}`
                              );
                            }}
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Verifikasi
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 5A2: PENCABUTAN, PENERBITAN ULANG & TEMPAT SAMPAH */}
      {activeTab === 'riwayat_hapus' && (
        <DocLifecycleHistoryTab
          onOpenDetail={(docId) => openDocumentDetail(docId)}
          onRequestRevoke={(t) => setRevokeTarget(t)}
          onRequestReissue={(t) => setReissueTarget(t)}
          onRequestDelete={(t) => setDeleteTarget(t)}
          onRequestPermanentDelete={(t) => setPermanentDeleteTarget(t)}
          onAfterMutation={loadAll}
          notify={notify}
          refreshTrigger={lifecycleRefreshKey}
        />
      )}

      {/* TAB 5B: STUDIO WATERMARK PDF */}
      {activeTab === 'watermark_pdf' && (
        <WatermarkStudioTab documents={documents} notify={notify} />
      )}

      {/* TAB 6: TEMPLAT RESMI */}
      {activeTab === 'template' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Templat resmi ber-versi untuk penomoran surat, proposal, laporan resmi, sertifikat, dan piagam DPBI.
            </p>
            {overview.capabilities.canManageTemplates && (
              <Button size="sm" onClick={() => setNewTplOpen(true)}>
                <Plus className="w-3.5 h-3.5" /> Tambah Versi Templat
              </Button>
            )}
          </div>

          {(overview.capabilities.canManageKopRegional || overview.capabilities.canManageTemplates) && letterhead && (
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    Editor Kop Surat Multi-Tingkat &amp; Pengaturan Watermark Resmi
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Kelola Kop Surat tingkat Nasional, Sekretariat, Koordinator Wilayah, atau Khusus, unggah template{' '}
                    <span className="font-mono font-semibold">.docx</span> untuk mengekstrak Kop otomatis, serta atur gaya watermark dengan pratinjau langsung.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#0284C7]/40 bg-[#0284C7]/5 text-[#0284C7] cursor-pointer text-xs font-semibold hover:bg-[#0284C7]/10">
                    <Upload className="w-3.5 h-3.5" />
                    {parsingKopDocx ? 'Mengekstrak DOCX...' : 'Upload .docx sebagai Kop Surat'}
                    <input
                      type="file"
                      accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      onChange={handleParseKopDocx}
                      className="hidden"
                    />
                  </label>
                  <Button type="button" size="sm" variant="outline" onClick={handleStartNewLetterhead}>
                    <Plus className="w-3.5 h-3.5" /> Buat Konfigurasi Kop Baru
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                <form onSubmit={handleSaveLetterhead} className="xl:col-span-7 space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Select
                      label="Pilih Profil Kop Surat Aktif"
                      value={letterhead.id}
                      onChange={(e) => {
                        const found = letterheads.find((item) => item.id === e.target.value);
                        if (found) setLetterhead(found);
                      }}
                    >
                      {letterheads.map((lhItem) => (
                        <option key={lhItem.id} value={lhItem.id}>
                          {lhItem.name} ({lhItem.scope}
                          {lhItem.provinceCode ? ` · ${lhItem.provinceCode}` : ''})
                        </option>
                      ))}
                      {!letterheads.some((item) => item.id === letterhead.id) && (
                        <option value={letterhead.id}>{letterhead.name} (Baru)</option>
                      )}
                    </Select>
                    <Input
                      label="Nama Profil Kop Surat *"
                      required
                      value={letterhead.name}
                      onChange={(e) => setLetterhead({ ...letterhead, name: e.target.value })}
                    />

                    <Select
                      label="Tingkat / Cakupan Kop Surat"
                      disabled={user?.role === 'koordinator_wilayah'}
                      value={letterhead.scope}
                      onChange={(e) =>
                        setLetterhead({
                          ...letterhead,
                          scope: e.target.value as LetterheadConfigRecord['scope'],
                        })
                      }
                    >
                      {user?.role !== 'koordinator_wilayah' && <option value="nasional">Tingkat Nasional (Default)</option>}
                      {user?.role !== 'koordinator_wilayah' && <option value="sekretariat">Sekretariat Nasional</option>}
                      <option value="korwil">Koordinator Wilayah (Korwil)</option>
                      <option value="wilayah">Unit Wilayah Provinsi</option>
                      {user?.role !== 'koordinator_wilayah' && <option value="khusus">Kegiatan / Khusus</option>}
                    </Select>

                    {['korwil', 'wilayah'].includes(letterhead.scope) && (
                      <Select
                        label="Provinsi Kop Wilayah *"
                        disabled={user?.role === 'koordinator_wilayah'}
                        value={letterhead.provinceCode || ''}
                        onChange={(e) => setLetterhead({ ...letterhead, provinceCode: e.target.value || null })}
                      >
                        <option value="">-- Pilih Provinsi --</option>
                        {INDONESIA_PROVINCES.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.name}
                          </option>
                        ))}
                      </Select>
                    )}

                    <Input
                      label="Baris Judul Kop Surat 1 *"
                      required
                      value={letterhead.orgLine1}
                      onChange={(e) => setLetterhead({ ...letterhead, orgLine1: e.target.value })}
                    />
                    <Input
                      label="Baris Judul Kop Surat 2 *"
                      required
                      value={letterhead.orgLine2}
                      onChange={(e) => setLetterhead({ ...letterhead, orgLine2: e.target.value })}
                    />
                    <Input
                      label="Sub-Judul / Unit Wilayah (Opsional)"
                      value={letterhead.unitName || ''}
                      onChange={(e) => setLetterhead({ ...letterhead, unitName: e.target.value })}
                      placeholder="Mis. KOORDINATOR WILAYAH JAWA BARAT"
                    />
                    <Input
                      label="Alamat Sekretariat (Opsional)"
                      value={letterhead.addressLine || ''}
                      onChange={(e) => setLetterhead({ ...letterhead, addressLine: e.target.value })}
                      placeholder="Mis. Jl. Merdeka No. 10, Bandung"
                    />
                    <Input
                      label="Kontak / Telepon (Opsional)"
                      value={letterhead.phoneLine || ''}
                      onChange={(e) => setLetterhead({ ...letterhead, phoneLine: e.target.value })}
                      placeholder="Mis. Telp/WA: +62 812-xxxx-xxxx"
                    />
                    <Input
                      label="Baris E-mail Kop Surat"
                      value={letterhead.emailLine}
                      onChange={(e) => setLetterhead({ ...letterhead, emailLine: e.target.value })}
                    />
                    <Input
                      label="Baris Situs Web Kop Surat"
                      value={letterhead.websiteLine}
                      onChange={(e) => setLetterhead({ ...letterhead, websiteLine: e.target.value })}
                    />
                    <Select
                      label="Gaya Garis / Header Kop"
                      value={letterhead.borderStyle}
                      onChange={(e) =>
                        setLetterhead({
                          ...letterhead,
                          borderStyle: e.target.value as 'double_black' | 'single_navy' | 'custom_image',
                        })
                      }
                    >
                      <option value="double_black">Kop Surat Standar DPBI (Garis Ganda Hitam)</option>
                      <option value="single_navy">Garis Tunggal Navy</option>
                      <option value="custom_image">Gambar Banner Kop Surat Penuh</option>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                    <Select
                      label="Jenis Huruf Kop"
                      value={letterhead.fontFamily || 'TimesRoman'}
                      onChange={(e) =>
                        setLetterhead({ ...letterhead, fontFamily: e.target.value === 'Helvetica' ? 'Helvetica' : 'TimesRoman' })
                      }
                    >
                      <option value="TimesRoman">Times New Roman (Resmi)</option>
                      <option value="Helvetica">Sans-Serif Modern</option>
                    </Select>
                    <Input
                      label="Ukuran Font (pt)"
                      type="number"
                      min={12}
                      max={22}
                      value={letterhead.fontSize ?? 17}
                      onChange={(e) =>
                        setLetterhead({ ...letterhead, fontSize: Math.max(12, Math.min(22, Number(e.target.value) || 17)) })
                      }
                    />
                    <Select
                      label="Perataan Teks Kop"
                      value={letterhead.textAlign || 'center'}
                      onChange={(e) => setLetterhead({ ...letterhead, textAlign: e.target.value === 'left' ? 'left' : 'center' })}
                    >
                      <option value="center">Rata Tengah</option>
                      <option value="left">Rata Kiri</option>
                    </Select>
                    <Input
                      label="Ketebalan Garis (pt)"
                      type="number"
                      min={1}
                      max={4}
                      value={letterhead.dividerThickness ?? 2}
                      onChange={(e) =>
                        setLetterhead({
                          ...letterhead,
                          dividerThickness: Math.max(1, Math.min(4, Number(e.target.value) || 2)),
                        })
                      }
                    />
                  </div>

                  {/* Watermark Controls */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">Pengaturan Watermark Logo Monokrom DPBI</span>
                      <label className="flex items-center gap-2 cursor-pointer font-medium">
                        <input
                          type="checkbox"
                          checked={letterhead.watermarkEnabled !== false}
                          onChange={(e) => setLetterhead({ ...letterhead, watermarkEnabled: e.target.checked })}
                        />
                        <span>Aktifkan Watermark Logo Resmi</span>
                      </label>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Standar resmi SATU DPBI menggunakan logo resmi DPBI versi monokrom tanpa teks tambahan.
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      <Input
                        label="Sumber Watermark"
                        value="Logo Resmi DPBI (Monokrom)"
                        disabled
                      />
                      <Input
                        label="Sudut Rotasi (°)"
                        type="number"
                        min={-85}
                        max={85}
                        value={letterhead.watermarkRotation ?? -32}
                        onChange={(e) =>
                          setLetterhead({
                            ...letterhead,
                            watermarkRotation: Math.max(-85, Math.min(85, Number(e.target.value) || 0)),
                          })
                        }
                      />
                      <Input
                        label="Opasitas (%)"
                        type="number"
                        min={5}
                        max={35}
                        value={letterhead.watermarkOpacity}
                        onChange={(e) =>
                          setLetterhead({
                            ...letterhead,
                            watermarkOpacity: Math.max(5, Math.min(35, Number(e.target.value) || 15)),
                          })
                        }
                      />
                      <Select
                        label="Pola Posisi"
                        value={letterhead.watermarkPosition || 'diagonal'}
                        onChange={(e) =>
                          setLetterhead({
                            ...letterhead,
                            watermarkPosition: e.target.value as 'diagonal' | 'center' | 'tile',
                          })
                        }
                      >
                        <option value="diagonal">Diagonal Tengah</option>
                        <option value="center">Tengah Horisontal</option>
                        <option value="tile">Pola Ubin Berulang</option>
                      </Select>
                      <Input
                        label="Ukuran Logo WM"
                        type="number"
                        min={20}
                        max={64}
                        value={letterhead.watermarkSize ?? 36}
                        onChange={(e) =>
                          setLetterhead({
                            ...letterhead,
                            watermarkSize: Math.max(20, Math.min(64, Number(e.target.value) || 36)),
                          })
                        }
                      />
                      <Input
                        label="Jarak Pola (px)"
                        type="number"
                        min={80}
                        max={280}
                        value={letterhead.watermarkSpacing ?? 140}
                        onChange={(e) =>
                          setLetterhead({
                            ...letterhead,
                            watermarkSpacing: Math.max(80, Math.min(280, Number(e.target.value) || 140)),
                          })
                        }
                      />
                      <label className="flex items-center gap-2 cursor-pointer font-medium self-end pb-2">
                        <input
                          type="checkbox"
                          checked={letterhead.watermarkRepeat !== false}
                          onChange={(e) => setLetterhead({ ...letterhead, watermarkRepeat: e.target.checked })}
                        />
                        <span>Ulangi Motif Logo</span>
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer font-semibold hover:border-[#0284C7]">
                        <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                        {uploadingKopImg
                          ? 'Mengunggah...'
                          : letterhead.headerImageFileId
                          ? 'Ganti Logo / Gambar Kop (PNG/JPG)'
                          : 'Unggah Logo / Gambar Kop Kustom'}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleUploadLetterheadImage}
                          className="hidden"
                        />
                      </label>
                      {letterhead.headerImageFileId && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setLetterhead({ ...letterhead, headerImageFileId: null, borderStyle: 'double_black' })
                          }
                        >
                          <RotateCcw className="w-3 h-3" /> Pakai Logo DPBI Bawaan
                        </Button>
                      )}
                    </div>
                    <Button type="submit" size="sm" loading={savingLetterhead}>
                      Simpan Kop Surat &amp; Watermark
                    </Button>
                  </div>
                </form>

                {/* Live Kop Surat & Watermark Preview */}
                <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-950/60 p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-900 dark:text-white">Pratinjau Kop Surat &amp; Watermark</span>
                    <span className="font-mono text-[11px] text-[#0284C7]">{letterhead.scope}</span>
                  </div>
                  <div className="relative bg-white text-slate-900 rounded-lg border border-slate-200 shadow-xs p-4 min-h-[280px] overflow-hidden text-[11px]">
                    {letterhead.watermarkEnabled !== false && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 flex items-center justify-center select-none"
                        style={{ opacity: Math.min(0.35, Math.max(0.05, (letterhead.watermarkOpacity ?? 15) / 100)) }}
                      >
                        <img
                          src="/assets/aistudio/logotp_bf31c116.png"
                          alt=""
                          className="w-28 h-28 object-contain grayscale"
                          style={{
                            transform: `rotate(${letterhead.watermarkPosition === 'center' ? 0 : letterhead.watermarkRotation ?? -32}deg)`,
                          }}
                        />
                      </div>
                    )}
                    {letterhead.borderStyle === 'custom_image' && letterhead.headerImageFileId ? (
                      <img
                        src={apiUrl(`/api/files/${encodeURIComponent(letterhead.headerImageFileId)}/preview`)}
                        alt="Pratinjau Banner Kop Surat"
                        className="w-full max-h-24 object-contain mb-3"
                      />
                    ) : (
                      <div
                        className={`relative pb-2.5 mb-3 ${
                          letterhead.borderStyle === 'single_navy'
                            ? 'border-b border-slate-900'
                            : 'border-b-4 border-double border-slate-900'
                        }`}
                        style={{
                          borderBottomWidth:
                            letterhead.borderStyle === 'single_navy'
                              ? `${letterhead.dividerThickness ?? 2}px`
                              : `${Math.max(3, (letterhead.dividerThickness ?? 2) + 2)}px`,
                        }}
                      >
                        <div
                          className={`flex items-center gap-3 ${
                            letterhead.textAlign === 'left' ? 'justify-start' : 'justify-center'
                          }`}
                        >
                          <img
                            src={
                              letterhead.headerImageFileId
                                ? apiUrl(`/api/files/${encodeURIComponent(letterhead.headerImageFileId)}/preview`)
                                : '/assets/aistudio/logotp_bf31c116.png'
                            }
                            alt="Logo Kop Surat"
                            className="w-12 h-12 object-contain shrink-0"
                          />
                          <div
                            className={`${letterhead.textAlign === 'left' ? 'text-left' : 'text-center'} ${
                              letterhead.fontFamily === 'Helvetica' ? 'font-sans' : 'font-serif'
                            } min-w-0`}
                          >
                            <p
                              className="font-bold uppercase leading-tight"
                              style={{ fontSize: `${Math.min(16, Math.max(11, (letterhead.fontSize ?? 17) * 0.78))}px` }}
                            >
                              {letterhead.orgLine1}
                            </p>
                            <p
                              className="font-bold uppercase leading-tight"
                              style={{ fontSize: `${Math.min(16, Math.max(11, (letterhead.fontSize ?? 17) * 0.78))}px` }}
                            >
                              {letterhead.orgLine2}
                            </p>
                            {letterhead.unitName && (
                              <p className="text-[10px] font-bold text-[#0284C7] uppercase mt-0.5">{letterhead.unitName}</p>
                            )}
                            {letterhead.addressLine && (
                              <p className="text-[9px] text-slate-600">{letterhead.addressLine}</p>
                            )}
                            <p className="text-[9px] italic text-blue-700 mt-0.5">
                              {[letterhead.phoneLine, letterhead.emailLine].filter(Boolean).join(' · ')}
                            </p>
                            <p className="text-[9px] italic text-slate-700">{letterhead.websiteLine}</p>
                          </div>
                        </div>
                      </div>
                    )}
                    <div className="relative space-y-1.5 text-[10px] text-slate-600">
                      <p className="font-bold text-slate-800 text-center uppercase">CONTOH DOKUMEN RESMI DPBI</p>
                      <p className="text-center font-mono text-[9px] text-slate-500">Nomor: 001/DPBI/BA/XII/2026</p>
                      <p className="pt-2 leading-relaxed">
                        Pratinjau ini menampilkan tata letak Kop Surat dan lapisan watermark yang akan dicetak otomatis ke berkas PDF dan ekspor Word resmi.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </Card>
          )}

          {overview.capabilities.canApproveDocs && (
            <Card className="p-5 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Teks Footer Verifikasi Resmi pada PDF (Dapat Dikonfigurasi Super Admin)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Teks ini dicetak pada bagian bawah seluruh dokumen PDF terbitan resmi maupun pembubuhan TTE Internal SATU DPBI.
                </p>
              </div>
              <form onSubmit={handleSaveFooterText} className="space-y-3 text-xs">
                <Textarea
                  label="Redaksi Footer Verifikasi Dokumen Resmi"
                  rows={3}
                  value={footerEditorText}
                  onChange={(e) => setFooterEditorText(e.target.value)}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setFooterEditorText(OFFICIAL_VERIFICATION_FOOTER_TEXT)}
                  >
                    Kembalikan Redaksi Standar
                  </Button>
                  <Button type="submit" size="sm" loading={savingFooter}>
                    Simpan Teks Footer Resmi
                  </Button>
                </div>
              </form>
            </Card>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {templates.map((t) => (
              <Card key={t.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] font-bold text-[#0284C7]">
                      {t.code} · v{t.version} · {t.orientation}
                    </p>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{t.name}</h3>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setPreviewTemplate(t)}>
                    <Eye className="w-3.5 h-3.5" /> Pratinjau PDF
                  </Button>
                </div>
                <p className="font-mono text-[11px] text-slate-500">Aturan Nomor: {t.numberingRule}</p>
                <p className="text-slate-600 dark:text-slate-300 line-clamp-2 whitespace-pre-line">{t.bodyTemplate}</p>
              </Card>
            ))}
          </div>

          {newTplOpen && (
            <Card className="p-5 space-y-4 border-sky-200 dark:border-sky-800/70">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Tambah atau Tingkatkan Versi Templat Resmi
                </h3>
                <Button size="sm" variant="outline" onClick={() => setNewTplOpen(false)}>
                  Tutup
                </Button>
              </div>
              <form onSubmit={handleCreateTemplateVersion} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Kode Templat *"
                    required
                    value={tplForm.code}
                    onChange={(e) => setTplForm({ ...tplForm, code: e.target.value.toUpperCase() })}
                    placeholder="Mis. SK_NASIONAL"
                  />
                  <Input
                    label="Nama Templat *"
                    required
                    value={tplForm.name}
                    onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })}
                  />
                  <Select
                    label="Jenis Dokumen"
                    value={tplForm.documentKind}
                    onChange={(e) => setTplForm({ ...tplForm, documentKind: e.target.value as OfficialDocumentKind })}
                  >
                    {OFFICIAL_DOCUMENT_TYPES.map((t) => (
                      <option key={t.kind} value={t.kind}>
                        {t.label}
                      </option>
                    ))}
                  </Select>
                  <Select
                    label="Orientasi Kertas"
                    value={tplForm.orientation}
                    onChange={(e) => setTplForm({ ...tplForm, orientation: e.target.value as 'portrait' | 'landscape' })}
                  >
                    <option value="portrait">Portrait (A4)</option>
                    <option value="landscape">Landscape (A4)</option>
                  </Select>
                </div>
                <Input
                  label="Aturan Format Penomoran"
                  value={tplForm.numberingRule}
                  onChange={(e) => setTplForm({ ...tplForm, numberingRule: e.target.value })}
                />
                <Textarea
                  label="Isi Templat (Placeholder: {{nama_penerima}}, {{nama_kegiatan}}, {{unit_wilayah}})"
                  rows={4}
                  required
                  value={tplForm.bodyTemplate}
                  onChange={(e) => setTplForm({ ...tplForm, bodyTemplate: e.target.value })}
                />
                <div className="flex justify-end gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setNewTplOpen(false)}>
                    Batal
                  </Button>
                  <Button type="submit" loading={savingTpl}>
                    <FileBadge className="w-3.5 h-3.5" /> Simpan Versi Templat
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {previewTemplate && (
            <Card className="p-5 space-y-3 border-sky-200 dark:border-sky-800/70">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Pratinjau Templat — {previewTemplate.name}
                </h3>
                <Button size="sm" variant="outline" onClick={() => setPreviewTemplate(null)}>
                  Tutup Pratinjau
                </Button>
              </div>
              <div className="h-[68vh] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
                <iframe
                  title={`Pratinjau ${previewTemplate.code}`}
                  src={apiUrl(`/api/doc-center/templates/${previewTemplate.id}/preview`)}
                  className="w-full h-full border-0"
                />
              </div>
            </Card>
          )}
        </div>
      )}

      {/* TAB 7: PENOMORAN & COLLISION TEST */}
      {activeTab === 'penomoran' && numbering && (
        <div className="space-y-5">
          {numberingSummary && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs tabular-nums">
              {numberingSummary.categories.map((cat) => (
                <Card key={cat.categoryKey} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white text-sm">{cat.label}</p>
                      <p className="text-[11px] text-slate-500">{cat.ruleDescription}</p>
                    </div>
                    <span className="font-mono text-[11px] font-bold text-[#0284C7]">{cat.categoryKey}</span>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                    <p>
                      Terpakai Tahun {cat.year} (WIB): <strong className="text-slate-900 dark:text-white">{cat.usedCount}</strong> · Nomor Batal:{' '}
                      <strong className="text-rose-600">{cat.cancellations.length}</strong>
                    </p>
                    <p className="truncate">
                      Nomor Terakhir: <strong className="font-mono">{cat.lastUsedNumber || 'Belum ada'}</strong>
                    </p>
                    <p className="truncate text-emerald-700 dark:text-emerald-300">
                      Nomor Berikutnya: <strong className="font-mono">{cat.nextAvailableNumber}</strong>
                    </p>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">{cat.sequenceNote}</p>
                  {cat.cancellations.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                      <p className="font-semibold text-rose-700 dark:text-rose-300">
                        Registri Pembatalan Permanen ({cat.cancellations.length})
                      </p>
                      {cat.cancellations.slice(0, 3).map((c) => (
                        <p key={c.id} className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                          <span className="font-mono font-semibold">{c.cancelledNumber}</span> — {c.reason}
                        </p>
                      ))}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}

          <Card className="p-5 space-y-4">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Hash className="w-4 h-4 text-[#0284C7]" /> Uji Simulasi Penomoran &amp; Deteksi Bentrokan (Dry-Run)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Waktu acuan server: Asia/Jakarta ({numbering.jakartaNow.dateIso}, Bulan Romawi{' '}
                {numbering.jakartaNow.romanMonth} {numbering.jakartaNow.year}). Simulasi tidak mengonsumsi nomor urut.
                Seluruh surat resmi berbagi urutan tahunan terpadu (<span className="font-mono">SURAT:{numbering.jakartaNow.year}</span>) dan seluruh sertifikat berbagi urutan tahunan terpadu (<span className="font-mono">SERTIFIKAT:{numbering.jakartaNow.year}</span>).
              </p>
            </div>
            <form onSubmit={handleTestCollision} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <Select
                label="Jenis Dokumen"
                value={collisionForm.documentKind}
                onChange={(e) =>
                  setCollisionForm({ ...collisionForm, documentKind: e.target.value as OfficialDocumentKind })
                }
              >
                {allDocumentTypes.map((t) => (
                  <option key={t.kind} value={t.kind}>
                    {t.label}
                  </option>
                ))}
              </Select>
              <Input
                label="Kode Jenis / Sertifikat"
                value={collisionForm.typeCode}
                onChange={(e) => setCollisionForm({ ...collisionForm, typeCode: e.target.value.toUpperCase() })}
              />
              <Input
                label="Kode Angkatan / Nomor Uji"
                value={collisionForm.candidateNumber}
                onChange={(e) => setCollisionForm({ ...collisionForm, candidateNumber: e.target.value })}
                placeholder="Kosongkan untuk nomor berikutnya"
              />
              <Button type="submit">Uji Nomor &amp; Collision</Button>
            </form>
            {collisionResult && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3.5 text-xs space-y-1 tabular-nums">
                <p>
                  Nomor Berikutnya Tersedia:{' '}
                  <strong className="font-mono text-[#0284C7]">{collisionResult.nextNumberPreview}</strong>
                </p>
                <p>
                  Nomor Diuji: <span className="font-mono">{collisionResult.checkedNumber}</span> — Status:{' '}
                  <strong className={collisionResult.hasCollision ? 'text-rose-600' : 'text-emerald-600'}>
                    {collisionResult.hasCollision ? 'Sudah Digunakan (Bentrok)' : 'Aman & Unik'}
                  </strong>
                </p>
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Counter Penomoran Monotonik Aktif ({numbering.sequences.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Kategori Kode</th>
                    <th className="py-2 pr-4">Periode</th>
                    <th className="py-2 pr-4">Urutan Terakhir</th>
                    <th className="py-2 pr-4">Diperbarui</th>
                    {overview.capabilities.canManageNumbering && <th className="py-2 text-right">Kontrol</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {numbering.sequences.map((s) => (
                    <tr key={`${s.categoryKey}-${s.periodKey}`}>
                      <td className="py-2.5 pr-4 font-mono font-bold text-[#0284C7]">{s.categoryKey}</td>
                      <td className="py-2.5 pr-4 font-mono">{s.periodKey}</td>
                      <td className="py-2.5 pr-4 font-mono font-semibold">{s.lastSeq}</td>
                      <td className="py-2.5 pr-4 text-slate-500">{formatTanggalIndonesia(s.updatedAt, true)}</td>
                      {overview.capabilities.canManageNumbering && (
                        <td className="py-2.5 text-right">
                          <Button size="sm" variant="outline" onClick={() => setSeqAdjust(s)}>
                            Naikkan Urutan
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {seqAdjust && (
            <Card className="p-5 space-y-3 border-sky-200 dark:border-sky-800/70">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Sesuaikan Counter Penomoran — {seqAdjust.categoryKey}
                </h3>
                <Button size="sm" variant="outline" onClick={() => setSeqAdjust(null)}>
                  Tutup
                </Button>
              </div>
              <form onSubmit={handleSaveSequenceAdjustment} className="space-y-3 text-xs">
                <p className="text-slate-600 dark:text-slate-300">
                  Demi mencegah bentrokan nomor resmi, counter hanya dapat dinaikkan (tidak dapat diturunkan di bawah angka saat ini).
                </p>
                <Input
                  label={`Urutan Terakhir Periode ${seqAdjust.periodKey}`}
                  type="number"
                  min={seqAdjust.lastSeq}
                  value={seqAdjust.lastSeq}
                  onChange={(e) => setSeqAdjust({ ...seqAdjust, lastSeq: Number(e.target.value) || 0 })}
                />
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setSeqAdjust(null)}>
                    Batal
                  </Button>
                  <Button type="submit">Simpan Urutan</Button>
                </div>
              </form>
            </Card>
          )}

          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileBadge className="w-4 h-4 text-[#0284C7]" /> Kelola Kode Jenis Sertifikat &amp; Piagam (
                  {allCertificateTypes.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kode aktif langsung muncul pada formulir pengajuan sertifikat tunggal maupun generator sertifikat
                  massal.
                </p>
              </div>
            </div>

            {user?.role === 'super_admin' && (
              <form
                onSubmit={handleCreateCertType}
                className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/40 p-3.5"
              >
                <Input
                  label="Kode Singkat (2–10) *"
                  required
                  value={newCertForm.code}
                  onChange={(e) =>
                    setNewCertForm({
                      ...newCertForm,
                      code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10),
                    })
                  }
                  placeholder="Mis. DTP26"
                />
                <Input
                  label="Nama Jenis Sertifikat *"
                  required
                  value={newCertForm.label}
                  onChange={(e) => setNewCertForm({ ...newCertForm, label: e.target.value })}
                  placeholder="Mis. Duta Teladan Pendidikan"
                />
                <Input
                  label="Keterangan (Opsional)"
                  value={newCertForm.description}
                  onChange={(e) => setNewCertForm({ ...newCertForm, description: e.target.value })}
                  placeholder="Catatan penggunaan kode"
                />
                <Button type="submit" loading={savingCertType}>
                  <Plus className="w-3.5 h-3.5" /> Tambah Kode Sertifikat
                </Button>
              </form>
            )}

            {editingCertType && (
              <form
                onSubmit={handleSaveEditedCertType}
                className="rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/40 dark:bg-sky-950/20 p-4 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-slate-900 dark:text-white">
                    Edit Kode Jenis Sertifikat — {editingCertType.code}
                  </p>
                  <Button type="button" size="sm" variant="outline" onClick={() => setEditingCertType(null)}>
                    Tutup
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Nama Jenis Sertifikat *"
                    required
                    value={editingCertType.label}
                    onChange={(e) => setEditingCertType({ ...editingCertType, label: e.target.value })}
                  />
                  <Input
                    label="Keterangan"
                    value={editingCertType.description}
                    onChange={(e) => setEditingCertType({ ...editingCertType, description: e.target.value })}
                  />
                </div>
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={editingCertType.isActive}
                    onChange={(e) => setEditingCertType({ ...editingCertType, isActive: e.target.checked })}
                  />
                  <span>Aktif pada pilihan pembuatan dokumen &amp; sertifikat massal</span>
                </label>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setEditingCertType(null)}>
                    Batal
                  </Button>
                  <Button type="submit" loading={busyCertCode === editingCertType.code}>
                    Simpan Perubahan
                  </Button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Kode</th>
                    <th className="py-2 pr-4">Nama &amp; Keterangan</th>
                    <th className="py-2 pr-4">Tipe</th>
                    <th className="py-2 pr-4">Status</th>
                    {user?.role === 'super_admin' && <th className="py-2 text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {allCertificateTypes.map((ct) => (
                    <tr key={ct.code}>
                      <td className="py-2.5 pr-4 font-mono font-bold text-[#0284C7]">{ct.code}</td>
                      <td className="py-2.5 pr-4">
                        <p className="font-semibold text-slate-900 dark:text-white">{ct.label}</p>
                        {ct.description && <p className="text-[11px] text-slate-500">{ct.description}</p>}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="inline-flex px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          {ct.isSystem ? 'Bawaan Sistem' : 'Kustom'}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            ct.isActive
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {ct.isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      {user?.role === 'super_admin' && (
                        <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setEditingCertType(ct)}
                            disabled={busyCertCode === ct.code}
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            loading={busyCertCode === ct.code}
                            onClick={() => handleToggleCertTypeActive(ct)}
                          >
                            {ct.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                          </Button>
                          {!ct.isSystem && (
                            <Button
                              size="sm"
                              variant="outline"
                              loading={busyCertCode === ct.code}
                              onClick={() => handleDeleteCertType(ct)}
                            >
                              <Trash2 className="w-3 h-3 text-rose-600" /> Hapus
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#0284C7]" /> Master Jenis Dokumen Resmi &amp; Aturan 15 Field ({allDocumentTypes.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Mengatur jenis dokumen yang tersedia pada Pusat Dokumen Resmi, format nomor, status aktif, serta aturan wajib / opsional / disembunyikan untuk setiap field pengajuan.
              </p>
            </div>

            {user?.role === 'super_admin' && (
              <form
                onSubmit={handleCreateDocType}
                className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/40 p-3.5"
              >
                <Input
                  label="Kode Jenis (snake_case) *"
                  required
                  value={newDocTypeForm.kind}
                  onChange={(e) =>
                    setNewDocTypeForm({
                      ...newDocTypeForm,
                      kind: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
                    })
                  }
                  placeholder="mis. piagam_penghargaan"
                />
                <Input
                  label="Nama Jenis Dokumen *"
                  required
                  value={newDocTypeForm.label}
                  onChange={(e) => setNewDocTypeForm({ ...newDocTypeForm, label: e.target.value })}
                  placeholder="Mis. Piagam Penghargaan"
                />
                <Select
                  label="Rumpun Penomoran"
                  value={newDocTypeForm.numberingKind}
                  onChange={(e) =>
                    setNewDocTypeForm({
                      ...newDocTypeForm,
                      numberingKind: e.target.value as 'surat' | 'proposal' | 'sertifikat',
                    })
                  }
                >
                  <option value="surat">Surat (SURAT:Tahun)</option>
                  <option value="sertifikat">Sertifikat (SERTIFIKAT:Tahun)</option>
                  <option value="proposal">Proposal</option>
                </Select>
                <Input
                  label="Kode Default (KODE)"
                  value={newDocTypeForm.defaultLetterCode}
                  onChange={(e) =>
                    setNewDocTypeForm({ ...newDocTypeForm, defaultLetterCode: e.target.value.toUpperCase().slice(0, 8) })
                  }
                />
                <Button type="submit" loading={savingDocType}>
                  <Plus className="w-3.5 h-3.5" /> Tambah Jenis Dokumen
                </Button>
              </form>
            )}

            {editingDocType && (
              <form
                onSubmit={handleSaveEditedDocType}
                className="rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/40 dark:bg-sky-950/20 p-4 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-slate-900 dark:text-white">
                    Konfigurasi Jenis Dokumen &amp; Aturan 15 Field — {editingDocType.kind}
                  </p>
                  <Button type="button" size="sm" variant="outline" onClick={() => setEditingDocType(null)}>
                    Tutup
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Input
                    label="Nama Jenis Dokumen *"
                    required
                    value={editingDocType.label}
                    onChange={(e) => setEditingDocType({ ...editingDocType, label: e.target.value })}
                  />
                  <Input
                    label="Kode Default"
                    value={editingDocType.defaultLetterCode}
                    onChange={(e) =>
                      setEditingDocType({ ...editingDocType, defaultLetterCode: e.target.value.toUpperCase().slice(0, 8) })
                    }
                  />
                  <Input
                    label="Pola Nomor"
                    value={editingDocType.numberFormat}
                    onChange={(e) => setEditingDocType({ ...editingDocType, numberFormat: e.target.value })}
                  />
                </div>
                <div className="space-y-2 pt-1">
                  <p className="font-bold text-slate-700 dark:text-slate-200">Aturan 15 Field Formulir Pengajuan:</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {OFFICIAL_DOC_FIELD_DEFINITIONS.map((fd) => (
                      <label key={fd.key} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                        <span className="truncate font-medium">{fd.label}</span>
                        <select
                          value={editingDocType.fieldRules?.[fd.key] || 'optional'}
                          onChange={(e) =>
                            setEditingDocType({
                              ...editingDocType,
                              fieldRules: {
                                ...editingDocType.fieldRules,
                                [fd.key]: e.target.value as OfficialDocFieldRuleMode,
                              },
                            })
                          }
                          className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 text-[11px]"
                        >
                          <option value="required">Wajib</option>
                          <option value="optional">Opsional</option>
                          <option value="hidden">Sembunyikan</option>
                        </select>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setEditingDocType(null)}>
                    Batal
                  </Button>
                  <Button type="submit" loading={busyDocTypeKind === editingDocType.kind}>
                    Simpan Aturan Jenis Dokumen
                  </Button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Kode</th>
                    <th className="py-2 pr-4">Nama Jenis &amp; Format Nomor</th>
                    <th className="py-2 pr-4">Rumpun Urutan</th>
                    <th className="py-2 pr-4">Status</th>
                    {user?.role === 'super_admin' && <th className="py-2 text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {allDocumentTypes.map((dt) => (
                    <tr key={dt.kind}>
                      <td className="py-2.5 pr-4 font-mono font-bold text-[#0284C7]">{dt.kind}</td>
                      <td className="py-2.5 pr-4">
                        <p className="font-semibold text-slate-900 dark:text-white">{dt.label}</p>
                        <p className="text-[11px] font-mono text-slate-500">{dt.numberFormat}</p>
                      </td>
                      <td className="py-2.5 pr-4 uppercase font-mono text-[11px]">{dt.numberingKind}</td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            dt.isActive
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {dt.isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      {user?.role === 'super_admin' && (
                        <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setEditingDocType(dt)}
                            disabled={busyDocTypeKind === dt.kind}
                          >
                            <Pencil className="w-3 h-3" /> Atur Field
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            loading={busyDocTypeKind === dt.kind}
                            onClick={() => handleToggleDocTypeActive(dt)}
                          >
                            {dt.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                          </Button>
                          {!dt.isSystem && (
                            <Button
                              size="sm"
                              variant="outline"
                              loading={busyDocTypeKind === dt.kind}
                              onClick={() => handleDeleteDocType(dt)}
                            >
                              <Trash2 className="w-3 h-3 text-rose-600" /> Hapus
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 8: RIWAYAT AUDIT */}
      {activeTab === 'audit' && (
        <Card className="p-5 space-y-3">
          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <History className="w-4 h-4 text-[#0284C7]" /> Riwayat Audit Pusat Dokumen Resmi
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Waktu</th>
                  <th className="py-2 pr-4">Aksi</th>
                  <th className="py-2 pr-4">Aktor</th>
                  <th className="py-2">Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {overview.recentAudit.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2.5 pr-4 font-mono">{formatTanggalIndonesia(a.createdAt, true)}</td>
                    <td className="py-2.5 pr-4 font-mono font-semibold text-[#0284C7]">{a.action}</td>
                    <td className="py-2.5 pr-4">{a.actorName}</td>
                    <td className="py-2.5 text-slate-600 dark:text-slate-300">{a.note || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {lifecycleModals}
    </PageContainer>
  );
}
