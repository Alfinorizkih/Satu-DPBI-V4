import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileBadge,
  FilePlus2,
  Hash,
  History,
  Layers,
  Pencil,
  Plus,
  QrCode,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiUrl } from '../lib/api';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import {
  CERTIFICATE_TYPE_CODES,
  LETTER_TYPE_CODES,
  OFFICIAL_DOCUMENT_TYPES,
  OFFICIAL_VERIFICATION_FOOTER_TEXT,
  PROPOSAL_ACTIVITY_CODES,
  type OfficialDocumentKind,
} from '../lib/documentVerify';
import { formatTanggalIndonesia } from '../lib/rbac';
import type {
  DocumentCertificateTypeRecord,
  DocumentTemplateRecord,
  LetterheadConfigRecord,
  OfficialDocumentRecord,
} from '../lib/types';
import { SuperAdminReviewTab } from '../components/doc-center/SuperAdminReviewTab';
import { BulkCertificatesTab } from '../components/doc-center/BulkCertificatesTab';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  PageContainer,
  PageHeader,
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

export function OfficialDocCenterPage({ initialTab = 'ringkasan' }: { initialTab?: string }) {
  const { user, navigate, notify } = useAuth();
  const [activeTab, setActiveTab] = useState(initialTab);
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [documents, setDocuments] = useState<OfficialDocumentRecord[]>([]);
  const [templates, setTemplates] = useState<DocumentTemplateRecord[]>([]);
  const [numbering, setNumbering] = useState<NumberingResponse | null>(null);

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

  // Letterhead / Kop Surat & Watermark state
  const [letterhead, setLetterhead] = useState<LetterheadConfigRecord | null>(null);
  const [savingLetterhead, setSavingLetterhead] = useState(false);
  const [uploadingKopImg, setUploadingKopImg] = useState(false);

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

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, docsRes, tplsRes, numRes, lhRes] = await Promise.all([
        apiGet<OverviewResponse>('/api/doc-center/overview'),
        apiGet<{ documents: OfficialDocumentRecord[] }>('/api/doc-center/documents'),
        apiGet<{ templates: DocumentTemplateRecord[] }>('/api/doc-center/templates'),
        apiGet<NumberingResponse>('/api/doc-center/numbering'),
        apiGet<{ defaultLetterhead?: LetterheadConfigRecord }>('/api/doc-center/letterheads').catch(() => ({
          defaultLetterhead: undefined,
        })),
      ]);
      setOverview(ov);
      if (lhRes?.defaultLetterhead) {
        setLetterhead(lhRes.defaultLetterhead);
      }
      if (ov.settings?.officialDocFooterText) {
        setFooterEditorText(ov.settings.officialDocFooterText);
      }
      setDocuments(docsRes.documents || []);
      setTemplates(tplsRes.templates || []);
      setNumbering(numRes);
      if (!createForm.signerUserId && ov.signerCandidates.length > 0) {
        setCreateForm((prev) => ({
          ...prev,
          signerUserId: ov.signerCandidates[0].userId,
          signerName: ov.signerCandidates[0].fullName,
          signerTitle: ov.signerCandidates[0].positionTitle,
        }));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat Pusat Dokumen Resmi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  const selectedTypeDef = OFFICIAL_DOCUMENT_TYPES.find((t) => t.kind === createForm.documentKind);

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
    const def = OFFICIAL_DOCUMENT_TYPES.find((t) => t.kind === kind);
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
      await loadAll();
      setActiveTab(overview?.capabilities.canApproveDocs && createForm.submitImmediately ? 'antrean' : 'arsip');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat dokumen resmi.', 'error');
    } finally {
      setCreatingDoc(false);
    }
  };

  const openDocumentDetail = async (docId: string) => {
    setDetailModalDocId(docId);
    try {
      const res = await apiGet<typeof docDetail>(`/api/doc-center/documents/${docId}`);
      setDocDetail(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat rincian dokumen.', 'error');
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
          { id: 'sertifikat', label: `Sertifikat Massal (${overview.stats.totalBatches})` },
          { id: 'arsip', label: `Arsip & Pencarian (${documents.length})` },
          { id: 'template', label: `Templat Resmi (${templates.length})` },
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
                <span className="font-mono font-semibold text-[#0284C7]">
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
          approvalScope={overview.capabilities.approvalScope}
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
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FilePlus2 className="w-5 h-5 text-[#0284C7]" /> Buat Pengajuan Dokumen Resmi Baru
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Anda dapat menghasilkan PDF otomatis dari templat resmi SATU DPBI atau mengunggah berkas PDF naskah Anda
              sendiri untuk diperiksa dan disahkan Super Admin.
            </p>
          </div>

          <form onSubmit={handleCreateDocument} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Select
                label="Jenis Dokumen Resmi *"
                value={createForm.documentKind}
                onChange={(e) => handleKindChange(e.target.value as OfficialDocumentKind)}
              >
                {OFFICIAL_DOCUMENT_TYPES.map((t) => (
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
              <Input
                label="Perihal / Subjek"
                value={createForm.subject}
                onChange={(e) => setCreateForm({ ...createForm, subject: e.target.value })}
                placeholder="Ringkasan perihal naskah"
              />
              <Input
                label="Nama Penerima / Tujuan (Opsional)"
                value={createForm.recipientName}
                onChange={(e) => setCreateForm({ ...createForm, recipientName: e.target.value })}
              />
              <Select
                label="Cakupan Wilayah Dokumen"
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
              <Input
                label="Unit / Wilayah Penerbit"
                value={createForm.unitOrRegion}
                onChange={(e) => setCreateForm({ ...createForm, unitOrRegion: e.target.value })}
              />
              <Input
                label="Kode Angkatan / Batch"
                value={createForm.batchCode}
                onChange={(e) => setCreateForm({ ...createForm, batchCode: e.target.value })}
              />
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
              <Select
                label="Penandatangan Resmi"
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
              <Input
                label="Tanggal Rencana Terbit"
                type="date"
                value={createForm.issuedDate}
                onChange={(e) => setCreateForm({ ...createForm, issuedDate: e.target.value })}
              />
            </div>

            <Textarea
              label="Isi / Deskripsi Naskah Resmi (untuk pembuatan PDF otomatis dari templat)"
              rows={4}
              value={createForm.description}
              onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
              placeholder="Tuliskan isi pokok surat, ketetapan, atau catatan pengesahan dokumen..."
            />

            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-4 space-y-2 text-xs">
              <p className="font-semibold text-slate-700 dark:text-slate-200">
                Atau Unggah Berkas Naskah Sendiri — PDF atau DOCX (Opsional)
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
              <Button size="sm" variant="outline" onClick={() => setExtRegOpen(true)}>
                <FilePlus2 className="w-3.5 h-3.5" /> Registrasi Dokumen Eksternal
              </Button>
            )}
          </Card>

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

          {overview.capabilities.canManageTemplates && letterhead && (
            <Card className="p-5 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Konfigurasi Kop Surat Resmi DPBI &amp; Watermark PDF Otomatis
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Atur teks Kop Surat standar (logo lingkaran kiri, judul tengah, email &amp; situs web, garis ganda hitam), unggah gambar kop kustom, serta opasitas watermark (5%–35%).
                </p>
              </div>
              <form onSubmit={handleSaveLetterhead} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                    <option value="custom_image">Gambar Banner Kop Surat Kustom</option>
                  </Select>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      label="Teks Watermark"
                      value={letterhead.watermarkText}
                      onChange={(e) => setLetterhead({ ...letterhead, watermarkText: e.target.value })}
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
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer font-semibold hover:border-[#0284C7]">
                    <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                    {uploadingKopImg
                      ? 'Mengunggah...'
                      : letterhead.headerImageFileId
                      ? 'Ganti Gambar Banner Kop (PNG/JPG)'
                      : 'Unggah Gambar Kop Kustom (Opsional)'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleUploadLetterheadImage}
                      className="hidden"
                    />
                  </label>
                  <Button type="submit" size="sm" loading={savingLetterhead}>
                    Simpan Kop Surat &amp; Watermark
                  </Button>
                </div>
              </form>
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
        </div>
      )}

      {/* TAB 7: PENOMORAN & COLLISION TEST */}
      {activeTab === 'penomoran' && numbering && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Hash className="w-4 h-4 text-[#0284C7]" /> Uji Simulasi Penomoran &amp; Deteksi Bentrokan (Dry-Run)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Waktu acuan server: Asia/Jakarta ({numbering.jakartaNow.dateIso}, Bulan Romawi{' '}
                {numbering.jakartaNow.romanMonth} {numbering.jakartaNow.year}). Simulasi tidak mengonsumsi nomor urut.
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
                {OFFICIAL_DOCUMENT_TYPES.map((t) => (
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

      {/* Document Detail & Versioning Modal */}
      <Modal
        open={Boolean(detailModalDocId && docDetail)}
        onClose={() => {
          setDetailModalDocId(null);
          setDocDetail(null);
        }}
        title={docDetail ? `${docDetail.document.title}` : 'Rincian Dokumen'}
        subtitle={
          docDetail
            ? `${docDetail.document.documentNumber || 'Belum bernomor'} · ${docDetail.document.verificationId}`
            : undefined
        }
        maxWidth="max-w-4xl"
      >
        {docDetail && (
          <div className="space-y-4 text-xs max-h-[75vh] overflow-y-auto pr-1">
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
              <div className="md:col-span-2 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusIndicator status={docDetail.document.status} />
                  {docDetail.document.submissionNumber && (
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      No. Pengajuan: {docDetail.document.submissionNumber}
                    </span>
                  )}
                  <span className="font-mono text-slate-500">
                    Versi aktif: v{docDetail.document.currentVersion}
                  </span>
                </div>
                {docDetail.document.finalPdfSha256 && (
                  <p className="font-mono text-[11px] break-all text-slate-600 dark:text-slate-300">
                    SHA-256 Final: {docDetail.document.finalPdfSha256}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <a
                    href={apiUrl(`/api/doc-center/documents/${docDetail.document.id}/pdf?download=1`)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" /> Unduh PDF
                  </a>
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
                  {docDetail.canEdit &&
                    ['draft', 'perlu_perbaikan', 'siap_diajukan'].includes(docDetail.document.status) && (
                      <Button size="sm" onClick={() => handleSubmitDocFromArchive(docDetail.document.id)}>
                        <Send className="w-3.5 h-3.5" /> Ajukan untuk Persetujuan
                      </Button>
                    )}
                </div>

                {docDetail.canEdit &&
                  ['draft', 'perlu_perbaikan', 'siap_diajukan'].includes(docDetail.document.status) && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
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
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex flex-col items-center gap-2 bg-slate-50 dark:bg-slate-900/50">
                <img
                  src={apiUrl(`/api/public/verify/${encodeURIComponent(docDetail.document.verificationId)}/qr.svg`)}
                  alt={`QR ${docDetail.document.verificationId}`}
                  className="w-28 h-28 bg-white p-1.5 rounded-lg border border-slate-200"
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

            <div className="space-y-2">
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
                    <div key={att.id} className="py-1.5 flex items-center justify-between gap-2">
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
            </div>

            <div className="space-y-2">
              <p className="font-bold text-slate-900 dark:text-white">Riwayat Versi Berkas ({docDetail.versions.length})</p>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {docDetail.versions.map((v) => (
                  <div key={v.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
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
            </div>
          </div>
        )}
      </Modal>

      {/* Template Sample PDF Preview Modal */}
      <Modal
        open={Boolean(previewTemplate)}
        onClose={() => setPreviewTemplate(null)}
        title={`Pratinjau Templat — ${previewTemplate?.name || ''}`}
        maxWidth="max-w-4xl"
      >
        {previewTemplate && (
          <div className="h-[70vh] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
            <iframe
              title={`Pratinjau ${previewTemplate.code}`}
              src={apiUrl(`/api/doc-center/templates/${previewTemplate.id}/preview`)}
              className="w-full h-full border-0"
            />
          </div>
        )}
      </Modal>

      {/* Create Template Version Modal */}
      <Modal
        open={newTplOpen}
        onClose={() => setNewTplOpen(false)}
        title="Tambah atau Tingkatkan Versi Templat Resmi"
      >
        <form onSubmit={handleCreateTemplateVersion} className="space-y-3 text-xs">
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
          <div className="grid grid-cols-2 gap-3">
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
            <Button variant="outline" onClick={() => setNewTplOpen(false)}>
              Batal
            </Button>
            <Button type="submit" loading={savingTpl}>
              <FileBadge className="w-3.5 h-3.5" /> Simpan Versi Templat
            </Button>
          </div>
        </form>
      </Modal>

      {/* Adjust Sequence Modal */}
      <Modal
        open={Boolean(seqAdjust)}
        onClose={() => setSeqAdjust(null)}
        title={`Sesuaikan Counter Penomoran — ${seqAdjust?.categoryKey || ''}`}
      >
        {seqAdjust && (
          <form onSubmit={handleSaveSequenceAdjustment} className="space-y-3 text-xs">
            <p className="text-slate-600 dark:text-slate-300">
              Demi mencegah bentrokan nomor resmi, counter hanya dapat dinaikkan (tidak dapat diturunkan di bawah angka
              saat ini).
            </p>
            <Input
              label={`Urutan Terakhir Periode ${seqAdjust.periodKey}`}
              type="number"
              min={seqAdjust.lastSeq}
              value={seqAdjust.lastSeq}
              onChange={(e) => setSeqAdjust({ ...seqAdjust, lastSeq: Number(e.target.value) || 0 })}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSeqAdjust(null)}>
                Batal
              </Button>
              <Button type="submit">Simpan Urutan</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Edit Certificate Type Modal */}
      <Modal
        open={Boolean(editingCertType)}
        onClose={() => setEditingCertType(null)}
        title={`Edit Kode Jenis Sertifikat — ${editingCertType?.code || ''}`}
      >
        {editingCertType && (
          <form onSubmit={handleSaveEditedCertType} className="space-y-3 text-xs">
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
            <label className="flex items-center gap-2 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={editingCertType.isActive}
                onChange={(e) => setEditingCertType({ ...editingCertType, isActive: e.target.checked })}
              />
              <span>Aktif pada pilihan pembuatan dokumen &amp; sertifikat massal</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setEditingCertType(null)}>
                Batal
              </Button>
              <Button type="submit" loading={busyCertCode === editingCertType.code}>
                Simpan Perubahan
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Register External Document Modal */}
      <Modal
        open={extRegOpen}
        onClose={() => setExtRegOpen(false)}
        title="Registrasi Dokumen / Sertifikat Eksternal ke /verify"
        subtitle="Catat dokumen terbitan luar (SK, MoU, Sertifikat, Undangan) agar terindeks verifikasi SHA-256 dan nomor unik DPBI."
        maxWidth="max-w-2xl"
      >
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
            <Button variant="outline" onClick={() => setExtRegOpen(false)}>
              Batal
            </Button>
            <Button type="submit" loading={extRegSaving}>
              Daftarkan Dokumen Eksternal
            </Button>
          </div>
        </form>
      </Modal>
    </PageContainer>
  );
}
