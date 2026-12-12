import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileText,
  History,
  Lock,
  Mail,
  Paperclip,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiUploadFile, apiUrl } from '../lib/api';
import {
  ALLOWED_EMAIL_VARIABLES,
  formatTanggalIndonesia,
  OFFICIAL_BIDANGS,
  ROLE_LABELS,
  validateEmailTemplatePlaceholders,
} from '../lib/rbac';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import type { EmailCampaignRecord, EmailLogRecord, EmailTemplateRecord, InactiveReminderOverview, RoleCode } from '../lib/types';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  PageContainer,
  PageHeader,
  Select,
  Skeleton,
  StatusIndicator,
  Switch,
  Tabs,
  Textarea,
} from '../components/ui';

interface EmailOverviewResponse {
  runtime: {
    smtpConfigured: boolean;
    deliveryMode: 'smtp_live' | 'sandbox_outbox';
    senderAddress: string;
    batchLimit: number;
    ratePerMin: number;
    hostLabel: string | null;
  };
  scheduler?: {
    running: boolean;
    timezone: string;
    lastTickAt: string | null;
    scheduledCount: number;
    retryingCount: number;
    processingCount: number;
  };
  templates: EmailTemplateRecord[];
  campaigns: EmailCampaignRecord[];
  logs: EmailLogRecord[];
}

interface AudiencePreviewResponse {
  totalMatched: number;
  selectedCount: number;
  truncatedByLimit: boolean;
  batchLimit: number;
  sample: { email: string; fullName: string; jabatan: string; provinsi: string }[];
}

const ROLE_OPTIONS: RoleCode[] = [
  'super_admin',
  'wakil_super_admin',
  'penanggung_jawab',
  'pengurus_nasional',
  'sekretariat_nasional',
  'koordinator_wilayah',
  'duta',
  'alumni',
];

