import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  Camera,
  CheckCircle2,
  Clock,
  FileEdit,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MonitorSmartphone,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiUploadProfileAvatar, apiUrl } from '../lib/api';
import { formatTanggalIndonesia } from '../lib/rbac';
import type { NotificationPreferenceSettings, ProfileDataPayload } from '../lib/types';
import {
  EmptyState,
  GlassCard,
  PageContainer,
  PageHeader,
  Skeleton,
  StatusIndicator,
} from '../components/ui';

export function ProfilePage() {
  const { user, notify, navigate, refreshUser, updatePreferences } = useAuth();
  const [data, setData] = useState<ProfileDataPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Self-editable form state
  const [fullName, setFullName] = useState('');
  const [nickname, setNickname] = useState('');
  const [phone, setPhone] = useState('');
  const [altContact, setAltContact] = useState('');
  const [skills, setSkills] = useState('');
  const [culturalInterests, setCulturalInterests] = useState('');
  const [activityInterests, setActivityInterests] = useState('');
  const [orgExperience, setOrgExperience] = useState('');
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferenceSettings>({
    emailDokumen: true,
    emailProposal: true,
    emailTugas: true,
    emailKegiatan: true,
    emailPengingatAktif: true,
    pengingatSesi: true,
  });

  // Avatar cropper modal
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [cropSrcUrl, setCropSrcUrl] = useState<string | null>(null);
  const [cropImageEl, setCropImageEl] = useState<HTMLImageElement | null>(null);
  const [cropZoom, setCropZoom] = useState(1);
  const [cropOffsetX, setCropOffsetX] = useState(0);
  const [cropOffsetY, setCropOffsetY] = useState(0);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Email change 2-step OTP
  const [newEmail, setNewEmail] = useState('');
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [sandboxOtpPreview, setSandboxOtpPreview] = useState<string | null>(null);
  const [requestingEmail, setRequestingEmail] = useState(false);
  const [verifyingEmail, setVerifyingEmail] = useState(false);

  // Identity correction inline workspace
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionField, setCorrectionField] = useState<'full_name' | 'email' | 'province_code' | 'position_title' | 'school_name'>('full_name');
  const [correctionValue, setCorrectionValue] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [submittingCorrection, setSubmittingCorrection] = useState(false);

  // Portfolio & Alumni Retention / Consent state
  const [portfolios, setPortfolios] = useState<Record<string, unknown>[]>([]);
  const [portfolioFormOpen, setPortfolioFormOpen] = useState(false);
  const [portfolioTitle, setPortfolioTitle] = useState('');
  const [portfolioCategory, setPortfolioCategory] = useState('Prestasi Budaya');
  const [portfolioDesc, setPortfolioDesc] = useState('');
  const [portfolioEvidenceUrl, setPortfolioEvidenceUrl] = useState('');
  const [portfolioAchievedAt, setPortfolioAchievedAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [portfolioConsent, setPortfolioConsent] = useState(false);
  const [submittingPortfolio, setSubmittingPortfolio] = useState(false);
  const [retentionInfo, setRetentionInfo] = useState<{
    role: string;
    retentionWindowDays: number;
    alumniAccessExpiresAt: string | null;
    windowInfo: { daysRemaining: number; isGraceExpired: boolean; reminderStage: string } | null;
    publicConsentGranted: boolean;
    memberNumber: string | null;
  } | null>(null);
  const [savingConsent, setSavingConsent] = useState(false);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const [res, portRes, retRes] = await Promise.all([
        apiGet<ProfileDataPayload>('/api/profile'),
        apiGet<{ portfolios: Record<string, unknown>[] }>('/api/v47/portfolios').catch(() => ({ portfolios: [] })),
        apiGet<{
          role: string;
          retentionWindowDays: number;
          alumniAccessExpiresAt: string | null;
          windowInfo: { daysRemaining: number; isGraceExpired: boolean; reminderStage: string } | null;
          publicConsentGranted: boolean;
          memberNumber: string | null;
        }>('/api/v47/alumni/retention').catch(() => null),
      ]);
      setData(res);
      setPortfolios(portRes.portfolios || []);
      if (retRes) setRetentionInfo(retRes);
      setFullName(res.user.fullName || '');
      setNickname(res.personnel?.nickname || '');
      setPhone(res.personnel?.phone || '');
      setAltContact(res.personnel?.altContact || '');
      setSkills(res.personnel?.skills || '');
      setCulturalInterests(res.personnel?.culturalInterests || '');
      setActivityInterests(res.personnel?.activityInterests || '');
      setOrgExperience(res.personnel?.orgExperience || '');
      setNotifPrefs(res.notificationPrefs);
      setPendingEmail(res.user.pendingEmail);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat profil pribadi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  // Draw square cropped preview on canvas
  useEffect(() => {
    if (!cropModalOpen || !cropImageEl || !cropCanvasRef.current) return;
    const canvas = cropCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const size = canvas.width;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, size, size);

    const minSide = Math.min(cropImageEl.width, cropImageEl.height);
    const baseScale = size / minSide;
    const scale = baseScale * cropZoom;
    const drawW = cropImageEl.width * scale;
    const drawH = cropImageEl.height * scale;
    const maxShiftX = Math.max(0, (drawW - size) / 2);
    const maxShiftY = Math.max(0, (drawH - size) / 2);
    const dx = (size - drawW) / 2 + (cropOffsetX / 100) * maxShiftX;
    const dy = (size - drawH) / 2 + (cropOffsetY / 100) * maxShiftY;
    ctx.drawImage(cropImageEl, dx, dy, drawW, drawH);
  }, [cropModalOpen, cropImageEl, cropZoom, cropOffsetX, cropOffsetY]);

  const handleSelectAvatarFile = (file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      notify('Pilih gambar berformat PNG, JPG, atau WebP.', 'warning');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      notify('Ukuran gambar sumber terlalu besar (maks. 8 MB sebelum pemangkasan).', 'warning');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      if (!url) return;
      const img = new Image();
      img.onload = () => {
        setCropSrcUrl(url);
        setCropImageEl(img);
        setCropZoom(1);
        setCropOffsetX(0);
        setCropOffsetY(0);
        setCropModalOpen(true);
      };
      img.src = url;
    };
    reader.readAsDataURL(file);
  };

  const handleUploadCroppedAvatar = async () => {
    if (!cropCanvasRef.current) return;
    setUploadingAvatar(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        cropCanvasRef.current?.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
      );
      if (!blob) {
        notify('Gagal memproses gambar hasil pemangkasan.', 'error');
        return;
      }
      const croppedFile = new File([blob], 'foto-profil-dpbi.jpg', { type: 'image/jpeg' });
      await apiUploadProfileAvatar(croppedFile);
      notify('Foto profil berhasil diperbarui.', 'success');
      setCropModalOpen(false);
      setCropSrcUrl(null);
      setCropImageEl(null);
      await Promise.all([loadProfile(), refreshUser()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah foto profil.', 'error');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    try {
      await apiDelete('/api/profile/avatar');
      notify('Foto profil dihapus.', 'info');
      await Promise.all([loadProfile(), refreshUser()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus foto profil.', 'error');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const canEditFullName = data?.selfEditableFields.includes('fullName');
      await apiPatch('/api/profile', {
        ...(canEditFullName ? { fullName } : {}),
        nickname,
        phone,
        altContact,
        skills,
        culturalInterests,
        activityInterests,
        orgExperience,
        notificationPrefs: notifPrefs,
      });
      await updatePreferences({ notificationPrefs: notifPrefs });
      await Promise.all([loadProfile(), refreshUser()]);
      notify('Perubahan profil & preferensi notifikasi tersimpan.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan perubahan profil.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRequestEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setRequestingEmail(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        pendingEmail: string;
        sandboxOtpPreview?: string;
      }>('/api/profile/request-email-change', { newEmail: newEmail.trim() });
      setPendingEmail(res.pendingEmail);
      setSandboxOtpPreview(res.sandboxOtpPreview || null);
      setNewEmail('');
      notify(`Kode OTP verifikasi dikirim ke ${res.pendingEmail}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim OTP perubahan email.', 'error');
    } finally {
      setRequestingEmail(false);
    }
  };

  const handleVerifyEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyingEmail(true);
    try {
      const res = await apiPost<{ ok: boolean; email: string }>('/api/profile/verify-email-change', {
        code: emailOtpCode.trim(),
      });
      setPendingEmail(null);
      setSandboxOtpPreview(null);
      setEmailOtpCode('');
      notify(`Email akun resmi diperbarui ke ${res.email}.`, 'success');
      await Promise.all([loadProfile(), refreshUser()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Kode OTP verifikasi email tidak valid.', 'error');
    } finally {
      setVerifyingEmail(false);
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data?.user.personnelId) {
      notify('Akun ini tidak tertaut pada data personel inti. Hubungi Sekretariat Nasional.', 'warning');
      return;
    }
    if (!correctionValue.trim() || correctionReason.trim().length < 6) {
      notify('Nilai usulan baru dan alasan minimal 6 karakter wajib diisi.', 'warning');
      return;
    }
    setSubmittingCorrection(true);
    try {
      await apiPost('/api/data-correction-requests', {
        personnelId: data.user.personnelId,
        fieldName: correctionField,
        requestedValue: correctionValue.trim(),
        reason: correctionReason.trim(),
      });
      notify('Pengajuan koreksi data identitas dikirim ke Sekretariat Nasional / Super Admin.', 'success');
      setCorrectionValue('');
      setCorrectionReason('');
      setCorrectionOpen(false);
      await loadProfile();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim pengajuan koreksi data.', 'error');
    } finally {
      setSubmittingCorrection(false);
    }
  };

  const handleSubmitPortfolio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!portfolioTitle.trim() || portfolioDesc.trim().length < 15) {
      notify('Judul karya/prestasi dan deskripsi minimal 15 karakter wajib diisi.', 'warning');
      return;
    }
    setSubmittingPortfolio(true);
    try {
      await apiPost('/api/v47/portfolios', {
        title: portfolioTitle.trim(),
        category: portfolioCategory,
        description: portfolioDesc.trim(),
        evidenceUrl: portfolioEvidenceUrl.trim(),
        achievedAt: portfolioAchievedAt,
        consentPublic: portfolioConsent,
      });
      notify('Portofolio berhasil dikirim untuk moderasi.', 'success');
      setPortfolioTitle('');
      setPortfolioDesc('');
      setPortfolioEvidenceUrl('');
      setPortfolioConsent(false);
      setPortfolioFormOpen(false);
      await loadProfile();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan portofolio.', 'error');
    } finally {
      setSubmittingPortfolio(false);
    }
  };

  const handleTogglePublicConsent = async (granted: boolean) => {
    setSavingConsent(true);
    try {
      const res = await apiPut<{ ok: boolean; publicConsentGranted: boolean }>('/api/v47/alumni/consent', {
        publicConsentGranted: granted,
      });
      setRetentionInfo((prev) => (prev ? { ...prev, publicConsentGranted: res.publicConsentGranted } : prev));
      notify(
        res.publicConsentGranted
          ? 'Persetujuan penayangan portofolio publik diaktifkan.'
          : 'Penayangan portofolio publik dinonaktifkan.',
        'success'
      );
      await loadProfile();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui persetujuan publik.', 'error');
    } finally {
      setSavingConsent(false);
    }
  };

  const initials = (data?.user.fullName || user?.fullName || 'DP')
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || '')
    .join('');

  const canEditFullName = Boolean(data?.selfEditableFields.includes('fullName'));

  return (
    <PageContainer>
      <PageHeader
        title="Profil Pribadi & Identitas Anggota"
        description="Kelola foto profil, informasi kontak yang dapat diperbarui mandiri, preferensi notifikasi, dan verifikasi perubahan email akun."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/pengaturan/keamanan')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>Kata Sandi</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/pengaturan/sesi')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:border-[#0284C7]"
            >
              <MonitorSmartphone className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>Perangkat & Sesi</span>
            </button>
          </div>
        }
      />

      {loading || !data ? (
        <GlassCard className="p-6">
          <Skeleton rows={6} />
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Avatar + Locked Org Identity */}
          <div className="lg:col-span-4 space-y-4">
            <GlassCard className="p-5 space-y-4">
              <div className="flex flex-col items-center text-center space-y-3">
                <div className="relative">
                  {data.user.avatarUrl ? (
                    <img
                      src={apiUrl(data.user.avatarUrl)}
                      alt={`Foto profil ${data.user.fullName}`}
                      className="w-28 h-28 rounded-2xl object-cover border-2 border-[#0284C7]/30 shadow-md"
                    />
                  ) : (
                    <div className="w-28 h-28 rounded-2xl bg-[#0284C7]/12 text-[#0284C7] font-display font-bold text-2xl flex items-center justify-center border-2 border-[#0284C7]/25">
                      {initials}
                    </div>
                  )}
                </div>

                <div>
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    {data.user.fullName}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {data.user.roleLabel}
                    {data.user.provinceName ? ` · ${data.user.provinceName}` : ''}
                  </p>
                  {(data.user.role === 'duta' || data.user.role === 'alumni') &&
                    data.personnel?.memberNumber &&
                    !data.personnel.memberNumber.startsWith('STAF-') && (
                    <p className="mt-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      {data.personnel.memberNumber}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold cursor-pointer">
                    <Camera className="w-3.5 h-3.5" />
                    <span>{data.user.avatarUrl ? 'Ganti Foto' : 'Unggah Foto'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleSelectAvatarFile(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {data.user.avatarUrl && (
                    <button
                      type="button"
                      onClick={handleRemoveAvatar}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Foto otomatis dipangkas persegi 512×512 px agar seragam pada kartu dan dokumen internal.
                </p>
              </div>
            </GlassCard>

            {cropModalOpen && (
              <GlassCard className="p-5 space-y-4 border-sky-200 dark:border-sky-800/80 text-xs">
                <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 dark:border-slate-800 pb-2.5">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Pangkas Foto Profil (512×512)</h3>
                    <p className="text-[11px] text-slate-500">Sesuaikan posisi dan perbesaran sebelum menyimpan.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCropModalOpen(false)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    Tutup
                  </button>
                </div>
                <div className="flex justify-center">
                  <canvas
                    ref={cropCanvasRef}
                    width={512}
                    height={512}
                    className="w-56 h-56 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-inner bg-slate-900"
                  />
                </div>
                {cropSrcUrl && (
                  <div className="space-y-2.5">
                    <div>
                      <label htmlFor="crop-zoom" className="block font-semibold mb-1">Perbesaran ({cropZoom.toFixed(2)}×)</label>
                      <input
                        id="crop-zoom"
                        type="range"
                        min={1}
                        max={2.6}
                        step={0.05}
                        value={cropZoom}
                        onChange={(e) => setCropZoom(Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="crop-x" className="block font-semibold mb-1">Geser Horizontal</label>
                        <input
                          id="crop-x"
                          type="range"
                          min={-100}
                          max={100}
                          value={cropOffsetX}
                          onChange={(e) => setCropOffsetX(Number(e.target.value))}
                          className="w-full"
                        />
                      </div>
                      <div>
                        <label htmlFor="crop-y" className="block font-semibold mb-1">Geser Vertikal</label>
                        <input
                          id="crop-y"
                          type="range"
                          min={-100}
                          max={100}
                          value={cropOffsetY}
                          onChange={(e) => setCropOffsetY(Number(e.target.value))}
                          className="w-full"
                        />
                      </div>
                    </div>
                  </div>
                )}
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setCropModalOpen(false)}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={handleUploadCroppedAvatar}
                    className="px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                  >
                    {uploadingAvatar ? 'Mengunggah...' : 'Simpan Foto Profil'}
                  </button>
                </div>
              </GlassCard>
            )}

            {/* Locked Identity Card */}
            <GlassCard className="p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                  Identitas Organisasi Terkunci
                </span>
                {data.user.personnelId && (
                  <button
                    type="button"
                    onClick={() => setCorrectionOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline"
                  >
                    <FileEdit className="w-3 h-3" />
                    <span>{correctionOpen ? 'Tutup Form Koreksi' : 'Ajukan Koreksi Data Identitas'}</span>
                  </button>
                )}
              </div>

              <dl className="space-y-2 pt-1">
                <div className="flex justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-1.5">
                  <dt className="text-slate-500">Status Akun</dt>
                  <dd className="font-semibold text-slate-800 dark:text-slate-200 uppercase">{data.user.accountStatus}</dd>
                </div>
                <div className="flex justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-1.5">
                  <dt className="text-slate-500">Peran Sistem</dt>
                  <dd className="font-semibold text-slate-800 dark:text-slate-200">{data.user.roleLabel}</dd>
                </div>
                <div className="flex justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-1.5">
                  <dt className="text-slate-500">Wilayah / Provinsi</dt>
                  <dd className="font-semibold text-slate-800 dark:text-slate-200">{data.user.provinceName || 'Nasional'}</dd>
                </div>
                {data.user.batchName && (
                  <div className="flex justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-1.5">
                    <dt className="text-slate-500">Angkatan</dt>
                    <dd className="font-semibold text-slate-800 dark:text-slate-200">{data.user.batchName}</dd>
                  </div>
                )}
                {data.personnel && (
                  <>
                    <div className="flex justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-1.5">
                      <dt className="text-slate-500">Asal Sekolah / Instansi</dt>
                      <dd className="font-semibold text-slate-800 dark:text-slate-200 text-right">{data.personnel.schoolName || '—'}</dd>
                    </div>
                    <div className="flex justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-1.5">
                      <dt className="text-slate-500">Jabatan Personel</dt>
                      <dd className="font-semibold text-slate-800 dark:text-slate-200 text-right">{data.personnel.positionTitle || '—'}</dd>
                    </div>
                    <div className="flex justify-between gap-2 pb-0.5">
                      <dt className="text-slate-500">Verifikasi Profil</dt>
                      <dd><StatusIndicator status={data.personnel.verificationStatus} /></dd>
                    </div>
                  </>
                )}
              </dl>
            </GlassCard>

            {/* Alumni Retention Window & Public Consent Card */}
            {retentionInfo && (
              <GlassCard className="p-5 space-y-3 text-xs">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#0284C7]" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Masa Retensi Alumni &amp; Izin Publik
                  </h2>
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  Kebijakan retensi akses Alumni DPBI berlaku selama <strong className="tabular-nums">{retentionInfo.retentionWindowDays} hari</strong> setelah purnatugas untuk pengunduhan sertifikat &amp; arsip pribadi.
                </p>
                {retentionInfo.windowInfo && (
                  <div className="rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-3 space-y-1">
                    <p className="font-bold text-slate-900 dark:text-white">
                      {retentionInfo.windowInfo.isGraceExpired
                        ? 'Masa Akses 30 Hari Telah Berakhir'
                        : `Sisa Masa Akses: ${retentionInfo.windowInfo.daysRemaining} Hari`}
                    </p>
                    {retentionInfo.alumniAccessExpiresAt && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        Batas aktif: {formatTanggalIndonesia(retentionInfo.alumniAccessExpiresAt, true)}
                      </p>
                    )}
                  </div>
                )}
                <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={savingConsent}
                      checked={retentionInfo.publicConsentGranted}
                      onChange={(e) => handleTogglePublicConsent(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-[#0284C7]"
                    />
                    <span className="text-slate-700 dark:text-slate-200">
                      Saya memberi izin eksplisit agar karya/portofolio yang telah dimoderasi dapat tampil pada halaman{' '}
                      <strong className="inline-flex items-center gap-1"><Globe className="w-3 h-3 text-[#0284C7]" /> Portofolio Publik</strong> (tanpa data sensitif/PII).
                    </span>
                  </label>
                </div>
              </GlassCard>
            )}
          </div>

          {/* Right Column: Editable Form, Email OTP, Correction History */}
          <div className="lg:col-span-8 space-y-5">
            <GlassCard className="p-5 space-y-4">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#0284C7]" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Data Pribadi & Preferensi Notifikasi
                </h2>
              </div>

              <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="prof-fullname" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Nama Lengkap Resmi {!canEditFullName && '(Terkunci)'}
                    </label>
                    <input
                      id="prof-fullname"
                      type="text"
                      value={fullName}
                      disabled={!canEditFullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-nickname" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Nama Panggilan
                    </label>
                    <input
                      id="prof-nickname"
                      type="text"
                      value={nickname}
                      disabled={!data.personnel}
                      onChange={(e) => setNickname(e.target.value)}
                      placeholder="Contoh: Raka"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-phone" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Nomor Telepon / WhatsApp Aktif
                    </label>
                    <input
                      id="prof-phone"
                      type="tel"
                      value={phone}
                      disabled={!data.personnel}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0812xxxxxxxx"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-altcontact" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Kontak Alternatif / Darurat
                    </label>
                    <input
                      id="prof-altcontact"
                      type="text"
                      value={altContact}
                      disabled={!data.personnel}
                      onChange={(e) => setAltContact(e.target.value)}
                      placeholder="Nomor pendamping / kontak alternatif"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm disabled:opacity-60"
                    />
                  </div>
                </div>

                {data.personnel && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label htmlFor="prof-skills" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Keahlian & Kompetensi
                      </label>
                      <textarea
                        id="prof-skills"
                        rows={2}
                        value={skills}
                        onChange={(e) => setSkills(e.target.value)}
                        placeholder="Public speaking, desain visual, fasilitasi tari daerah..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="prof-culture" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Minat Kebudayaan & Literasi
                      </label>
                      <textarea
                        id="prof-culture"
                        rows={2}
                        value={culturalInterests}
                        onChange={(e) => setCulturalInterests(e.target.value)}
                        placeholder="Pelestarian bahasa daerah, batik, musik tradisi..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="prof-activity" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Minat Program & Kegiatan
                      </label>
                      <textarea
                        id="prof-activity"
                        rows={2}
                        value={activityInterests}
                        onChange={(e) => setActivityInterests(e.target.value)}
                        placeholder="Kampanye sekolah, lokakarya pelajar, dokumentasi..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="prof-orgexp" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Pengalaman Organisasi
                      </label>
                      <textarea
                        id="prof-orgexp"
                        rows={2}
                        value={orgExperience}
                        onChange={(e) => setOrgExperience(e.target.value)}
                        placeholder="OSIS, sanggar seni pelajar, komunitas literasi..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                  <p className="font-semibold text-slate-800 dark:text-slate-200">Preferensi Notifikasi Email & Sesi</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(
                      [
                        ['emailDokumen', 'Penerbitan Dokumen Resmi & SK'],
                        ['emailProposal', 'Pembaruan Status Proposal Kegiatan'],
                        ['emailTugas', 'Penugasan & Tenggat Kerja Baru'],
                        ['emailKegiatan', 'Agenda Kalender & Evaluasi LKL'],
                        ['emailPengingatAktif', 'Pengingat Keaktifan & Kewajiban Berkas'],
                        ['pengingatSesi', 'Peringatan Sesi Idle Portal'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="flex items-center gap-2 rounded-lg border border-slate-200/80 dark:border-slate-800 px-3 py-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(notifPrefs[key])}
                          onChange={(e) => setNotifPrefs((prev) => ({ ...prev, [key]: e.target.checked }))}
                          className="rounded border-slate-300 text-[#0284C7]"
                        />
                        <span className="text-slate-700 dark:text-slate-200">{label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? 'Menyimpan...' : 'Simpan Perubahan Profil'}</span>
                  </button>
                </div>
              </form>
            </GlassCard>

            {/* 2-Step Verified Email Change */}
            <GlassCard className="p-5 space-y-3 text-xs">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#0284C7]" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Alamat Email Login & Verifikasi OTP Perubahan Email
                </h2>
              </div>
              <p className="text-slate-600 dark:text-slate-300">
                Email akun aktif saat ini: <span className="font-mono font-semibold text-slate-900 dark:text-white">{data.user.email}</span>
              </p>

              <form onSubmit={handleRequestEmailChange} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="Masukkan alamat email baru..."
                  aria-label="Alamat email baru"
                  className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <button
                  type="submit"
                  disabled={requestingEmail}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-[#0284C7] dark:hover:bg-[#0369A1] text-white font-semibold shrink-0 disabled:opacity-50"
                >
                  {requestingEmail ? 'Mengirim OTP...' : 'Kirim OTP ke Email Baru'}
                </button>
              </form>

              {pendingEmail && (
                <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 p-3.5 space-y-2.5">
                  <p className="font-semibold text-sky-900 dark:text-sky-200">
                    Menunggu verifikasi OTP ke <span className="font-mono">{pendingEmail}</span>
                  </p>
                  {sandboxOtpPreview && (
                    <p className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-1.5 text-[11px] font-mono text-amber-900 dark:text-amber-200">
                      Mode Sandbox Outbox: Kode OTP verifikasi email Anda adalah <strong>{sandboxOtpPreview}</strong>
                    </p>
                  )}
                  <form onSubmit={handleVerifyEmailChange} className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={emailOtpCode}
                      onChange={(e) => setEmailOtpCode(e.target.value)}
                      placeholder="Masukkan 6 digit OTP"
                      aria-label="Kode OTP verifikasi email"
                      className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono tracking-widest"
                    />
                    <button
                      type="submit"
                      disabled={verifyingEmail}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{verifyingEmail ? 'Memverifikasi...' : 'Konfirmasi Email Baru'}</span>
                    </button>
                  </form>
                </div>
              )}
            </GlassCard>

            {/* Data Correction Request History */}
            <GlassCard className="p-5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0284C7]" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Riwayat Pengajuan Koreksi Data Identitas
                  </h2>
                </div>
                {data.user.personnelId && (
                  <button
                    type="button"
                    onClick={() => setCorrectionOpen(true)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                  >
                    Ajukan Koreksi Baru
                  </button>
                )}
              </div>

              {data.correctionRequests.length === 0 ? (
                <EmptyState
                  title="Belum ada pengajuan koreksi data"
                  description="Bila terdapat kesalahan penulisan nama resmi, sekolah, jabatan, atau wilayah, ajukan koreksi agar diperiksa Sekretariat Nasional."
                />
              ) : (
                <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {data.correctionRequests.map((req) => (
                    <div key={req.id} className="py-2.5 flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          Kolom <span className="font-mono">{req.fieldName}</span> → {req.requestedValue}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Alasan: {req.reason}
                          {req.decisionNote ? ` · Catatan Pemeriksa: ${req.decisionNote}` : ''}
                        </p>
                      </div>
                      <div className="text-right space-y-0.5">
                        <StatusIndicator status={req.status} />
                        <p className="text-[10px] font-mono text-slate-400">{formatTanggalIndonesia(req.createdAt, true)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {correctionOpen && (
                <form
                  onSubmit={handleSubmitCorrection}
                  className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-bold text-slate-900 dark:text-white">Ajukan Koreksi Data Identitas Resmi</h3>
                    <button
                      type="button"
                      onClick={() => setCorrectionOpen(false)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                    >
                      Tutup
                    </button>
                  </div>
                  <div>
                    <label htmlFor="corr-field" className="block font-semibold mb-1">Kolom Data yang Diajukan</label>
                    <select
                      id="corr-field"
                      value={correctionField}
                      onChange={(e) => setCorrectionField(e.target.value as typeof correctionField)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      <option value="full_name">Nama Lengkap Resmi</option>
                      <option value="school_name">Asal Sekolah / Instansi</option>
                      <option value="position_title">Jabatan Personel</option>
                      <option value="province_code">Kode Provinsi Penugasan</option>
                      <option value="email">Alamat Email Resmi</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="corr-val" className="block font-semibold mb-1">Nilai Baru yang Diusulkan</label>
                    <input
                      id="corr-val"
                      type="text"
                      required
                      value={correctionValue}
                      onChange={(e) => setCorrectionValue(e.target.value)}
                      placeholder="Masukkan penulisan data yang benar"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="corr-reason" className="block font-semibold mb-1">Alasan &amp; Bukti Pendukung (Min. 6 karakter)</label>
                    <textarea
                      id="corr-reason"
                      rows={3}
                      required
                      minLength={6}
                      value={correctionReason}
                      onChange={(e) => setCorrectionReason(e.target.value)}
                      placeholder="Contoh: Perbaikan ejaan nama sesuai SK Pengangkatan / Ijazah Sekolah."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setCorrectionOpen(false)}
                      className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={submittingCorrection}
                      className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                    >
                      {submittingCorrection ? 'Mengirim...' : 'Kirim Pengajuan'}
                    </button>
                  </div>
                </form>
              )}
            </GlassCard>

            {/* Duta Portfolio & Achievements Catalog */}
            <GlassCard className="p-5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Award className="w-4 h-4 text-[#0284C7]" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Katalog Portofolio &amp; Karya Duta
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Dokumentasikan prestasi budaya, literasi, atau aksi sosial Anda untuk dimoderasi.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPortfolioFormOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{portfolioFormOpen ? 'Tutup Form' : 'Tambah Karya / Prestasi'}</span>
                </button>
              </div>

              {portfolioFormOpen && (
                <form onSubmit={handleSubmitPortfolio} className="rounded-xl border border-sky-200 dark:border-sky-800/80 bg-slate-50/80 dark:bg-slate-900/60 p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="prt-title" className="block font-semibold mb-1">Judul Karya / Prestasi *</label>
                      <input
                        id="prt-title"
                        required
                        value={portfolioTitle}
                        onChange={(e) => setPortfolioTitle(e.target.value)}
                        placeholder="Contoh: Lokakarya Aksara Nusantara SMP"
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label htmlFor="prt-cat" className="block font-semibold mb-1">Kategori</label>
                      <select
                        id="prt-cat"
                        value={portfolioCategory}
                        onChange={(e) => setPortfolioCategory(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      >
                        <option value="Prestasi Budaya">Prestasi Budaya</option>
                        <option value="Literasi Pelajar">Literasi Pelajar</option>
                        <option value="Karya Digital & Publikasi">Karya Digital &amp; Publikasi</option>
                        <option value="Pengabdian Masyarakat">Pengabdian Masyarakat</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="prt-desc" className="block font-semibold mb-1">Deskripsi &amp; Dampak (Min. 15 karakter) *</label>
                    <textarea
                      id="prt-desc"
                      rows={2}
                      required
                      minLength={15}
                      value={portfolioDesc}
                      onChange={(e) => setPortfolioDesc(e.target.value)}
                      placeholder="Uraikan peran Anda, sekolah/komunitas terlibat, dan capaian terukur..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="prt-url" className="block font-semibold mb-1">Tautan Bukti / Publikasi (Opsional)</label>
                      <input
                        id="prt-url"
                        type="url"
                        value={portfolioEvidenceUrl}
                        onChange={(e) => setPortfolioEvidenceUrl(e.target.value)}
                        placeholder="https://..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label htmlFor="prt-date" className="block font-semibold mb-1">Tanggal Capaian</label>
                      <input
                        id="prt-date"
                        type="date"
                        value={portfolioAchievedAt}
                        onChange={(e) => setPortfolioAchievedAt(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                  </div>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={portfolioConsent}
                      onChange={(e) => setPortfolioConsent(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-[#0284C7]"
                    />
                    <span>Izinkan tampil pada halaman <strong>Portofolio Publik SATU DPBI</strong> setelah disetujui moderator.</span>
                  </label>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPortfolioFormOpen(false)}
                      className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={submittingPortfolio}
                      className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                    >
                      {submittingPortfolio ? 'Menyimpan...' : 'Kirim Portofolio'}
                    </button>
                  </div>
                </form>
              )}

              {portfolios.length === 0 ? (
                <EmptyState
                  title="Belum ada entri portofolio"
                  description="Tambahkan karya, inisiatif budaya, atau prestasi Anda untuk membangun rekam jejak terkurasi."
                />
              ) : (
                <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {portfolios.map((p) => (
                    <div key={String(p.id)} className="py-2.5 flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white">{String(p.title)}</p>
                        <p className="text-[11px] text-slate-500">
                          {String(p.category)} · {formatTanggalIndonesia(String(p.achieved_at || p.created_at))} ·{' '}
                          {Number(p.consent_public || 0) === 1 ? 'Izin Publik Aktif' : 'Internal Saja'}
                        </p>
                        <p className="text-slate-600 dark:text-slate-300">{String(p.description)}</p>
                        {Boolean(p.moderator_note) && (
                          <p className="text-[11px] text-sky-700 dark:text-sky-300">Catatan Moderator: {String(p.moderator_note)}</p>
                        )}
                      </div>
                      <StatusIndicator status={String(p.moderation_status || 'menunggu')} />
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}
    </PageContainer>
  );
}