export function EmailCenterPage() {
  const { user, can, notify } = useAuth();
  const [data, setData] = useState<EmailOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('composer');

  // Composer state
  const [mode, setMode] = useState<'single' | 'bulk'>('bulk');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [bodyHtml, setBodyHtml] = useState('');
  const [composerView, setComposerView] = useState<'text' | 'html' | 'preview'>('text');
  const [nomorSurat, setNomorSurat] = useState('');
  const [tenggat, setTenggat] = useState('');
  const [tautan, setTautan] = useState('');
  const [allActive, setAllActive] = useState(false);
  const [selectedRoles, setSelectedRoles] = useState<string[]>(['koordinator_wilayah']);
  const [bidang, setBidang] = useState('');
  const [provinceCode, setProvinceCode] = useState(user?.role === 'koordinator_wilayah' ? user.provinceCode || '' : '');
  const [batchId, setBatchId] = useState('');
  const [manualEmailsText, setManualEmailsText] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [useQueue, setUseQueue] = useState(false);
  const [attachmentFiles, setAttachmentFiles] = useState<{ fileId: string; fileName: string; sizeBytes: number }[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [csvParsing, setCsvParsing] = useState(false);
  const [csvSummary, setCsvSummary] = useState<{
    totalValid: number;
    ignoredCount: number;
    delimiter: string;
    matchedInSystem: number;
    errorCsv: string;
  } | null>(null);

  const [preview, setPreview] = useState<AudiencePreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);

  // Campaign / log management & live SMTP verification
  const [smtpVerifyResult, setSmtpVerifyResult] = useState<{
    ok: boolean;
    smtpConfigured: boolean;
    host: string | null;
    port: number;
    latencyMs: number;
    error: string | null;
    checkedAt: string;
  } | null>(null);
  const [verifyingSmtp, setVerifyingSmtp] = useState(false);
  const [campaignSearch, setCampaignSearch] = useState('');
  const [campaignStatusFilter, setCampaignStatusFilter] = useState('');
  const [campaignSort, setCampaignSort] = useState<'terbaru' | 'terlama' | 'jadwal' | 'judul'>('terbaru');
  const [detailCampaign, setDetailCampaign] = useState<EmailCampaignRecord | null>(null);
  const [editCampaign, setEditCampaign] = useState<EmailCampaignRecord | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTemplateId, setEditTemplateId] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editBodyText, setEditBodyText] = useState('');
  const [editBodyHtml, setEditBodyHtml] = useState('');
  const [editAudienceMode, setEditAudienceMode] = useState<'single' | 'bulk'>('single');
  const [editAllActive, setEditAllActive] = useState(false);
  const [editRoles, setEditRoles] = useState<string[]>([]);
  const [editBidang, setEditBidang] = useState('');
  const [editProvinceCode, setEditProvinceCode] = useState('');
  const [editBatchId, setEditBatchId] = useState('');
  const [editManualEmailsText, setEditManualEmailsText] = useState('');
  const [editPreviewCount, setEditPreviewCount] = useState<number | null>(null);
  const [editPreviewLoading, setEditPreviewLoading] = useState(false);
  const [editAttachments, setEditAttachments] = useState<{ fileId: string; fileName: string; sizeBytes: number }[]>([]);
  const [uploadingEditAttachment, setUploadingEditAttachment] = useState(false);
  const [editScheduledAt, setEditScheduledAt] = useState('');
  const [editPaused, setEditPaused] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteCampaignTarget, setDeleteCampaignTarget] = useState<EmailCampaignRecord | null>(null);
  const [deletingCampaign, setDeletingCampaign] = useState(false);

  const [logCampaignFilter, setLogCampaignFilter] = useState('');
  const [cancelCampaignId, setCancelCampaignId] = useState<string | null>(null);
  const [rescheduleCampaign, setRescheduleCampaign] = useState<EmailCampaignRecord | null>(null);
  const [rescheduleAt, setRescheduleAt] = useState('');
  const [rescheduling, setRescheduling] = useState(false);
  const [schedulerTicking, setSchedulerTicking] = useState(false);
  const [queueBusyId, setQueueBusyId] = useState<string | null>(null);
  const [liveProgressById, setLiveProgressById] = useState<
    Record<
      string,
      {
        status: string;
        totalRecipients: number;
        sentCount: number;
        failedCount: number;
        queuedCount: number;
        processingCount: number;
        progressPercent: number;
        processingDurationMs: number;
      }
    >
  >({});

  // Template create / edit / history / attachments / filters
  const [tplSearch, setTplSearch] = useState('');
  const [tplCategoryFilter, setTplCategoryFilter] = useState('');
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState('Koordinasi Nasional');
  const [tplSubject, setTplSubject] = useState('');
  const [tplBody, setTplBody] = useState('');
  const [tplBodyHtml, setTplBodyHtml] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);
  const [historyModalTpl, setHistoryModalTpl] = useState<EmailTemplateRecord | null>(null);
  const [tplHistory, setTplHistory] = useState<
    { id: string; version: number; subject: string; body_text: string; body_html: string | null; updated_by: string; created_at: string }[]
  >([]);
  const [tplHistoryLoading, setTplHistoryLoading] = useState(false);
  const [attModalTpl, setAttModalTpl] = useState<EmailTemplateRecord | null>(null);
  const [uploadingTplAtt, setUploadingTplAtt] = useState(false);

  // Inactive login reminders (Super Admin / Wakil Super Admin)
  const canManageInactiveReminders = user ? ['super_admin', 'wakil_super_admin'].includes(user.role) : false;
  const isSuperAdmin = user?.role === 'super_admin';
  const [inactiveData, setInactiveData] = useState<InactiveReminderOverview | null>(null);
  const [inactiveLoading, setInactiveLoading] = useState(false);
  const [inactiveCfgEnabled, setInactiveCfgEnabled] = useState(true);
  const [inactiveCfgLimit, setInactiveCfgLimit] = useState(50);
  const [savingInactiveCfg, setSavingInactiveCfg] = useState(false);
  const [runningSweep, setRunningSweep] = useState(false);
  const [exclusionReasonByUser, setExclusionReasonByUser] = useState<Record<string, string>>({});

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<EmailOverviewResponse>('/api/email/overview');
      setData(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat Pusat Email.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const loadInactiveReminders = useCallback(async () => {
    if (!canManageInactiveReminders) return;
    setInactiveLoading(true);
    try {
      const res = await apiGet<{ ok: boolean } & InactiveReminderOverview>('/api/email/inactive-reminders');
      setInactiveData(res);
      setInactiveCfgEnabled(res.config.enabled);
      setInactiveCfgLimit(res.config.dailyLimit);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat status pengingat tidak aktif.', 'error');
    } finally {
      setInactiveLoading(false);
    }
  }, [canManageInactiveReminders, notify]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (activeTab === 'inactive' && canManageInactiveReminders) {
      loadInactiveReminders();
    }
  }, [activeTab, canManageInactiveReminders, loadInactiveReminders]);

  const handleSaveInactiveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingInactiveCfg(true);
    try {
      await apiPatch('/api/email/inactive-reminders/config', {
        enabled: inactiveCfgEnabled,
        dailyLimit: inactiveCfgLimit,
      });
      notify('Konfigurasi pengingat akun tidak aktif diperbarui.', 'success');
      await loadInactiveReminders();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi pengingat.', 'error');
    } finally {
      setSavingInactiveCfg(false);
    }
  };

  const handleRunInactiveSweep = async () => {
    setRunningSweep(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        summary: { checkedUsers: number; sentCount: number; skippedLimitCount: number };
        overview: InactiveReminderOverview;
      }>('/api/email/inactive-reminders/run', { forceEvenIfDisabled: false });
      setInactiveData(res.overview);
      notify(
        `Sapuan selesai: ${res.summary.checkedUsers} akun diperiksa, ${res.summary.sentCount} pengingat dikirim.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan sapuan pengingat.', 'error');
    } finally {
      setRunningSweep(false);
    }
  };

  const handleExcludeInactiveUser = async (userId: string) => {
    try {
      const res = await apiPost<{ ok: boolean; overview: InactiveReminderOverview }>(
        '/api/email/inactive-reminders/exclusions',
        {
          userId,
          reason: exclusionReasonByUser[userId]?.trim() || 'Dikecualikan sementara oleh Super Admin',
        }
      );
      setInactiveData(res.overview);
      notify('Akun ditambahkan ke daftar pengecualian pengingat.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengecualikan akun.', 'error');
    }
  };

  const handleRemoveInactiveExclusion = async (userId: string) => {
    try {
      const res = await apiDelete<{ ok: boolean; overview: InactiveReminderOverview }>(
        `/api/email/inactive-reminders/exclusions/${encodeURIComponent(userId)}`
      );
      setInactiveData(res.overview);
      notify('Pengecualian pengingat akun dicabut.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencabut pengecualian.', 'error');
    }
  };

  useEffect(() => {
    if (!data?.campaigns) return;
    const activeIds = data.campaigns
      .filter((c) => !c.paused && ['dalam_antrean', 'sedang_diproses', 'sedang_dikirim'].includes(c.status))
      .map((c) => c.id);
    if (activeIds.length === 0) return;

    let cancelled = false;
    const poll = async () => {
      for (const cid of activeIds) {
        try {
          const prog = await apiGet<any>(`/api/email/campaigns/${cid}/progress`);
          if (!cancelled) {
            setLiveProgressById((prev) => ({ ...prev, [cid]: prog }));
          }
        } catch {
          // ignore
        }
      }
    };
    poll();
    const timer = window.setInterval(poll, 2200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [data?.campaigns]);

  const parsedManualEmails = useMemo(
    () =>
      manualEmailsText
        .split(/[\n,;]+/)
        .map((e) => e.trim())
        .filter(Boolean),
    [manualEmailsText]
  );

  const buildAudienceFilter = useCallback(
    () => ({
      mode,
      allActive: mode === 'bulk' ? allActive : false,
      roles: mode === 'bulk' && !allActive ? selectedRoles : undefined,
      bidang: mode === 'bulk' && bidang ? bidang : undefined,
      provinceCode: mode === 'bulk' && provinceCode ? provinceCode : undefined,
      batchId: mode === 'bulk' && batchId ? batchId : undefined,
      manualEmails: parsedManualEmails.length > 0 ? parsedManualEmails : undefined,
    }),
    [mode, allActive, selectedRoles, bidang, provinceCode, batchId, parsedManualEmails]
  );

  const handleSelectTemplate = (tplId: string) => {
    setSelectedTemplateId(tplId);
    const tpl = data?.templates.find((t) => t.id === tplId);
    if (tpl) {
      if (!title) setTitle(tpl.name);
      setSubject(tpl.subject);
      setBodyText(tpl.bodyText);
      setBodyHtml(tpl.bodyHtml || '');
      if (tpl.attachments && tpl.attachments.length > 0) {
        setAttachmentFiles(
          tpl.attachments.map((a) => ({
            fileId: a.fileId,
            fileName: a.fileName,
            sizeBytes: a.sizeBytes,
          }))
        );
      }
    }
  };

  const handleComposerAttachmentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAttachment(true);
    try {
      const up = await apiUploadFile(file, 'email');
      setAttachmentFiles((prev) =>
        prev.some((f) => f.fileId === up.fileId)
          ? prev
          : [...prev, { fileId: up.fileId, fileName: up.fileName, sizeBytes: up.sizeBytes }]
      );
      notify(`Lampiran "${up.fileName}" siap disertakan.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah lampiran email.', 'error');
    } finally {
      setUploadingAttachment(false);
      e.target.value = '';
    }
  };

  const placeholderCheck = useMemo(() => {
    const s = validateEmailTemplatePlaceholders(subject);
    const b = validateEmailTemplatePlaceholders(bodyText);
    const h = bodyHtml.trim() ? validateEmailTemplatePlaceholders(bodyHtml) : { valid: true, invalidVariables: [] as string[] };
    return {
      valid: s.valid && b.valid && h.valid,
      invalid: [...s.invalidVariables, ...b.invalidVariables, ...h.invalidVariables],
    };
  }, [subject, bodyText, bodyHtml]);

  const insertVariableIntoComposer = (varName: string) => {
    const token = `{{${varName}}}`;
    if (composerView === 'html') {
      setBodyHtml((prev) => (prev ? `${prev} ${token}` : token));
    } else {
      setBodyText((prev) => (prev ? `${prev} ${token}` : token));
    }
  };

  const handleCsvRecipientsUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvParsing(true);
    try {
      const csvText = await file.text();
      const res = await apiPost<{
        emails: string[];
        totalValid: number;
        ignoredCount: number;
        delimiter: string;
        matchedInSystem: number;
        errorCsv: string;
      }>('/api/email/parse-csv', { csvText });
      const existing = parsedManualEmails.map((em) => em.toLowerCase());
      const merged = Array.from(new Set([...existing, ...res.emails]));
      setManualEmailsText(merged.join('\n'));
      setCsvSummary({
        totalValid: res.totalValid,
        ignoredCount: res.ignoredCount,
        delimiter: res.delimiter || ',',
        matchedInSystem: res.matchedInSystem || 0,
        errorCsv: res.errorCsv || '',
      });
      notify(
        `${res.totalValid} email valid diekstrak dari CSV${res.ignoredCount > 0 ? ` (${res.ignoredCount} baris diabaikan)` : ''}.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses berkas CSV penerima.', 'error');
    } finally {
      setCsvParsing(false);
      e.target.value = '';
    }
  };

  const downloadCsvErrors = () => {
    if (!csvSummary?.errorCsv) return;
    const blob = new Blob([csvSummary.errorCsv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'baris-gagal-penerima-email.csv';
    a.click();
  };

  const handlePreviewAudience = async () => {
    setPreviewLoading(true);
    try {
      const res = await apiPost<AudiencePreviewResponse>('/api/email/audience-preview', {
        filter: buildAudienceFilter(),
      });
      setPreview(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghitung pratinjau penerima.', 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const submitCampaign = async (actionMode: 'send_now' | 'save_draft' | 'schedule' | 'test_self') => {
    if (!subject.trim() || !bodyText.trim()) {
      notify('Subjek dan isi email wajib diisi.', 'warning');
      return;
    }
    if (!placeholderCheck.valid) {
      notify(`Terdapat variabel templat tidak valid: ${placeholderCheck.invalid.join(', ')}`, 'error');
      return;
    }
    if (actionMode === 'schedule' && !scheduledAt) {
      notify('Pilih tanggal dan jam penjadwalan terlebih dahulu.', 'warning');
      return;
    }

    setSending(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        campaignId: string;
        deliveryMode: string;
        totalRecipients: number;
        sentCount: number;
        queuedCount?: number;
        failedCount: number;
      }>('/api/email/send', {
        title: title.trim() || subject.trim(),
        templateId: selectedTemplateId || null,
        subject: subject.trim(),
        bodyText: bodyText.trim(),
        bodyHtml: bodyHtml.trim() || null,
        nomorSurat: nomorSurat.trim() || undefined,
        tenggat: tenggat.trim() || undefined,
        tautan: tautan.trim() || undefined,
        audienceFilter: buildAudienceFilter(),
        actionMode,
        scheduledAt: actionMode === 'schedule' ? new Date(scheduledAt).toISOString() : null,
        attachmentFileIds: attachmentFiles.map((f) => f.fileId),
        useQueue,
      });

      const modeInfo =
        res.deliveryMode === 'smtp_live'
          ? 'melalui Server SMTP Resmi'
          : 'ke Antrean Internal Sistem';
      if (actionMode === 'save_draft') {
        notify('Draf kampanye email berhasil disimpan.', 'success');
      } else if (actionMode === 'schedule') {
        notify('Kampanye email berhasil dijadwalkan.', 'success');
        setActiveTab('scheduled');
      } else if (res.queuedCount && res.queuedCount > 0) {
        notify(
          `Kampanye masuk antrean (${res.sentCount} diproses, ${res.queuedCount} mengantre dari ${res.totalRecipients} penerima).`,
          'success'
        );
        setActiveTab('scheduled');
      } else {
        notify(
          `Berhasil diproses ${modeInfo}: ${res.sentCount} dari ${res.totalRecipients} penerima.`,
          res.failedCount > 0 ? 'warning' : 'success'
        );
      }
      setConfirmSendOpen(false);
      await loadOverview();
      if (res.campaignId && res.queuedCount && res.queuedCount > 0) {
        apiGet<{
          status: string;
          totalRecipients: number;
          sentCount: number;
          failedCount: number;
          queuedCount: number;
          processingCount: number;
          progressPercent: number;
          processingDurationMs: number;
        }>(`/api/email/campaigns/${res.campaignId}/progress`)
          .then((prog) => setLiveProgressById((prev) => ({ ...prev, [res.campaignId]: prog })))
          .catch(() => {});
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses pengiriman email.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleCancelCampaign = async () => {
    if (!cancelCampaignId) return;
    try {
      await apiPost(`/api/email/campaigns/${cancelCampaignId}/cancel`);
      notify('Kampanye berhasil dibatalkan.', 'success');
      setCancelCampaignId(null);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membatalkan kampanye.', 'error');
    }
  };

  const handlePauseCampaign = async (id: string) => {
    setQueueBusyId(id);
    try {
      await apiPost(`/api/email/campaigns/${id}/pause`);
      notify('Antrean kampanye dijeda.', 'info');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjeda kampanye.', 'error');
    } finally {
      setQueueBusyId(null);
    }
  };

  const handleResumeCampaign = async (id: string) => {
    setQueueBusyId(id);
    try {
      const res = await apiPost<{ processed: number; remaining: number }>(`/api/email/campaigns/${id}/resume`);
      notify(`Kampanye dilanjutkan (${res.processed} diproses, ${res.remaining} tersisa).`, 'success');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal melanjutkan kampanye.', 'error');
    } finally {
      setQueueBusyId(null);
    }
  };

  const handleProcessNextBatch = async (id: string) => {
    setQueueBusyId(id);
    try {
      const res = await apiPost<{ processed: number; remaining: number }>(`/api/email/campaigns/${id}/process-next`);
      notify(`Batch antrean diproses (${res.processed} penerima, sisa ${res.remaining}).`, 'info');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses batch berikutnya.', 'error');
    } finally {
      setQueueBusyId(null);
    }
  };

  const handleRetryCampaign = async (id: string) => {
    try {
      const res = await apiPost<{ retried: number; succeeded: number }>(`/api/email/campaigns/${id}/retry`);
      notify(`Percobaan ulang selesai: ${res.succeeded} dari ${res.retried} penerima berhasil diproses.`, 'info');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencoba ulang pengiriman.', 'error');
    }
  };

  const handleSchedulerTick = async () => {
    setSchedulerTicking(true);
    try {
      const res = await apiPost<{
        summary?: { checked: number; started: number; processed: number };
      }>('/api/email/scheduler/tick');
      const started = res.summary?.started ?? 0;
      const processed = res.summary?.processed ?? 0;
      notify(
        `Tick penjadwal selesai: ${started} jadwal dimulai, ${processed} penerima diproses.`,
        'success'
      );
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan tick penjadwal email.', 'error');
    } finally {
      setSchedulerTicking(false);
    }
  };

  const handleSaveReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleCampaign || !rescheduleAt) return;
    setRescheduling(true);
    try {
      await apiPatch(`/api/email/campaigns/${rescheduleCampaign.id}/schedule`, {
        scheduledAt: new Date(rescheduleAt).toISOString(),
        timezone: 'Asia/Jakarta',
      });
      notify('Jadwal kampanye diperbarui (Zona Waktu Asia/Jakarta).', 'success');
      setRescheduleCampaign(null);
      setRescheduleAt('');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjadwal ulang kampanye.', 'error');
    } finally {
      setRescheduling(false);
    }
  };

  const handleVerifySmtp = async () => {
    setVerifyingSmtp(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        verification: {
          ok: boolean;
          smtpConfigured: boolean;
          host: string | null;
          port: number;
          latencyMs: number;
          error: string | null;
          checkedAt: string;
        };
      }>('/api/email/smtp/verify');
      setSmtpVerifyResult(res.verification);
      notify(
        res.ok
          ? `Koneksi SMTP ke ${res.verification.host}:${res.verification.port} berhasil (${res.verification.latencyMs}ms).`
          : res.verification.error || 'Server SMTP belum terkonfigurasi atau gagal dihubungi.',
        res.ok ? 'success' : 'warning'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menguji koneksi SMTP.', 'error');
    } finally {
      setVerifyingSmtp(false);
    }
  };

  const toLocalDateTimeInput = (iso?: string | null): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const buildEditAudienceFilter = () => {
    const manualList = editManualEmailsText
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      mode: editAudienceMode,
      allActive: editAudienceMode === 'bulk' ? editAllActive : false,
      roles: editAudienceMode === 'bulk' && !editAllActive && editRoles.length > 0 ? editRoles : undefined,
      bidang: editAudienceMode === 'bulk' && editBidang ? editBidang : undefined,
      provinceCode: editAudienceMode === 'bulk' && editProvinceCode ? editProvinceCode : undefined,
      batchId: editAudienceMode === 'bulk' && editBatchId ? editBatchId : undefined,
      manualEmails: manualList.length > 0 ? manualList : undefined,
    };
  };

  const handleEditAudiencePreview = async () => {
    setEditPreviewLoading(true);
    try {
      const res = await apiPost<AudiencePreviewResponse>('/api/email/audience-preview', {
        filter: buildEditAudienceFilter(),
      });
      setEditPreviewCount(res.selectedCount);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghitung penerima.', 'error');
    } finally {
      setEditPreviewLoading(false);
    }
  };

  const handleEditAttachmentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingEditAttachment(true);
    try {
      const up = await apiUploadFile(file, 'email');
      setEditAttachments((prev) =>
        prev.some((f) => f.fileId === up.fileId)
          ? prev
          : [...prev, { fileId: up.fileId, fileName: up.fileName, sizeBytes: up.sizeBytes }]
      );
      notify(`Lampiran "${up.fileName}" ditambahkan.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah lampiran.', 'error');
    } finally {
      setUploadingEditAttachment(false);
      e.target.value = '';
    }
  };

  const openEditCampaignModal = (c: EmailCampaignRecord) => {
    const af = c.audienceFilter || { mode: 'single' };
    setEditCampaign(c);
    setEditTitle(c.title);
    setEditTemplateId(c.templateId || '');
    setEditSubject(c.subject);
    setEditBodyText(c.bodyText);
    setEditBodyHtml(c.bodyHtml || '');
    setEditAudienceMode(af.mode === 'bulk' ? 'bulk' : 'single');
    setEditAllActive(Boolean(af.allActive));
    setEditRoles(Array.isArray(af.roles) ? af.roles : []);
    setEditBidang(af.bidang || '');
    setEditProvinceCode(af.provinceCode || '');
    setEditBatchId(af.batchId || '');
    setEditManualEmailsText(Array.isArray(af.manualEmails) ? af.manualEmails.join(', ') : '');
    setEditPreviewCount(c.totalRecipients ?? null);
    setEditAttachments(
      (c.attachments || []).map((a) => ({
        fileId: a.fileId,
        fileName: a.fileName,
        sizeBytes: a.sizeBytes,
      }))
    );
    setEditScheduledAt(toLocalDateTimeInput(c.scheduledAt));
    setEditPaused(Boolean(c.paused));
  };

  const handleSaveEditCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editCampaign) return;
    setSavingEdit(true);
    try {
      await apiPatch(`/api/email/campaigns/${editCampaign.id}`, {
        title: editTitle.trim(),
        templateId: editTemplateId || null,
        subject: editSubject.trim(),
        bodyText: editBodyText.trim(),
        bodyHtml: editBodyHtml.trim() || null,
        audienceFilter: buildEditAudienceFilter(),
        attachmentFileIds: editAttachments.map((f) => f.fileId),
        paused: editPaused,
        scheduledAt: editScheduledAt ? new Date(editScheduledAt).toISOString() : null,
        timezone: 'Asia/Jakarta',
      });
      notify('Perubahan kampanye email berhasil disimpan.', 'success');
      setEditCampaign(null);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui kampanye email.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteCampaign = async () => {
    if (!deleteCampaignTarget) return;
    setDeletingCampaign(true);
    try {
      await apiDelete(`/api/email/campaigns/${deleteCampaignTarget.id}`);
      notify(`Kampanye "${deleteCampaignTarget.title}" berhasil dihapus.`, 'success');
      setDeleteCampaignTarget(null);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus kampanye email.', 'error');
    } finally {
      setDeletingCampaign(false);
    }
  };

  const openCreateTemplateModal = () => {
    setEditingTemplateId(null);
    setTplName('');
    setTplCategory('Koordinasi Nasional');
    setTplSubject('');
    setTplBody('');
    setTplBodyHtml('');
    setTemplateModalOpen(true);
  };

  const openEditTemplateModal = (tpl: EmailTemplateRecord) => {
    setEditingTemplateId(tpl.id);
    setTplName(tpl.name);
    setTplCategory(tpl.category);
    setTplSubject(tpl.subject);
    setTplBody(tpl.bodyText);
    setTplBodyHtml(tpl.bodyHtml || '');
    setTemplateModalOpen(true);
  };

  const openTemplateHistory = async (tpl: EmailTemplateRecord) => {
    setHistoryModalTpl(tpl);
    setTplHistory([]);
    setTplHistoryLoading(true);
    try {
      const res = await apiGet<{
        history: { id: string; version: number; subject: string; body_text: string; body_html: string | null; updated_by: string; created_at: string }[];
      }>(`/api/email/templates/${tpl.id}/history`);
      setTplHistory(res.history || []);
    } catch {
      setTplHistory([]);
    } finally {
      setTplHistoryLoading(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTpl(true);
    try {
      if (editingTemplateId) {
        const res = await apiPut<{ version: number }>(`/api/email/templates/${editingTemplateId}`, {
          name: tplName,
          category: tplCategory,
          subject: tplSubject,
          bodyText: tplBody,
          bodyHtml: tplBodyHtml.trim() || null,
        });
        notify(`Templat diperbarui ke Versi ${res.version} (versi lama disimpan di riwayat).`, 'success');
      } else {
        await apiPost('/api/email/templates', {
          name: tplName,
          category: tplCategory,
          subject: tplSubject,
          bodyText: tplBody,
          bodyHtml: tplBodyHtml.trim() || null,
        });
        notify('Templat email resmi berhasil ditambahkan.', 'success');
      }
      setTemplateModalOpen(false);
      setEditingTemplateId(null);
      setTplName('');
      setTplSubject('');
      setTplBody('');
      setTplBodyHtml('');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan templat.', 'error');
    } finally {
      setSavingTpl(false);
    }
  };

  const toggleRole = (role: string) => {
    setSelectedRoles((prev) => (prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]));
  };

  const handleToggleTemplateStatus = async (tpl: EmailTemplateRecord) => {
    try {
      await apiPatch(`/api/email/templates/${tpl.id}/status`, { isActive: !tpl.isActive });
      notify(`Templat "${tpl.name}" ${!tpl.isActive ? 'diaktifkan' : 'dinonaktifkan'}.`, 'success');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah status templat.', 'error');
    }
  };

  const handleAttachFileToTemplate = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !attModalTpl) return;
    setUploadingTplAtt(true);
    try {
      const up = await apiUploadFile(file, 'email');
      await apiPost(`/api/email/templates/${attModalTpl.id}/attachments`, { fileId: up.fileId });
      notify(`Lampiran "${up.fileName}" ditambahkan ke templat.`, 'success');
      const refreshed = await apiGet<EmailOverviewResponse>('/api/email/overview');
      setData(refreshed);
      const updated = refreshed.templates.find((item) => item.id === attModalTpl.id) || null;
      setAttModalTpl(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambahkan lampiran templat.', 'error');
    } finally {
      setUploadingTplAtt(false);
      e.target.value = '';
    }
  };

  const handleRemoveTemplateAttachment = async (templateId: string, attachmentId: string) => {
    try {
      await apiDelete(`/api/email/templates/${templateId}/attachments/${attachmentId}`);
      notify('Lampiran templat dihapus.', 'info');
      const refreshed = await apiGet<EmailOverviewResponse>('/api/email/overview');
      setData(refreshed);
      const updated = refreshed.templates.find((item) => item.id === templateId) || null;
      setAttModalTpl(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus lampiran templat.', 'error');
    }
  };

  const scheduledCampaigns = useMemo(() => {
    if (!data) return [];
    const allowed = new Set(['draft', 'terjadwal', 'dalam_antrean', 'sedang_dikirim', 'menunggu_percobaan_ulang']);
    return data.campaigns.filter((c) => allowed.has(c.status));
  }, [data]);

  const sentCampaigns = useMemo(() => {
    if (!data) return [];
    return data.campaigns.filter((c) => c.status === 'terkirim');
  }, [data]);

  const failedCampaigns = useMemo(() => {
    if (!data) return [];
    const failedStatuses = new Set(['gagal', 'sebagian_gagal', 'dibatalkan']);
    return data.campaigns.filter((c) => failedStatuses.has(c.status));
  }, [data]);

  const visibleCampaigns = useMemo(() => {
    const base =
      activeTab === 'scheduled'
        ? scheduledCampaigns
        : activeTab === 'sent'
        ? sentCampaigns
        : activeTab === 'failed'
        ? failedCampaigns
        : [];
    const q = campaignSearch.trim().toLowerCase();
    const filtered = base.filter((c) => {
      if (campaignStatusFilter && c.status !== campaignStatusFilter) return false;
      if (
        q &&
        !c.title.toLowerCase().includes(q) &&
        !c.subject.toLowerCase().includes(q) &&
        !c.createdByName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (campaignSort === 'judul') return a.title.localeCompare(b.title, 'id');
      if (campaignSort === 'terlama') return Date.parse(a.createdAt) - Date.parse(b.createdAt);
      if (campaignSort === 'jadwal') {
        const aTime = Date.parse(a.scheduledAt || a.sentAt || a.createdAt);
        const bTime = Date.parse(b.scheduledAt || b.sentAt || b.createdAt);
        return aTime - bTime;
      }
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });
  }, [activeTab, scheduledCampaigns, sentCampaigns, failedCampaigns, campaignSearch, campaignStatusFilter, campaignSort]);

  const filteredLogs = useMemo(() => {
    if (!data) return [];
    if (!logCampaignFilter) return data.logs;
    return data.logs.filter((l) => l.campaignId === logCampaignFilter);
  }, [data, logCampaignFilter]);

  const templateCategories = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.templates.map((t) => t.category || 'Umum'))).sort();
  }, [data]);

  const filteredTemplates = useMemo(() => {
    if (!data) return [];
    const q = tplSearch.trim().toLowerCase();
    return data.templates.filter((t) => {
      if (tplCategoryFilter && (t.category || 'Umum') !== tplCategoryFilter) return false;
      if (
        q &&
        !t.name.toLowerCase().includes(q) &&
        !t.subject.toLowerCase().includes(q) &&
        !t.code.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [data, tplSearch, tplCategoryFilter]);

  const canPublishBulk = can('email', 'publish');
  const canCreate = can('email', 'create');

  if (loading || !data) {
    return (
      <PageContainer>
        <PageHeader title="Pusat Email & Pengiriman Massal" />
        <Skeleton rows={5} />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Pusat Email & Pengiriman Massal"
        description="Komunikasi resmi DPBI ke individu maupun segmen peran/wilayah/angkatan secara teraudit dan terhindar dari duplikasi penerima."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canCreate && (
              <Button
                variant="secondary"
                size="sm"
                onClick={openCreateTemplateModal}
              >
                <Plus className="w-4 h-4" /> Templat Baru
              </Button>
            )}
            <a
              href={apiUrl(`/api/email/logs/export${logCampaignFilter ? `?campaignId=${encodeURIComponent(logCampaignFilter)}` : ''}`)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0284C7]"
            >
              <Download className="w-3.5 h-3.5" /> Ekspor Log CSV
            </a>
          </div>
        }
      />

      {/* Honest Runtime Mode Banner */}
      <Card
        className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          data.runtime.deliveryMode === 'smtp_live'
            ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/30'
            : 'border-amber-200 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/25'
        }`}
      >
        <div className="flex items-start gap-3">
          {data.runtime.deliveryMode === 'smtp_live' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          )}
          <div>
            <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
              {data.runtime.deliveryMode === 'smtp_live'
                ? `Mode Pengiriman Aktif: SMTP Resmi (${data.runtime.hostLabel})`
                : 'Mode Pengiriman Saat Ini: Antrean Internal Portal (Mode Evaluasi)'}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              {data.runtime.deliveryMode === 'smtp_live'
                ? `Email dikirim langsung melalui server SMTP resmi (${data.runtime.hostLabel}) dengan batas laju ${data.runtime.ratePerMin}/menit.`
                : 'Server pengirim email eksternal belum diaktifkan pada lingkungan ini. Email dicatat dan dipratinjau secara aman di antrean internal tanpa mengirim pesan keluar sungguhan.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
            Pengirim: {data.runtime.senderAddress} · Maks {data.runtime.batchLimit} penerima/batch
          </span>
          <Button size="sm" variant="secondary" loading={verifyingSmtp} onClick={handleVerifySmtp}>
            <RefreshCw className="w-3.5 h-3.5" /> Uji Koneksi SMTP Live
          </Button>
        </div>
      </Card>

      {smtpVerifyResult && (
        <Card
          className={`px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs ${
            smtpVerifyResult.ok
              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/25'
              : 'border-amber-200 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/25'
          }`}
        >
          <div className="flex items-center gap-2">
            <StatusIndicator
              status={smtpVerifyResult.ok ? 'sehat' : smtpVerifyResult.smtpConfigured ? 'kritis' : 'belum_dikonfigurasi'}
              customLabel={
                smtpVerifyResult.ok
                  ? `SMTP Terhubung (${smtpVerifyResult.latencyMs} ms)`
                  : smtpVerifyResult.smtpConfigured
                  ? 'Koneksi SMTP Gagal'
                  : 'SMTP Belum Dikonfigurasi'
              }
            />
            <span className="text-slate-700 dark:text-slate-300">
              {smtpVerifyResult.ok
                ? `Server ${smtpVerifyResult.host}:${smtpVerifyResult.port} siap mengirim email resmi.`
                : smtpVerifyResult.error}
            </span>
          </div>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            Diperiksa: {formatTanggalIndonesia(smtpVerifyResult.checkedAt, true)}
          </span>
        </Card>
      )}

      {data.scheduler && (
        <Card className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <StatusIndicator
              status={data.scheduler.running ? 'aktif' : 'menunggu'}
              customLabel={data.scheduler.running ? 'Penjadwal Persisten Aktif' : 'Penjadwal Siaga'}
            />
            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
              Zona: {data.scheduler.timezone} · Terjadwal: <strong>{data.scheduler.scheduledCount}</strong> · Retry:{' '}
              <strong>{data.scheduler.retryingCount}</strong> · Diproses: <strong>{data.scheduler.processingCount}</strong>
            </span>
            {data.scheduler.lastTickAt && (
              <span className="text-[11px] text-slate-500 tabular-nums">
                Tick terakhir: {formatTanggalIndonesia(data.scheduler.lastTickAt, true)}
              </span>
            )}
          </div>
          {canCreate && (
            <Button size="sm" variant="secondary" loading={schedulerTicking} onClick={handleSchedulerTick}>
              <RefreshCw className="w-3.5 h-3.5" /> Jalankan Tick Penjadwal
            </Button>
          )}
        </Card>
      )}

      <Tabs
        activeTab={activeTab}
        onChange={(nextTab) => {
          setActiveTab(nextTab);
          setCampaignStatusFilter('');
        }}
        tabs={[
          { id: 'composer', label: 'Komposer & Audiens' },
          { id: 'scheduled', label: `Email Terjadwal (${scheduledCampaigns.length})` },
          { id: 'sent', label: `Email Terkirim (${sentCampaigns.length})` },
          { id: 'failed', label: `Email Gagal (${failedCampaigns.length})` },
          { id: 'logs', label: `Log Pengiriman (${data.logs.length})` },
          { id: 'templates', label: `Templat Resmi (${data.templates.length})` },
          ...(canManageInactiveReminders
            ? [{ id: 'inactive', label: 'Pengingat Tidak Aktif (7/14/30h)' }]
            : []),
        ]}
      />

      {activeTab === 'composer' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Left 2 Columns: Composer */}
          <Card className="lg:col-span-2 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Susun Pesan Email</h2>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setMode('single')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                    mode === 'single' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-500'
                  }`}
                >
                  Penerima Tunggal / Manual
                </button>
                <button
                  type="button"
                  onClick={() => setMode('bulk')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                    mode === 'bulk' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-500'
                  }`}
                >
                  Segmen Massal (Bulk)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Gunakan Templat Resmi (Opsional)"
                value={selectedTemplateId}
                onChange={(e) => handleSelectTemplate(e.target.value)}
              >
                <option value="">-- Tulis Manual --</option>
                {data.templates.map((t) => (
                  <option key={t.id} value={t.id} disabled={!t.isActive}>
                    {t.name} ({t.category}){!t.isActive ? ' [Nonaktif]' : ''}
                  </option>
                ))}
              </Select>
              <Input
                label="Judul Kampanye / Catatan Internal"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Mis. Pengingat Batas LKL November 2026"
              />
            </div>

            <Input
              label="Subjek Email *"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="[SATU DPBI] Pengingat Batas Pengumpulan LKL {{provinsi}}"
            />

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Editor &amp; Pratinjau Isi Pesan *
                </span>
                <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold">
                  {[
                    ['text', 'Teks Biasa'],
                    ['html', 'HTML Email'],
                    ['preview', 'Pratinjau'],
                  ].map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setComposerView(k as typeof composerView)}
                      className={`px-2.5 py-1 rounded-md ${
                        composerView === k
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {composerView === 'text' && (
                <Textarea
                  rows={7}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  placeholder="Yth. {{nama}} ({{jabatan}} - {{provinsi}}), ..."
                />
              )}

              {composerView === 'html' && (
                <Textarea
                  rows={7}
                  value={bodyHtml}
                  onChange={(e) => setBodyHtml(e.target.value)}
                  placeholder="<p>Yth. <strong>{{nama}}</strong> ({{jabatan}} - {{provinsi}}),</p>"
                />
              )}

              {composerView === 'preview' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-900 p-3 sm:p-5 text-xs">
                  <div className="max-w-[600px] mx-auto rounded-2xl overflow-hidden shadow-md border border-slate-200/80 dark:border-slate-800 bg-[#F8FAFC]">
                    {/* Dark Hero Slate-900 + Dual Brand Logos */}
                    <div className="bg-[#0F172A] px-5 pt-5 pb-12 text-white">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src="/assets/optimized/logotp_bf31c116.webp"
                            alt="Logo Resmi DPBI"
                            width={32}
                            height={32}
                            loading="lazy"
                            decoding="async"
                            className="h-8 w-auto object-contain shrink-0"
                          />
                          <span className="h-5 w-px bg-white/25 shrink-0" aria-hidden="true" />
                          <img
                            src="/assets/optimized/icon-utama_7bb14cc7.webp"
                            alt="Logo SATU DPBI"
                            width={76}
                            height={28}
                            loading="lazy"
                            decoding="async"
                            className="h-7 w-auto object-contain shrink-0"
                          />
                        </div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300 shrink-0">
                          KOORDINASI NASIONAL
                        </span>
                      </div>
                      <h3 className="mt-4 font-display text-base sm:text-lg font-bold leading-snug text-white">
                        {subject || 'Pemberitahuan Resmi SATU DPBI'}
                      </h3>
                      <p className="mt-1 text-[11px] text-slate-300">
                        Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia · 38 Provinsi
                      </p>
                    </div>

                    {/* Overlapping Floating White Card */}
                    <div className="px-4 sm:px-6 -mt-8 pb-5">
                      <div className="rounded-xl bg-white text-slate-800 border border-slate-200/90 shadow-sm p-5 space-y-3.5">
                        {bodyHtml.trim() ? (
                          <div className="space-y-2">
                            <p className="text-[11px] text-[#0284C7] font-semibold">
                              Pratinjau Konten HTML (Teks Terbersihkan Aman):
                            </p>
                            <p className="whitespace-pre-line text-slate-700 leading-relaxed">
                              {bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}
                            </p>
                          </div>
                        ) : (
                          <p className="whitespace-pre-line text-slate-700 leading-relaxed">
                            {bodyText || 'Belum ada isi pesan.'}
                          </p>
                        )}

                        {(nomorSurat || tenggat) && (
                          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-[11px]">
                            {nomorSurat && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-500">Nomor Surat</span>
                                <span className="font-mono font-semibold text-slate-900">{nomorSurat}</span>
                              </div>
                            )}
                            {tenggat && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-500">Batas Waktu</span>
                                <span className="font-semibold text-slate-900">{tenggat}</span>
                              </div>
                            )}
                          </div>
                        )}

                        {tautan && (
                          <div className="pt-1">
                            <span className="inline-block rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-bold text-white">
                              Buka Tautan Resmi DPBI
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Dark Footer Slate-900 */}
                    <div className="bg-[#0F172A] px-5 py-4 text-slate-300 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Didukung oleh
                        </span>
                        <div className="flex items-center gap-3">
                          <img
                            src="/assets/optimized/logotp_bf31c116.webp"
                            alt="Logo DPBI"
                            width={24}
                            height={24}
                            loading="lazy"
                            decoding="async"
                            className="h-6 w-auto object-contain"
                          />
                          <img
                            src="/assets/optimized/icon-utama_7bb14cc7.webp"
                            alt="Logo SATU DPBI"
                            width={64}
                            height={24}
                            loading="lazy"
                            decoding="async"
                            className="h-6 w-auto object-contain"
                          />
                        </div>
                      </div>
                      <p className="text-[10px] text-slate-400 leading-relaxed">
                        Email ini dikirim secara otomatis oleh sistem SATU DPBI — mohon jangan membalas langsung ke alamat ini. Jaga kerahasiaan akun, kata sandi, dan kode OTP Anda dari pihak mana pun.
                      </p>
                      <p className="text-[10px] text-slate-400">
                        © {new Date().getFullYear()} Duta Pelajar Berbudaya Indonesia. Seluruh hak cipta dilindungi.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400">
              <p className="font-semibold text-slate-700 dark:text-slate-300">
                Klik variabel untuk menyisipkan ke editor ({ALLOWED_EMAIL_VARIABLES.length} variabel resmi):
              </p>
              <div className="flex flex-wrap gap-1.5">
                {ALLOWED_EMAIL_VARIABLES.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => insertVariableIntoComposer(v)}
                    className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-800 dark:text-slate-200 hover:border-[#0284C7]"
                  >
                    {`{{${v}}}`}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="Variabel {{nomor_surat}} (Opsional)"
                value={nomorSurat}
                onChange={(e) => setNomorSurat(e.target.value)}
                placeholder="DPBI/SURAT/2026/001"
              />
              <Input
                label="Variabel {{tenggat}} (Opsional)"
                value={tenggat}
                onChange={(e) => setTenggat(e.target.value)}
                placeholder="5 Desember 2026"
              />
              <Input
                label="Variabel {{tautan}} (Opsional)"
                value={tautan}
                onChange={(e) => setTautan(e.target.value)}
                placeholder="https://satu.dutapelajarberbudaya.web.id/..."
              />
            </div>

            {!placeholderCheck.valid && (
              <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-300">
                Variabel tidak dikenali atau tanda kurung belum tertutup: {placeholderCheck.invalid.join(', ')}
              </div>
            )}

            <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/70 dark:bg-slate-900/50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5 text-[#0284C7]" /> Lampiran Email ({attachmentFiles.length})
                </span>
                {canCreate && (
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold cursor-pointer hover:border-[#0284C7]">
                    <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                    {uploadingAttachment ? 'Mengunggah...' : 'Tambah Lampiran'}
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.txt"
                      onChange={handleComposerAttachmentUpload}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
              {attachmentFiles.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  Belum ada berkas terlampir. Lampiran pada templat otomatis ikut terbawa saat memilih templat.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {attachmentFiles.map((f) => (
                    <span
                      key={f.fileId}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] text-slate-700 dark:text-slate-200"
                    >
                      <Paperclip className="w-3 h-3 text-[#0284C7]" />
                      <span className="truncate max-w-[180px]">{f.fileName}</span>
                      <span className="font-mono text-slate-400 tabular-nums">({Math.max(1, Math.round(f.sizeBytes / 1024))} KB)</span>
                      <button
                        type="button"
                        onClick={() => setAttachmentFiles((prev) => prev.filter((item) => item.fileId !== f.fileId))}
                        aria-label={`Hapus lampiran ${f.fileName}`}
                        className="text-rose-500 hover:text-rose-700 ml-0.5"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 items-end">
              <Input
                type="datetime-local"
                label="Jadwalkan Pengiriman (Opsional)"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
              />
              <div className="pb-1">
                <Switch
                  label="Proses bertahap lewat antrean (disarankan untuk >25 penerima)"
                  checked={useQueue}
                  onChange={setUseQueue}
                />
              </div>
            </div>

            {canCreate && (
              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <Button
                  variant="secondary"
                  loading={sending}
                  onClick={() => submitCampaign('test_self')}
                >
                  Uji Kirim ke Email Saya
                </Button>
                <Button
                  variant="secondary"
                  loading={sending}
                  onClick={() => submitCampaign('save_draft')}
                >
                  Simpan Draft
                </Button>
                <Button
                  variant="secondary"
                  loading={sending}
                  disabled={!scheduledAt}
                  onClick={() => submitCampaign('schedule')}
                >
                  Jadwalkan
                </Button>
                <Button
                  variant="primary"
                  loading={sending}
                  onClick={async () => {
                    await handlePreviewAudience();
                    setConfirmSendOpen(true);
                  }}
                >
                  <Send className="w-4 h-4" /> {mode === 'bulk' && !canPublishBulk ? 'Kirim (Perlu Izin Publish)' : 'Kirim Sekarang'}
                </Button>
              </div>
            )}
          </Card>

          {/* Right Column: Audience Builder & Deduplicated Preview */}
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0284C7]" /> Target Penerima
            </h2>

            {mode === 'bulk' && (
              <div className="space-y-3.5">
                <Switch
                  label="Kirim ke seluruh akun aktif tervalidasi"
                  checked={allActive}
                  onChange={setAllActive}
                />

                {!allActive && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Pilih Peran (Role)</p>
                    <div className="flex flex-wrap gap-1.5">
                      {ROLE_OPTIONS.map((r) => {
                        const active = selectedRoles.includes(r);
                        return (
                          <button
                            key={r}
                            type="button"
                            aria-pressed={active}
                            onClick={() => toggleRole(r)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                              active
                                ? 'bg-[#0284C7] text-white border-[#0284C7]'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {ROLE_LABELS[r]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <Select label="Filter Bidang" value={bidang} onChange={(e) => setBidang(e.target.value)}>
                  <option value="">Semua Bidang</option>
                  {OFFICIAL_BIDANGS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </Select>

                <Select
                  label="Filter Provinsi"
                  value={provinceCode}
                  disabled={user?.role === 'koordinator_wilayah'}
                  onChange={(e) => setProvinceCode(e.target.value)}
                >
                  <option value="">Semua Provinsi</option>
                  {INDONESIA_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))}
                </Select>

                <Select label="Filter Angkatan" value={batchId} onChange={(e) => setBatchId(e.target.value)}>
                  <option value="">Semua Angkatan</option>
                  <option value="batch-3">Angkatan 3 (Aktif)</option>
                  <option value="batch-2">Angkatan 2</option>
                  <option value="batch-1">Angkatan 1</option>
                </Select>
              </div>
            )}

            <Textarea
              label={mode === 'single' ? 'Alamat Email Penerima (pisah dengan koma / baris baru)' : 'Tambahan Email Manual (Opsional)'}
              rows={3}
              value={manualEmailsText}
              onChange={(e) => setManualEmailsText(e.target.value)}
              placeholder="duta@dpbi.id, koordinator@dpbi.id"
            />

            {canCreate && (
              <div className="space-y-2">
                <label className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0284C7] cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                  {csvParsing ? 'Membaca Berkas CSV...' : 'Unggah CSV Daftar Email Penerima'}
                  <input
                    type="file"
                    accept=".csv,.txt,text/csv,text/plain"
                    onChange={handleCsvRecipientsUpload}
                    className="hidden"
                  />
                </label>
                {csvSummary && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-2.5 text-[11px] space-y-1">
                    <p className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                      CSV ({csvSummary.delimiter === ';' ? 'titik koma' : 'koma'}): {csvSummary.totalValid} valid ·{' '}
                      {csvSummary.matchedInSystem} cocok di sistem · {csvSummary.ignoredCount} diabaikan
                    </p>
                    {csvSummary.errorCsv && (
                      <button
                        type="button"
                        onClick={downloadCsvErrors}
                        className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold hover:underline"
                      >
                        <Download className="w-3 h-3" /> Unduh Laporan Baris Gagal (CSV)
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <Button
              variant="secondary"
              className="w-full"
              loading={previewLoading}
              onClick={handlePreviewAudience}
            >
              <RefreshCw className="w-3.5 h-3.5" /> Hitung &amp; Pratinjau Penerima
            </Button>

            {preview && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 bg-slate-50/70 dark:bg-slate-950/40">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Penerima Terdeduplikasi:</span>
                  <span className="font-mono font-bold text-[#0284C7] tabular-nums">
                    {preview.selectedCount} alamat email
                  </span>
                </div>
                {preview.truncatedByLimit && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">
                    Dibatasi maksimal {preview.batchLimit} penerima per pengiriman dari total {preview.totalMatched} cocok.
                  </p>
                )}
                {preview.sample.length > 0 && (
                  <ul className="divide-y divide-slate-200/60 dark:divide-slate-800 max-h-44 overflow-y-auto text-[11px]">
                    {preview.sample.map((s) => (
                      <li key={s.email} className="py-1.5">
                        <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">{s.fullName}</p>
                        <p className="text-slate-500 dark:text-slate-400 truncate">
                          {s.email} · {s.provinsi}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {(activeTab === 'scheduled' || activeTab === 'sent' || activeTab === 'failed') && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={campaignSearch}
                onChange={(e) => setCampaignSearch(e.target.value)}
                placeholder="Cari kampanye berdasarkan judul, subjek, atau pengirim..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            {activeTab === 'scheduled' && (
              <Select
                aria-label="Filter status terjadwal"
                value={campaignStatusFilter}
                onChange={(e) => setCampaignStatusFilter(e.target.value)}
              >
                <option value="">Semua Status Antrean</option>
                <option value="terjadwal">Terjadwal</option>
                <option value="draft">Draft</option>
                <option value="dalam_antrean">Dalam Antrean</option>
                <option value="sedang_dikirim">Sedang Dikirim</option>
                <option value="menunggu_percobaan_ulang">Menunggu Retry</option>
              </Select>
            )}
            {activeTab === 'failed' && (
              <Select
                aria-label="Filter status gagal"
                value={campaignStatusFilter}
                onChange={(e) => setCampaignStatusFilter(e.target.value)}
              >
                <option value="">Semua Status Kendala</option>
                <option value="gagal">Gagal</option>
                <option value="sebagian_gagal">Sebagian Gagal</option>
                <option value="dibatalkan">Dibatalkan</option>
              </Select>
            )}
            <Select
              aria-label="Urutkan kampanye"
              value={campaignSort}
              onChange={(e) => setCampaignSort(e.target.value as typeof campaignSort)}
            >
              <option value="terbaru">Terbaru</option>
              <option value="terlama">Terlama</option>
              <option value="jadwal">Waktu Jadwal / Kirim</option>
              <option value="judul">Judul A–Z</option>
            </Select>
          </Card>

          <Card className="p-5">
            {visibleCampaigns.length === 0 ? (
              <EmptyState
                variant="email"
                title={
                  activeTab === 'scheduled'
                    ? 'Tidak ada email terjadwal atau draf'
                    : activeTab === 'sent'
                    ? 'Belum ada email terkirim'
                    : 'Tidak ada email gagal atau dibatalkan'
                }
                description={
                  activeTab === 'scheduled'
                    ? 'Kampanye berstatus terjadwal, draft, atau dalam antrean pengiriman tampil di sini (terpisah dari yang sudah terkirim).'
                    : activeTab === 'sent'
                    ? 'Kampanye dan notifikasi email yang telah selesai dikirim akan tercatat pada daftar ini.'
                    : 'Kampanye yang mengalami kegagalan pengiriman atau dibatalkan akan tampil di sini untuk ditindaklanjuti.'
                }
              />
            ) : (
              <div className="space-y-3">
                {visibleCampaigns.map((c) => {
                  const live = liveProgressById[c.id];
                  const sentCount = live ? live.sentCount : c.sentCount;
                  const failedCount = live ? live.failedCount : c.failedCount;
                  const queuedCount = live ? live.queuedCount + live.processingCount : (c.queuedCount ?? 0);
                  const totalRecipients = live ? live.totalRecipients : c.totalRecipients;
                  const effectiveStatus = live?.status || c.status;
                  const pct = live
                    ? live.progressPercent
                    : totalRecipients > 0
                    ? Math.min(100, Math.round((sentCount / totalRecipients) * 100))
                    : 0;
                  const isQueued = ['dalam_antrean', 'sedang_diproses', 'sedang_dikirim'].includes(effectiveStatus);
                  const isEditable = ['draft', 'terjadwal', 'gagal', 'menunggu_percobaan_ulang', 'dibatalkan'].includes(
                    effectiveStatus
                  );
                  return (
                    <div
                      key={c.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-slate-900 dark:text-white">{c.title}</p>
                          <StatusIndicator
                            status={c.paused ? 'menunggu' : effectiveStatus}
                            customLabel={c.paused ? 'Dijeda' : undefined}
                          />
                          <span className="text-xs font-mono text-slate-500">
                            {c.deliveryMode === 'smtp_live' ? 'Server SMTP Resmi' : 'Antrean Internal'}
                          </span>
                          {c.attachments && c.attachments.length > 0 && (
                            <span className="text-xs text-[#0284C7] inline-flex items-center gap-1 font-medium">
                              <Paperclip className="w-3 h-3" /> {c.attachments.length} lampiran
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 truncate">Subjek: {c.subject}</p>
                        <div className="max-w-lg space-y-1">
                          <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div className="h-full bg-[#0284C7] transition-all duration-300" style={{ width: `${pct}%` }} />
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                            Total: {totalRecipients} email · Berhasil: <strong>{sentCount}/{totalRecipients}</strong> · Gagal:{' '}
                            {failedCount} · Antrean: {queuedCount} · Progres: <strong>{pct}%</strong>
                            {live?.processingDurationMs ? ` (${(live.processingDurationMs / 1000).toFixed(1)}d)` : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            Oleh {c.createdByName} ·{' '}
                            {c.status === 'terjadwal' && c.scheduledAt
                              ? `Jadwal: ${formatTanggalIndonesia(c.scheduledAt, true)}`
                              : formatTanggalIndonesia(c.sentAt || c.scheduledAt || c.createdAt, true)}{' '}
                            ({c.timezone || 'Asia/Jakarta'})
                            {(c.attempts ?? 0) > 0 && ` · Percobaan: ${c.attempts}/${c.maxAttempts ?? 3}`}
                            {c.nextRetryAt && ` · Retry: ${formatTanggalIndonesia(c.nextRetryAt, true)}`}
                          </p>
                          {c.lastError && (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 truncate">
                              Kendala terakhir: {c.lastError}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <Button size="sm" variant="secondary" onClick={() => setDetailCampaign(c)}>
                          <Eye className="w-3.5 h-3.5" /> Pratinjau
                        </Button>
                        {isQueued && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              try {
                                const prog = await apiGet<any>(`/api/email/campaigns/${c.id}/progress`);
                                setLiveProgressById((prev) => ({ ...prev, [c.id]: prog }));
                              } catch {
                                // ignore transient
                              }
                            }}
                          >
                            <RefreshCw className="w-3.5 h-3.5" /> Segarkan
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setLogCampaignFilter(c.id);
                            setActiveTab('logs');
                          }}
                        >
                          Log
                        </Button>
                        {isEditable && canCreate && (
                          <Button size="sm" variant="secondary" onClick={() => openEditCampaignModal(c)}>
                            <Edit3 className="w-3.5 h-3.5" /> Edit
                          </Button>
                        )}
                        {['draft', 'terjadwal', 'menunggu_percobaan_ulang'].includes(c.status) && canCreate && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setRescheduleCampaign(c);
                              setRescheduleAt(toLocalDateTimeInput(c.scheduledAt));
                            }}
                          >
                            Jadwal Ulang
                          </Button>
                        )}
                        {(isQueued || effectiveStatus === 'terjadwal') && canCreate && !c.paused && (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={queueBusyId === c.id}
                            onClick={() => handlePauseCampaign(c.id)}
                          >
                            <Pause className="w-3.5 h-3.5" /> {effectiveStatus === 'terjadwal' ? 'Tunda' : 'Jeda'}
                          </Button>
                        )}
                        {(isQueued || effectiveStatus === 'terjadwal') && canCreate && c.paused && (
                          <Button
                            size="sm"
                            variant="primary"
                            loading={queueBusyId === c.id}
                            onClick={() => handleResumeCampaign(c.id)}
                          >
                            <Play className="w-3.5 h-3.5" /> {effectiveStatus === 'terjadwal' ? 'Aktifkan Jadwal' : 'Lanjutkan'}
                          </Button>
                        )}
                        {isQueued && canCreate && (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={queueBusyId === c.id}
                            onClick={() => handleProcessNextBatch(c.id)}
                          >
                            Proses Batch
                          </Button>
                        )}
                        {['draft', 'terjadwal', 'dalam_antrean', 'sedang_dikirim', 'menunggu_percobaan_ulang'].includes(
                          c.status
                        ) &&
                          canCreate && (
                            <Button size="sm" variant="danger" onClick={() => setCancelCampaignId(c.id)}>
                              <XCircle className="w-3.5 h-3.5" /> Batalkan
                            </Button>
                          )}
                        {c.failedCount > 0 && canCreate && (
                          <Button size="sm" variant="secondary" onClick={() => handleRetryCampaign(c.id)}>
                            <RefreshCw className="w-3.5 h-3.5" /> Ulangi Gagal
                          </Button>
                        )}
                        {effectiveStatus !== 'sedang_dikirim' && effectiveStatus !== 'terkirim' && canCreate && (
                          <Button size="sm" variant="danger" onClick={() => setDeleteCampaignTarget(c)}>
                            <Trash2 className="w-3.5 h-3.5" /> Hapus
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'logs' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Select
              label="Filter Kampanye"
              value={logCampaignFilter}
              onChange={(e) => setLogCampaignFilter(e.target.value)}
            >
              <option value="">Semua Kampanye</option>
              {data.campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </Select>
          </div>

          {filteredLogs.length === 0 ? (
            <EmptyState
              variant="email"
              title="Belum ada log pengiriman email"
              description="Setiap pengiriman atau simulasi outbox akan mencatat status penerima secara individual di sini."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 px-3">Penerima</th>
                    <th className="py-2.5 px-3">Subjek</th>
                    <th className="py-2.5 px-3">Mode</th>
                    <th className="py-2.5 px-3">Kanal</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Waktu / Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-slate-900 dark:text-white">{l.recipientName}</p>
                        <p className="text-[11px] text-slate-500 font-mono">{l.recipientEmail}</p>
                      </td>
                      <td className="py-2.5 px-3 max-w-xs truncate">{l.subjectRendered}</td>
                      <td className="py-2.5 px-3 text-xs font-mono">
                        {l.deliveryMode === 'smtp_live' ? 'SMTP Live' : 'Sandbox Outbox'}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono text-slate-600 dark:text-slate-300">
                        {l.deliveryChannel || l.deliveryMode}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusIndicator status={l.status} />
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 tabular-nums">
                        <p>{formatTanggalIndonesia(l.sentAt || l.createdAt, true)}</p>
                        {l.errorMessage && <p className="text-rose-600 text-[11px]">{l.errorMessage}</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {activeTab === 'templates' && (
        <div className="space-y-5">
          <Card className="p-4 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={tplSearch}
                onChange={(e) => setTplSearch(e.target.value)}
                placeholder="Cari dari 50+ templat email resmi berdasarkan nama, kode, atau subjek..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <Select
              aria-label="Filter kategori templat"
              value={tplCategoryFilter}
              onChange={(e) => setTplCategoryFilter(e.target.value)}
            >
              <option value="">Semua Kategori ({data.templates.length})</option>
              {templateCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>
          </Card>

          {filteredTemplates.length === 0 ? (
            <EmptyState
              variant="search"
              title="Templat tidak ditemukan"
              description="Sesuaikan kata kunci atau kategori untuk menampilkan templat email resmi."
            />
          ) : (
            Object.entries(
              filteredTemplates.reduce<Record<string, EmailTemplateRecord[]>>((acc, t) => {
                const cat = t.category || 'Umum';
                if (!acc[cat]) acc[cat] = [];
                acc[cat].push(t);
                return acc;
              }, {})
            ).map(([cat, tpls]) => (
              <div key={cat} className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {cat} ({tpls.length})
                  </h3>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {tpls.map((t) => (
                    <Card key={t.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-[11px] text-[#0284C7] font-semibold">
                              {t.category} · v{t.version || 1}
                            </p>
                            {t.notificationClassification && (
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                ·{' '}
                                {t.notificationClassification === 'security_mandatory'
                                  ? 'Keamanan Wajib'
                                  : t.notificationClassification === 'transactional'
                                  ? 'Transaksional'
                                  : 'Operasional'}
                              </span>
                            )}
                            <StatusIndicator status={t.isActive ? 'aktif' : 'nonaktif'} />
                          </div>
                          <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5 mt-0.5">
                            <FileText className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
                            <span className="truncate">{t.name}</span>
                          </h4>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => openTemplateHistory(t)}
                          >
                            <History className="w-3.5 h-3.5" /> Versi
                          </Button>
                          {can('email', 'edit') && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setAttModalTpl(t)}
                              >
                                <Paperclip className="w-3.5 h-3.5" /> {t.attachments?.length || 0}
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => openEditTemplateModal(t)}
                              >
                                <Edit3 className="w-3.5 h-3.5" /> Ubah
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => handleToggleTemplateStatus(t)}
                              >
                                {t.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                              </Button>
                            </>
                          )}
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={!t.isActive}
                            onClick={() => {
                              handleSelectTemplate(t.id);
                              setActiveTab('composer');
                            }}
                          >
                            Pakai
                          </Button>
                        </div>
                      </div>
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Subjek: {t.subject}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 whitespace-pre-line line-clamp-3">{t.bodyText}</p>
                      <div className="flex flex-wrap items-center gap-3 text-[11px]">
                        {t.bodyHtml && (
                          <span className="text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1 font-medium">
                            <Eye className="w-3 h-3" /> Format HTML
                          </span>
                        )}
                        {t.attachments && t.attachments.length > 0 && (
                          <span className="text-[#0284C7] inline-flex items-center gap-1 font-medium">
                            <Paperclip className="w-3 h-3" /> {t.attachments.length} lampiran default
                          </span>
                        )}
                      </div>
                    </Card>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'inactive' && canManageInactiveReminders && (
        <div className="space-y-5">
          {inactiveLoading && !inactiveData ? (
            <Skeleton rows={4} />
          ) : inactiveData ? (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <Card className="p-5 space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <Bell className="w-4 h-4 text-[#0284C7]" /> Kendali Sapuan 7 / 14 / 30 Hari
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">
                        Mengirim pengingat otomatis bertahap berdasarkan waktu login terakhir dan batas kuota harian.
                      </p>
                    </div>
                  </div>
                  <form onSubmit={handleSaveInactiveConfig} className="space-y-3 text-xs">
                    <Switch
                      checked={inactiveCfgEnabled}
                      onChange={setInactiveCfgEnabled}
                      disabled={!isSuperAdmin}
                      label="Aktifkan Sapuan Pengingat Berkala"
                    />
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      disabled={!isSuperAdmin}
                      label="Batas Pengiriman per Hari"
                      value={String(inactiveCfgLimit)}
                      onChange={(e) => setInactiveCfgLimit(Math.max(1, Number(e.target.value) || 50))}
                    />
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 space-y-1">
                      <div>Terkirim hari ini: <strong>{inactiveData.sentToday}</strong></div>
                      <div>Sisa kuota hari ini: <strong>{inactiveData.remainingToday}</strong></div>
                    </div>
                    {isSuperAdmin ? (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button type="submit" size="sm" loading={savingInactiveCfg}>
                          Simpan Konfigurasi
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={runningSweep}
                          onClick={handleRunInactiveSweep}
                        >
                          <RefreshCw className="w-3.5 h-3.5" /> Jalankan Sapuan Sekarang
                        </Button>
                      </div>
                    ) : (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400">
                        Mode baca saja. Hanya Super Admin yang dapat mengubah konfigurasi atau menjalankan sapuan.
                      </p>
                    )}
                  </form>
                </Card>

                <Card className="lg:col-span-2 p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Users className="w-4 h-4 text-[#0284C7]" /> Kandidat & Tahapan Tidak Aktif ({inactiveData.candidates.length})
                    </h3>
                  </div>
                  {inactiveData.candidates.length === 0 ? (
                    <EmptyState
                      variant="default"
                      title="Semua akun aktif dalam rentang 7 hari terakhir"
                      description="Tidak ada akun aktif yang memenuhi ambang batas 7, 14, atau 30 hari tidak aktif."
                    />
                  ) : (
                    <div className="overflow-x-auto max-h-80 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <tr>
                            <th className="py-2 pr-3">Pengguna</th>
                            <th className="py-2 pr-3">Tidak Aktif</th>
                            <th className="py-2 pr-3">Tahap Layak</th>
                            <th className="py-2 pr-3">Sudah Terkirim</th>
                            <th className="py-2 pr-3">Status</th>
                            {isSuperAdmin && <th className="py-2 text-right">Pengecualian</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                          {inactiveData.candidates.map((cand) => (
                            <tr key={cand.userId}>
                              <td className="py-2.5 pr-3">
                                <p className="font-semibold text-slate-900 dark:text-white">{cand.fullName}</p>
                                <p className="text-[11px] text-slate-500 font-mono">{cand.email}</p>
                              </td>
                              <td className="py-2.5 pr-3 font-mono tabular-nums">
                                {cand.inactiveDays !== null ? `${cand.inactiveDays} hari` : 'Belum login'}
                              </td>
                              <td className="py-2.5 pr-3 font-semibold text-[#0284C7]">
                                {cand.eligibleStage ? `H+${cand.eligibleStage}` : '—'}
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500">
                                {cand.sentStages.length > 0 ? cand.sentStages.map((s) => `H+${s}`).join(', ') : 'Belum ada'}
                              </td>
                              <td className="py-2.5 pr-3">
                                {cand.isExcluded ? (
                                  <span className="text-[11px] font-semibold text-amber-600">Dikecualikan</span>
                                ) : cand.optedOutByUser ? (
                                  <span className="text-[11px] font-semibold text-slate-500">Opt-out Pengguna</span>
                                ) : (
                                  <span className="text-[11px] font-semibold text-emerald-600">Siap Disapa</span>
                                )}
                              </td>
                              {isSuperAdmin && (
                                <td className="py-2.5 text-right">
                                  {cand.isExcluded ? (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => handleRemoveInactiveExclusion(cand.userId)}
                                    >
                                      Aktifkan Lagi
                                    </Button>
                                  ) : (
                                    <div className="inline-flex items-center gap-1.5">
                                      <input
                                        value={exclusionReasonByUser[cand.userId] || ''}
                                        onChange={(e) =>
                                          setExclusionReasonByUser((prev) => ({
                                            ...prev,
                                            [cand.userId]: e.target.value,
                                          }))
                                        }
                                        placeholder="Alasan..."
                                        className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px]"
                                      />
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => handleExcludeInactiveUser(cand.userId)}
                                      >
                                        Kecualikan
                                      </Button>
                                    </div>
                                  )}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Card className="p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Lock className="w-4 h-4 text-amber-500" /> Daftar Pengecualian Aktif ({inactiveData.exclusions.length})
                  </h3>
                  {inactiveData.exclusions.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3">Belum ada akun yang dikecualikan secara manual.</p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
                      {inactiveData.exclusions.map((ex) => (
                        <div key={ex.userId} className="py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">{ex.fullName}</p>
                            <p className="text-[11px] text-slate-500">
                              {ex.email} · {ex.reason} (oleh {ex.excludedByName})
                            </p>
                          </div>
                          {isSuperAdmin && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handleRemoveInactiveExclusion(ex.userId)}
                            >
                              Cabut
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card className="p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-500" /> Riwayat Pengiriman Pengingat ({inactiveData.logs.length})
                  </h3>
                  {inactiveData.logs.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3">Belum ada riwayat pengiriman pengingat tidak aktif.</p>
                  ) : (
                    <div className="overflow-x-auto max-h-64 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <tr>
                            <th className="py-2 pr-2">Penerima</th>
                            <th className="py-2 pr-2">Tahap</th>
                            <th className="py-2 pr-2">Status</th>
                            <th className="py-2">Waktu</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                          {inactiveData.logs.map((l) => (
                            <tr key={l.id}>
                              <td className="py-2 pr-2">
                                <p className="font-semibold text-slate-900 dark:text-white">{l.fullName}</p>
                                <p className="text-[10px] font-mono text-slate-500">{l.email}</p>
                              </td>
                              <td className="py-2 pr-2 font-mono font-semibold text-[#0284C7]">H+{l.stageDays}</td>
                              <td className="py-2 pr-2">
                                <StatusIndicator status={l.status} />
                              </td>
                              <td className="py-2 font-mono text-[10px] text-slate-500 tabular-nums">
                                {formatTanggalIndonesia(l.sentAt, true)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* New / Edit Template Modal */}
      <Modal
        open={templateModalOpen}
        onClose={() => {
          setTemplateModalOpen(false);
          setEditingTemplateId(null);
        }}
        title={editingTemplateId ? 'Ubah Templat Email Resmi' : 'Buat Templat Email Resmi'}
        subtitle={`Variabel valid: ${ALLOWED_EMAIL_VARIABLES.map((v) => `{{${v}}}`).join(', ')}`}
      >
        <form onSubmit={handleSaveTemplate} className="space-y-3.5">
          <Input
            label="Nama Templat *"
            required
            value={tplName}
            onChange={(e) => setTplName(e.target.value)}
            placeholder="Mis. Surat Undangan Rapat Koordinasi Nasional"
          />
          <Input
            label="Kategori *"
            required
            value={tplCategory}
            onChange={(e) => setTplCategory(e.target.value)}
          />
          <Input
            label="Subjek Email *"
            required
            value={tplSubject}
            onChange={(e) => setTplSubject(e.target.value)}
            placeholder="[SATU DPBI] Undangan Koordinasi {{provinsi}}"
          />
          <Textarea
            label="Isi Teks Templat *"
            required
            rows={4}
            value={tplBody}
            onChange={(e) => setTplBody(e.target.value)}
            placeholder="Yth. {{nama}} ({{jabatan}}), ..."
          />
          <Textarea
            label="Isi HTML Templat (Opsional)"
            rows={4}
            value={tplBodyHtml}
            onChange={(e) => setTplBodyHtml(e.target.value)}
            placeholder="<p>Yth. <strong>{{nama}}</strong> ({{jabatan}}), ...</p>"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setTemplateModalOpen(false);
                setEditingTemplateId(null);
              }}
            >
              Batal
            </Button>
            <Button type="submit" loading={savingTpl}>
              {editingTemplateId ? 'Simpan Versi Baru' : 'Simpan Templat'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Template Attachments Modal */}
      <Modal
        open={Boolean(attModalTpl)}
        onClose={() => setAttModalTpl(null)}
        title={`Lampiran Templat — ${attModalTpl?.name || ''}`}
        subtitle="Lampiran ini akan otomatis disertakan saat Anda memakai templat di komposer."
      >
        {attModalTpl && (
          <div className="space-y-4 text-xs">
            <label className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 font-semibold cursor-pointer hover:border-[#0284C7]">
              <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
              {uploadingTplAtt ? 'Mengunggah Berkas...' : 'Unggah & Pasang Lampiran Baru'}
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.txt"
                onChange={handleAttachFileToTemplate}
                className="hidden"
              />
            </label>
            {!attModalTpl.attachments || attModalTpl.attachments.length === 0 ? (
              <p className="text-slate-500 py-3 text-center">Belum ada lampiran pada templat ini.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {attModalTpl.attachments.map((att) => (
                  <div key={att.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 dark:text-white truncate">{att.fileName}</p>
                      <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {Math.max(1, Math.round(att.sizeBytes / 1024))} KB · {att.mimeType}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => handleRemoveTemplateAttachment(attModalTpl.id, att.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Hapus
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Template Version History Modal */}
      <Modal
        open={Boolean(historyModalTpl)}
        onClose={() => setHistoryModalTpl(null)}
        title={`Riwayat Versi Templat — ${historyModalTpl?.name || ''}`}
        subtitle={`Versi aktif saat ini: v${historyModalTpl?.version || 1}`}
        maxWidth="max-w-2xl"
      >
        {historyModalTpl && (
          <div className="space-y-3 text-xs">
            {tplHistoryLoading ? (
              <p className="text-slate-500 py-4">Memuat riwayat versi templat...</p>
            ) : tplHistory.length === 0 ? (
              <p className="text-slate-500 py-4">
                Templat ini masih berada pada versi awal (v{historyModalTpl.version || 1}) dan belum memiliki arsip revisi sebelumnya.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                {tplHistory.map((h) => (
                  <div
                    key={h.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 bg-slate-50/70 dark:bg-slate-900/50"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-[#0284C7]">Versi {h.version}</span>
                      <span className="text-slate-500 tabular-nums">
                        Diubah oleh {h.updated_by} · {formatTanggalIndonesia(h.created_at, true)}
                      </span>
                    </div>
                    <p className="font-semibold text-slate-900 dark:text-white">Subjek: {h.subject}</p>
                    <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line">{h.body_text}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmSendOpen}
        title="Konfirmasi Pengiriman Email"
        message={
          preview
            ? `Pesan "${subject}" akan diproses untuk ${preview.selectedCount} penerima unik melalui mode ${
                data.runtime.deliveryMode === 'smtp_live' ? 'Server SMTP Resmi' : 'Antrean Internal Sistem'
              }. Lanjutkan?`
            : `Kirim pesan "${subject}" sekarang?`
        }
        confirmLabel="Ya, Proses Sekarang"
        loading={sending}
        onCancel={() => setConfirmSendOpen(false)}
        onConfirm={() => submitCampaign('send_now')}
      />

      <ConfirmDialog
        open={Boolean(cancelCampaignId)}
        title="Batalkan Kampanye Email?"
        message="Kampanye yang dibatalkan tidak akan diproses oleh antrean pengiriman."
        danger
        confirmLabel="Ya, Batalkan"
        onCancel={() => setCancelCampaignId(null)}
        onConfirm={handleCancelCampaign}
      />

      <Modal
        open={Boolean(rescheduleCampaign)}
        onClose={() => {
          setRescheduleCampaign(null);
          setRescheduleAt('');
        }}
        title={`Jadwalkan Ulang — ${rescheduleCampaign?.title || ''}`}
        subtitle="Penjadwal persisten berjalan pada zona waktu Asia/Jakarta (WIB)."
      >
        <form onSubmit={handleSaveReschedule} className="space-y-4 text-xs">
          <Input
            type="datetime-local"
            required
            label="Waktu Pengiriman Baru (WIB)"
            value={rescheduleAt}
            onChange={(e) => setRescheduleAt(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setRescheduleCampaign(null);
                setRescheduleAt('');
              }}
            >
              Batal
            </Button>
            <Button type="submit" loading={rescheduling} disabled={!rescheduleAt}>
              Simpan Jadwal Baru
            </Button>
          </div>
        </form>
      </Modal>

      {/* Campaign Detail & Preview Modal */}
      <Modal
        open={Boolean(detailCampaign)}
        onClose={() => setDetailCampaign(null)}
        title={`Detail Kampanye — ${detailCampaign?.title || ''}`}
        subtitle={detailCampaign ? `Subjek: ${detailCampaign.subject}` : ''}
        maxWidth="max-w-2xl"
      >
        {detailCampaign && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <StatusIndicator status={detailCampaign.paused ? 'menunggu' : detailCampaign.status} />
              <span className="font-mono text-slate-500">
                Penerima: {detailCampaign.totalRecipients} · Terkirim: {detailCampaign.sentCount} · Gagal: {detailCampaign.failedCount}
              </span>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">Isi Pesan Teks:</p>
              <p className="whitespace-pre-line text-slate-700 dark:text-slate-300 leading-relaxed">
                {detailCampaign.bodyText}
              </p>
            </div>
            {detailCampaign.bodyHtml && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
                <p className="font-semibold text-slate-900 dark:text-white">Konten HTML Tersimpan (Teks Aman):</p>
                <p className="whitespace-pre-line text-slate-600 dark:text-slate-300 leading-relaxed">
                  {detailCampaign.bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}
                </p>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-500 tabular-nums">
              <div>Dibuat oleh: {detailCampaign.createdByName}</div>
              <div>Dibuat pada: {formatTanggalIndonesia(detailCampaign.createdAt, true)}</div>
              <div>Jadwal: {detailCampaign.scheduledAt ? formatTanggalIndonesia(detailCampaign.scheduledAt, true) : '—'}</div>
              <div>Terkirim: {detailCampaign.sentAt ? formatTanggalIndonesia(detailCampaign.sentAt, true) : '—'}</div>
            </div>
            {detailCampaign.lastError && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/30 p-3 text-rose-700 dark:text-rose-300">
                Catatan Error Terakhir: {detailCampaign.lastError}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Edit Campaign Modal */}
      <Modal
        open={Boolean(editCampaign)}
        onClose={() => setEditCampaign(null)}
        title={`Edit Email Terjadwal — ${editCampaign?.title || ''}`}
        subtitle="Ubah templat, target penerima, subjek, isi email, lampiran, serta jadwal atau tunda pengiriman."
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSaveEditCampaign} className="space-y-4 text-xs max-h-[75vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Judul Kampanye *"
              required
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
            />
            <Select
              label="Gunakan / Ganti Templat Resmi"
              value={editTemplateId}
              onChange={(e) => {
                const nextId = e.target.value;
                setEditTemplateId(nextId);
                const tpl = data?.templates.find((t) => t.id === nextId);
                if (tpl) {
                  setEditSubject(tpl.subject);
                  setEditBodyText(tpl.bodyText);
                  setEditBodyHtml(tpl.bodyHtml || '');
                }
              }}
            >
              <option value="">-- Tanpa Templat / Manual --</option>
              {data?.templates.map((t) => (
                <option key={t.id} value={t.id} disabled={!t.isActive}>
                  {t.name} ({t.category}){!t.isActive ? ' [Nonaktif]' : ''}
                </option>
              ))}
            </Select>
          </div>

          <Input
            label="Subjek Email *"
            required
            value={editSubject}
            onChange={(e) => setEditSubject(e.target.value)}
          />
          <Textarea
            label="Isi Teks Email *"
            required
            rows={4}
            value={editBodyText}
            onChange={(e) => setEditBodyText(e.target.value)}
          />
          <Textarea
            label="Isi HTML Email (Opsional)"
            rows={3}
            value={editBodyHtml}
            onChange={(e) => setEditBodyHtml(e.target.value)}
          />

          {/* Audience / Recipient Segment Editing */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3 bg-slate-50/60 dark:bg-slate-900/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#0284C7]" /> Target Penerima
                {editPreviewCount !== null && (
                  <span className="font-mono text-[#0284C7] tabular-nums">({editPreviewCount} penerima)</span>
                )}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditAudienceMode('single')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                    editAudienceMode === 'single'
                      ? 'bg-[#0284C7] text-white border-[#0284C7]'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Manual / Tunggal
                </button>
                <button
                  type="button"
                  onClick={() => setEditAudienceMode('bulk')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                    editAudienceMode === 'bulk'
                      ? 'bg-[#0284C7] text-white border-[#0284C7]'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Segmen Massal
                </button>
                <Button size="sm" variant="outline" loading={editPreviewLoading} onClick={handleEditAudiencePreview}>
                  Hitung Penerima
                </Button>
              </div>
            </div>

            {editAudienceMode === 'bulk' && (
              <div className="space-y-2.5">
                <Switch
                  label="Kirim ke seluruh akun aktif tervalidasi"
                  checked={editAllActive}
                  onChange={setEditAllActive}
                />
                {!editAllActive && (
                  <div className="flex flex-wrap gap-1.5">
                    {ROLE_OPTIONS.map((r) => {
                      const active = editRoles.includes(r);
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() =>
                            setEditRoles((prev) => (prev.includes(r) ? prev.filter((item) => item !== r) : [...prev, r]))
                          }
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold border ${
                            active
                              ? 'bg-[#0284C7] text-white border-[#0284C7]'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {ROLE_LABELS[r]}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <Select label="Filter Bidang" value={editBidang} onChange={(e) => setEditBidang(e.target.value)}>
                    <option value="">Semua Bidang</option>
                    {OFFICIAL_BIDANGS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </Select>
                  <Select
                    label="Filter Provinsi"
                    value={editProvinceCode}
                    disabled={user?.role === 'koordinator_wilayah'}
                    onChange={(e) => setEditProvinceCode(e.target.value)}
                  >
                    <option value="">Semua Provinsi</option>
                    {INDONESIA_PROVINCES.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                  <Select label="Filter Angkatan" value={editBatchId} onChange={(e) => setEditBatchId(e.target.value)}>
                    <option value="">Semua Angkatan</option>
                    <option value="batch-3">Angkatan 3 (Aktif)</option>
                    <option value="batch-2">Angkatan 2</option>
                    <option value="batch-1">Angkatan 1</option>
                  </Select>
                </div>
              </div>
            )}

            <Textarea
              label="Daftar Email Manual (pisah dengan koma atau baris baru)"
              rows={2}
              value={editManualEmailsText}
              onChange={(e) => setEditManualEmailsText(e.target.value)}
              placeholder="duta.jabar@dpbi.or.id, korwil@dpbi.or.id"
            />
          </div>

          {/* Attachments Editing */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 bg-slate-50/60 dark:bg-slate-900/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5 text-[#0284C7]" /> Lampiran ({editAttachments.length})
              </span>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-semibold cursor-pointer hover:border-[#0284C7]">
                <Upload className="w-3 h-3 text-[#0284C7]" />
                {uploadingEditAttachment ? 'Mengunggah...' : 'Tambah Lampiran'}
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.txt"
                  onChange={handleEditAttachmentUpload}
                  className="hidden"
                />
              </label>
            </div>
            {editAttachments.length === 0 ? (
              <p className="text-[11px] text-slate-500">Tidak ada berkas terlampir pada kampanye ini.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {editAttachments.map((f) => (
                  <span
                    key={f.fileId}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                  >
                    <Paperclip className="w-3 h-3 text-[#0284C7]" />
                    <span className="truncate max-w-[180px]">{f.fileName}</span>
                    <button
                      type="button"
                      onClick={() => setEditAttachments((prev) => prev.filter((item) => item.fileId !== f.fileId))}
                      aria-label={`Hapus lampiran ${f.fileName}`}
                      className="text-rose-500 hover:text-rose-700 ml-0.5"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <Input
              type="datetime-local"
              label="Waktu Penjadwalan (WIB — kosongkan untuk Draft)"
              value={editScheduledAt}
              onChange={(e) => setEditScheduledAt(e.target.value)}
            />
            <div className="pb-1">
              <Switch
                label="Tunda / Jeda jadwal pengiriman sementara"
                checked={editPaused}
                onChange={setEditPaused}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <Button type="button" variant="secondary" onClick={() => setEditCampaign(null)}>
              Batal
            </Button>
            <Button type="submit" loading={savingEdit}>
              Simpan Perubahan
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteCampaignTarget)}
        title="Hapus Kampanye Email Permanen?"
        message={
          deleteCampaignTarget
            ? `Kampanye "${deleteCampaignTarget.title}" beserta antrean dan log pengirimannya akan dihapus.`
            : ''
        }
        danger
        loading={deletingCampaign}
        confirmLabel="Ya, Hapus"
        onCancel={() => setDeleteCampaignTarget(null)}
        onConfirm={handleDeleteCampaign}
      />
    </PageContainer>
  );
}
