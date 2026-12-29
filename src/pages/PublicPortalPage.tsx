import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  Globe,
  Handshake,
  HelpCircle,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Megaphone,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { ApiError, apiDelete, apiGet, apiPost, apiUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatTanggalIndonesia } from '../lib/rbac';
import { getProvinceLogoUrl } from '../lib/provinces';
import type {
  FlagshipProgramRecord,
  ProvinceRecord,
  PublicBannerRecord,
  RegencyRecord,
  RoleCode,
} from '../lib/types';
import { IndonesiaMap } from '../components/IndonesiaMap';
import { AnnouncementBanner, PublicFooter, PublicNavbar, PublicPageBanner } from '../components/public/PublicChrome';
import { PartnerLogoMarquee, type MarqueePartnerItem } from '../components/public/PartnerLogoMarquee';
import { PublicPromoBanner } from '../components/public/PublicPromoBanner';
import { DPBI_EASE } from '../components/ui/MotionPrimitives';
import { GlassCard, StatusIndicator } from '../components/ui/Primitives';
import heroBudayaImg from '../assets/images/hero_dpbi_budaya_1794822751932.jpg';
import heroBudayaWebp from '../assets/images/hero_dpbi_budaya_1794822751932.webp';

interface PublicOverviewPayload {
  isDemoMode: boolean;
  bootstrapRequired: boolean;
  statsApproved: boolean;
  showDutaCount?: boolean;
  publicStats: {
    activeProvinces: number;
    developingProvinces?: number;
    totalProvinces: number;
    coveredRegencies?: number;
    totalRegencies?: number;
    activePersonnel: number | null;
    approvedActivities: number;
    activeBatches: number;
  } | null;
  cms?: Record<string, { title: string; body: string; updatedAt?: string }>;
  publicAnnouncements?: {
    id: string;
    slug?: string;
    title: string;
    body: string;
    scope: string;
    priority: string;
    publishedAt: string;
    updatedAt?: string;
  }[];
  provinces?: (ProvinceRecord & { approvedLklCount?: number })[];
  publicBanners?: PublicBannerRecord[];
  mapCategoryColors?: {
    aktif?: string;
    dalam_pembinaan?: string;
    belum_terbentuk?: string;
  };
  demoAccounts: {
    id: string;
    email: string;
    fullName: string;
    role: RoleCode;
    roleLabel: string;
    bidang?: string | null;
    provinceName: string | null;
  }[];
}

interface LoginResponsePayload {
  ok: boolean;
  requiresOtp?: boolean;
  authenticated?: boolean;
  challengeId?: string;
  maskedEmail?: string;
  expiresAt?: string;
  resendCooldownSec?: number;
  allowTrustDevice?: boolean;
  trustedDeviceUsed?: boolean;
  trustedDeviceLabel?: string;
  deliveryStatus?: string;
  deliveryMode?: string;
  sandboxOtpPreview?: string;
}

interface OtpChallengeState {
  challengeId: string;
  maskedEmail: string;
  expiresAt: string;
  allowTrustDevice?: boolean;
  deliveryStatus: string;
  deliveryMode: string;
  sandboxOtpPreview?: string;
}

function formatCountdownSeconds(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getBrowserDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Browser Super Admin';
  const ua = navigator.userAgent || '';
  const browser = ua.includes('Edg')
    ? 'Edge'
    : ua.includes('Chrome')
    ? 'Chrome'
    : ua.includes('Firefox')
    ? 'Firefox'
    : ua.includes('Safari')
    ? 'Safari'
    : 'Browser';
  const os = ua.includes('Windows')
    ? 'Windows'
    : ua.includes('Mac')
    ? 'macOS'
    : ua.includes('Linux')
    ? 'Linux'
    : ua.includes('Android')
    ? 'Android'
    : 'Desktop';
  return `${browser} · ${os}`;
}

export function PublicPortalPage({
  mode = 'home',
  initialAuthTab = 'login',
  announcementSlug,
}: {
  mode?: 'home' | 'auth' | 'admin_access' | 'announcement_detail';
  initialAuthTab?: 'login' | 'forgot' | 'reset' | 'invite';
  announcementSlug?: string;
}) {
  const {
    refreshUser,
    navigate,
    notify,
    isDemoMode,
    setAccountPending,
    pendingRedirectPath,
    setPendingRedirectPath,
    preferences,
    theme,
    toggleTheme,
  } = useAuth();
  const shouldReduceMotion = useReducedMotion();

  const [overview, setOverview] = useState<PublicOverviewPayload | null>(null);
  const [selectedCode, setSelectedCode] = useState<string>('31');
  const [drillCode, setDrillCode] = useState<string | null>(null);
  const [drillRegencies, setDrillRegencies] = useState<RegencyRecord[]>([]);

  // Auth Portal State (mode === 'auth' | 'admin_access')
  const [authTab, setAuthTab] = useState<'login' | 'forgot' | 'reset' | 'invite'>(
    mode === 'admin_access' ? 'login' : initialAuthTab
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [bootstrapName, setBootstrapName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [demoExpanded, setDemoExpanded] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true
  );

  // Forgot & Reset Password States
  const [forgotSubmitted, setForgotSubmitted] = useState(false);
  const [forgotCooldown, setForgotCooldown] = useState(0);
  const [demoResetToken, setDemoResetToken] = useState<string | null>(null);
  const [forgotMessage, setForgotMessage] = useState('');
  const [resetValidation, setResetValidation] = useState<'idle' | 'checking' | 'valid' | 'invalid'>('idle');
  const [resetValidationError, setResetValidationError] = useState('');
  const [resetSuccess, setResetSuccess] = useState(false);

  // Real 2-step OTP & Super Admin Trusted Device State
  const [otpChallenge, setOtpChallenge] = useState<OtpChallengeState | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [trustThisDevice, setTrustThisDevice] = useState(false);
  const [otpRemainingSec, setOtpRemainingSec] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [publicPrograms, setPublicPrograms] = useState<FlagshipProgramRecord[]>([]);
  const [marqueePartners, setMarqueePartners] = useState<MarqueePartnerItem[]>([]);
  const [directoryStats, setDirectoryStats] = useState<{
    activeChaptersCount: number;
    publishedNationalCount: number;
    publishedRegionalCount: number;
  } | null>(null);
  const [loginMode, setLoginMode] = useState<'internal' | 'partner'>('internal');
  const [partnerStatusNotice, setPartnerStatusNotice] = useState<{
    message: string;
    verificationStatus?: string;
    registrationCode?: string;
    revisionNote?: string;
    suspensionReason?: string;
  } | null>(null);
  const [invitePreview, setInvitePreview] = useState<{
    valid: boolean;
    fullName: string;
    emailMasked: string;
    roleLabel: string;
    provinceName: string;
    expiresAt: string;
  } | null>(null);
  const [verifyingInvite, setVerifyingInvite] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [announcementDetail, setAnnouncementDetail] = useState<{
    id: string;
    slug: string;
    title: string;
    body: string;
    scope: string;
    provinceCode: string | null;
    provinceName: string | null;
    priority: string;
    authorName: string;
    publishedAt: string;
    updatedAt: string;
  } | null>(null);
  const [announcementRelated, setAnnouncementRelated] = useState<
    { id: string; slug: string; title: string; scope: string; priority: string; publishedAt: string }[]
  >([]);
  const [announcementLoading, setAnnouncementLoading] = useState(false);
  const [announcementError, setAnnouncementError] = useState<string | null>(null);

  const validateResetToken = async (tokVal: string) => {
    const clean = tokVal.trim();
    if (!clean) {
      setResetValidation('invalid');
      setResetValidationError('Tautan tidak menyertakan token reset kata sandi yang valid.');
      return;
    }
    setResetValidation('checking');
    setResetValidationError('');
    try {
      await apiGet<{ valid: boolean; expiresAt: string }>(
        `/api/auth/reset-password/validate?token=${encodeURIComponent(clean)}`,
        true
      );
      setResetValidation('valid');
    } catch (err) {
      setResetValidation('invalid');
      setResetValidationError(
        err instanceof Error
          ? err.message
          : 'Token reset kata sandi tidak valid atau sudah kedaluwarsa.'
      );
    }
  };

  useEffect(() => {
    setAuthTab(mode === 'admin_access' ? 'login' : initialAuthTab);
    setOtpCode('');
    setTrustThisDevice(false);
    setError(null);
    setInfoMsg(null);
    setForgotSubmitted(false);
    setDemoResetToken(null);
    setResetSuccess(false);
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const qTok = sp.get('token')?.trim() || '';
      if (qTok && (initialAuthTab === 'invite' || initialAuthTab === 'reset')) {
        setToken(qTok);
        if (initialAuthTab === 'reset') {
          validateResetToken(qTok);
        }
      } else if (initialAuthTab === 'reset') {
        setToken('');
        setResetValidation('invalid');
        setResetValidationError('Tautan reset tidak memuat token. Anda dapat meminta ulang tautan reset atau memasukkan token secara manual.');
      } else {
        setResetValidation('idle');
      }
    }

    let cancelled = false;
    const syncOtpChallenge = () => {
      if (!((mode === 'auth' && initialAuthTab === 'login') || mode === 'admin_access')) return;
      apiGet<{
        hasChallenge: boolean;
        challengeId?: string;
        maskedEmail?: string;
        expiresAt?: string;
        resendCooldownSec?: number;
        allowTrustDevice?: boolean;
        deliveryStatus?: string;
        deliveryMode?: string;
        sandboxOtpPreview?: string;
      }>('/api/auth/otp-challenge', true)
        .then((res) => {
          if (cancelled) return;
          if (res?.hasChallenge && res.challengeId && res.expiresAt) {
            setOtpChallenge({
              challengeId: res.challengeId,
              maskedEmail: res.maskedEmail || '',
              expiresAt: res.expiresAt,
              allowTrustDevice: Boolean(res.allowTrustDevice),
              deliveryStatus: res.deliveryStatus || 'terantre_outbox',
              deliveryMode: res.deliveryMode || 'sandbox_outbox',
              sandboxOtpPreview: res.sandboxOtpPreview,
            });
            if (typeof res.resendCooldownSec === 'number' && res.resendCooldownSec > 0) {
              setResendCooldown(res.resendCooldownSec);
            }
          } else {
            setOtpChallenge(null);
          }
        })
        .catch(() => {
          // Keep current state cleanly on transient offline/network jitter while switching apps
        });
    };

    if ((mode === 'auth' && initialAuthTab === 'login') || mode === 'admin_access') {
      syncOtpChallenge();
    } else {
      setOtpChallenge(null);
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncOtpChallenge();
      }
    };
    const onPageShow = () => syncOtpChallenge();
    const onPageHide = () => {
      // Allow mobile bfcache suspension without clearing server-backed HttpOnly OTP challenge cookie
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [mode, initialAuthTab]);

  useEffect(() => {
    if (forgotCooldown <= 0) return;
    const t = window.setInterval(() => {
      setForgotCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [forgotCooldown]);

  useEffect(() => {
    if (!otpChallenge) return;
    const syncRemaining = () => {
      const diffMs = new Date(otpChallenge.expiresAt).getTime() - Date.now();
      setOtpRemainingSec(Math.max(0, Math.floor(diffMs / 1000)));
    };
    syncRemaining();
    const timer = window.setInterval(() => {
      syncRemaining();
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [otpChallenge]);

  useEffect(() => {
    if (mode !== 'home') return;
    const seoTitle = overview?.cms?.seo_meta?.title?.trim();
    const seoDesc = overview?.cms?.seo_meta?.body?.trim();
    if (seoTitle) {
      document.title = seoTitle;
    }
    if (seoDesc) {
      const metaDesc = document.querySelector('meta[name="description"]');
      if (metaDesc) {
        metaDesc.setAttribute('content', seoDesc);
      }
    }
  }, [mode, overview?.cms?.seo_meta?.title, overview?.cms?.seo_meta?.body]);

  useEffect(() => {
    if (mode === 'admin_access') return;
    apiGet<PublicOverviewPayload>('/api/public/overview', true)
      .then((d) => {
        setOverview(d);
        if (d.provinces && d.provinces.length > 0 && !d.provinces.some((p) => p.code === selectedCode)) {
          setSelectedCode(d.provinces[0].code);
        }
      })
      .catch(() => {});
    if (mode === 'home') {
      apiGet<{ programs: FlagshipProgramRecord[] }>('/api/public/programs', true)
        .then((d) => setPublicPrograms(d.programs || []))
        .catch(() => {});
      apiGet<{ marqueeItems?: MarqueePartnerItem[]; items?: MarqueePartnerItem[] }>('/api/public/partners-directory', true)
        .then((d) => setMarqueePartners(d.marqueeItems?.length ? d.marqueeItems : d.items || []))
        .catch(() => {
          apiGet<{ partners: any[] }>('/api/public/partners', true)
            .then((legacy) => {
              setMarqueePartners(
                (legacy.partners || []).map((p) => ({
                  id: p.id,
                  name: p.organizationName,
                  categoryName: p.organizationType,
                  provinceName: p.provinceName,
                  logoUrl: p.logoUrl,
                  profileUrl: `/mitra/profil/${encodeURIComponent(p.id)}`,
                }))
              );
            })
            .catch(() => {});
        });
      apiGet<{ stats?: { activeChaptersCount: number; publishedNationalCount: number; publishedRegionalCount: number } }>('/api/public/directory', true)
        .then((d) => {
          if (d.stats) setDirectoryStats(d.stats);
        })
        .catch(() => {});
    }
  }, [mode]);

  useEffect(() => {
    if (mode !== 'announcement_detail') return;
    const cleanSlug = (announcementSlug || '').trim();
    if (!cleanSlug) {
      setAnnouncementDetail(null);
      setAnnouncementError('Pengumuman publik tidak ditemukan.');
      return;
    }
    let cancelled = false;
    setAnnouncementLoading(true);
    setAnnouncementError(null);
    apiGet<{
      announcement: {
        id: string;
        slug: string;
        title: string;
        body: string;
        scope: string;
        provinceCode: string | null;
        provinceName: string | null;
        priority: string;
        authorName: string;
        publishedAt: string;
        updatedAt: string;
      };
      related: { id: string; slug: string; title: string; scope: string; priority: string; publishedAt: string }[];
    }>(`/api/public/announcements/${encodeURIComponent(cleanSlug)}`, true)
      .then((res) => {
        if (cancelled) return;
        setAnnouncementDetail(res.announcement);
        setAnnouncementRelated(res.related || []);
        if (res.announcement?.title) {
          document.title = `${res.announcement.title} — SATU DPBI`;
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setAnnouncementDetail(null);
        setAnnouncementRelated([]);
        setAnnouncementError(err instanceof Error ? err.message : 'Pengumuman publik tidak ditemukan atau belum diterbitkan.');
      })
      .finally(() => {
        if (!cancelled) setAnnouncementLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, announcementSlug]);

  const handleVerifyInvitationToken = async (tokVal?: string) => {
    const clean = (tokVal ?? token).trim();
    if (!clean) {
      setInvitePreview(null);
      return;
    }
    setVerifyingInvite(true);
    setError(null);
    try {
      const res = await apiGet<{
        valid: boolean;
        fullName: string;
        emailMasked: string;
        roleLabel: string;
        provinceName: string;
        expiresAt: string;
      }>(`/api/invitations/verify-token/${encodeURIComponent(clean)}`, true);
      setInvitePreview(res);
    } catch (err) {
      setInvitePreview(null);
      setError(err instanceof Error ? err.message : 'Token undangan tidak valid atau kedaluwarsa.');
    } finally {
      setVerifyingInvite(false);
    }
  };

  useEffect(() => {
    if (mode === 'auth' && authTab === 'invite' && token.trim().length >= 16) {
      handleVerifyInvitationToken(token);
    }
  }, [mode, authTab]);

  useEffect(() => {
    const code = drillCode || selectedCode;
    if (!code || mode !== 'home') return;
    apiGet<{ regencies: RegencyRecord[] }>(`/api/public/provinces/${code}`, true)
      .then((d) => setDrillRegencies(d.regencies))
      .catch(() => setDrillRegencies([]));
  }, [drillCode, selectedCode, mode]);

  const redirectAfterAuth = () => {
    const destination = pendingRedirectPath || preferences?.startPage || '/beranda';
    if (pendingRedirectPath) setPendingRedirectPath(null);
    navigate(destination);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setPartnerStatusNotice(null);
    setSubmitting(true);
    try {
      if (loginMode === 'partner' && mode !== 'admin_access') {
        await apiPost('/api/partner-auth/login', { email, password }, true);
        notify('Berhasil masuk ke Portal Mitra Resmi.', 'success');
        navigate('/mitra/dashboard');
        return;
      }
      const res = await apiPost<LoginResponsePayload>(
        '/api/auth/login',
        { email, password, adminAccessOnly: mode === 'admin_access' },
        true
      );
      if (res.requiresOtp && res.challengeId) {
        setOtpChallenge({
          challengeId: res.challengeId,
          maskedEmail: res.maskedEmail || email,
          expiresAt: res.expiresAt || new Date(Date.now() + 5 * 60_000).toISOString(),
          allowTrustDevice: Boolean(res.allowTrustDevice),
          deliveryStatus: res.deliveryStatus || 'terantre_outbox',
          deliveryMode: res.deliveryMode || 'sandbox_outbox',
          sandboxOtpPreview: res.sandboxOtpPreview,
        });
        setResendCooldown(res.resendCooldownSec || 45);
        setOtpCode('');
        setTrustThisDevice(false);
        return;
      }
      if (res.trustedDeviceUsed) {
        notify('Masuk cepat melalui Perangkat Tepercaya Super Admin terverifikasi.', 'success');
      }
      await refreshUser();
      redirectAfterAuth();
    } catch (err) {
      if (loginMode === 'partner' && err instanceof ApiError && err.status === 403 && err.payload) {
        setPartnerStatusNotice({
          message: err.message,
          verificationStatus: String(err.payload.verificationStatus || ''),
          registrationCode: err.payload.registrationCode ? String(err.payload.registrationCode) : undefined,
          revisionNote: err.payload.revisionNote ? String(err.payload.revisionNote) : undefined,
          suspensionReason: err.payload.suspensionReason ? String(err.payload.suspensionReason) : undefined,
        });
        return;
      }
      if (err instanceof ApiError && err.accountStatus === 'menunggu_persetujuan') {
        setAccountPending(true);
        return;
      }
      setError(err instanceof Error ? err.message : 'Gagal masuk ke sistem.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpChallenge) return;
    const cleanOtp = otpCode.replace(/\D/g, '').slice(0, 6);
    if (cleanOtp.length !== 6) {
      setError('Masukkan tepat 6 digit kode verifikasi OTP.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await apiPost(
        '/api/auth/verify-otp',
        {
          challengeId: otpChallenge.challengeId,
          otpCode: cleanOtp,
          adminAccessOnly: mode === 'admin_access',
          trustThisDevice: Boolean(otpChallenge.allowTrustDevice && trustThisDevice),
          deviceLabel: getBrowserDeviceLabel(),
        },
        true
      );
      await refreshUser();
      redirectAfterAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kode OTP tidak valid.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!otpChallenge || resendCooldown > 0) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiPost<LoginResponsePayload>(
        '/api/auth/resend-otp',
        { challengeId: otpChallenge.challengeId },
        true
      );
      if (res.challengeId) {
        setOtpChallenge({
          challengeId: res.challengeId,
          maskedEmail: res.maskedEmail || otpChallenge.maskedEmail,
          expiresAt: res.expiresAt || new Date(Date.now() + 5 * 60_000).toISOString(),
          allowTrustDevice: otpChallenge.allowTrustDevice,
          deliveryStatus: res.deliveryStatus || 'terantre_outbox',
          deliveryMode: res.deliveryMode || 'sandbox_outbox',
          sandboxOtpPreview: res.sandboxOtpPreview,
        });
        setResendCooldown(res.resendCooldownSec || 45);
        setOtpCode('');
        setInfoMsg('Kode OTP baru telah diterbitkan ke email Anda.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim ulang kode OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiPost('/api/auth/bootstrap', { fullName: bootstrapName, email, password }, true);
      await refreshUser();
      notify('Super Admin pertama berhasil diinisialisasi.', 'success');
      redirectAfterAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal inisialisasi Super Admin.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoSwitch = async (demoEmail: string) => {
    setError(null);
    setSubmitting(true);
    try {
      await apiPost('/api/auth/demo-switch', { email: demoEmail }, true);
      await refreshUser();
      redirectAfterAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk ke akun simulasi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetRequest = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setInfoMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Masukkan alamat email akun yang valid.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiPost<{
        message: string;
        resendCooldownSec?: number;
        demoResetToken?: string;
      }>('/api/auth/forgot-password', { email: cleanEmail }, true);
      setForgotSubmitted(true);
      setForgotMessage(res.message);
      setForgotCooldown(res.resendCooldownSec ?? 45);
      setDemoResetToken(res.demoResetToken || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses permintaan reset.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token.trim()) {
      setError('Token reset kata sandi wajib tersedia.');
      return;
    }
    if (newPassword.trim().length < 8) {
      setError('Kata sandi baru minimal 8 karakter dan tidak boleh hanya berisi spasi.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Konfirmasi kata sandi tidak cocok dengan kata sandi baru.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiPost<{ message: string }>(
        '/api/auth/reset-password',
        { token: token.trim(), newPassword, confirmPassword },
        true
      );
      setResetSuccess(true);
      setInfoMsg(res.message);
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Token reset tidak valid.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiPost<{ message: string }>(
        '/api/auth/accept-invitation',
        { token, password: newPassword },
        true
      );
      setInfoMsg(res.message);
      setAuthTab('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Aktivasi undangan gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  // ==================== PUBLIC WEBSITE HOME (/) ====================
  if (mode === 'home') {
    const heroHeadline =
      overview?.cms?.hero_headline?.title?.trim() ||
      'Satu Pintu Layanan & Koordinasi Duta Pelajar Berbudaya Indonesia.';
    const heroSubtitle =
      overview?.cms?.hero_subtitle?.body?.trim() ||
      'Akses informasi resmi wilayah 38 provinsi, program unggulan budaya pelajar, panduan aktivasi undangan, serta portal administrasi terpadu SATU DPBI.';
    const servicesHeading =
      overview?.cms?.services_overview?.title?.trim() || 'Layanan Utama Portal';
    const servicesIntro =
      overview?.cms?.services_overview?.body?.trim() ||
      'Pilih layanan publik atau masuk ke ruang kerja operasional sesuai peran Anda.';
    const accessGuideTitle =
      overview?.cms?.access_guide?.title?.trim() || 'Panduan Akses & Aktivasi Akun';
    const accessGuideBody =
      overview?.cms?.access_guide?.body?.trim() ||
      'Akun internal diterbitkan oleh Koordinator Wilayah atau Pengurus Nasional. Gunakan tautan aktivasi undangan untuk mengatur kata sandi awal sebelum masuk portal.';
    const faqSectionTitle =
      overview?.cms?.faq_public?.title?.trim() || 'Pertanyaan Umum SATU DPBI';
    const faqRawBody = overview?.cms?.faq_public?.body?.trim() || '';
    const faqItems = faqRawBody
      ? faqRawBody
          .split(/\n\s*\n/)
          .map((block) => {
            const lines = block
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean);
            if (lines.length === 0) return null;
            return {
              question: lines[0],
              answer: lines.slice(1).join(' ') || lines[0],
            };
          })
          .filter((item): item is { question: string; answer: string } => Boolean(item))
      : [];

    const provincesList = overview?.provinces || [];
    const selectedProv = provincesList.find((p) => p.code === selectedCode) || null;
    const stats = overview?.publicStats;

    const announcementItems = (overview?.publicAnnouncements || []).map((a) => ({
      label: a.scope === 'nasional' ? 'Pengumuman Nasional' : `Pengumuman · ${a.scope}`,
      title: a.title,
      path: `/pengumuman/${encodeURIComponent(a.slug || a.id)}`,
    }));

    return (
      <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
        <PublicNavbar />

        <main className="flex-1 motion-page-enter">
          {/* Unified White & Carbon-Black Glass Hero Section */}
          <section className="relative bg-white dark:bg-[#09090B] border-b border-slate-900/[0.08] dark:border-white/[0.10] overflow-hidden">
            <AnnouncementBanner announcements={announcementItems} />

            {/* Admin-Managed Visual Promo Banner */}
            {(overview?.publicBanners?.length || 0) > 0 && (
              <div className="pt-2">
                <PublicPromoBanner
                  banners={overview?.publicBanners || []}
                  onNavigate={navigate}
                />
              </div>
            )}

            <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-9 pb-10 lg:pt-14 lg:pb-14">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
                <div className="lg:col-span-6 space-y-5">
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#0284C7] dark:text-sky-400">
                    SATU DPBI · Portal Terpadu 38 Provinsi
                  </p>
                  <h1 className="font-display text-2xl sm:text-4xl lg:text-[42px] font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] leading-[1.14] [text-wrap:balance]">
                    {heroHeadline}
                  </h1>
                  <p className="text-sm sm:text-base text-[#475569] dark:text-[#CBD5E1] leading-relaxed max-w-xl">
                    {heroSubtitle}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => navigate('/login')}
                      className="motion-cta inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold shadow-sm cursor-pointer whitespace-nowrap"
                    >
                      <span>Masuk Portal Internal</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/direktori')}
                      className="motion-cta inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] hover:border-[#0284C7] text-[#0F172A] dark:text-[#F8FAFC] text-sm font-semibold cursor-pointer whitespace-nowrap shadow-2xs"
                    >
                      <Building2 className="w-4 h-4 text-[#0284C7] dark:text-sky-400" />
                      <span>Direktori Kepengurusan</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/verify')}
                      className="motion-cta inline-flex items-center gap-2 px-4 py-3 min-h-[44px] rounded-xl border border-slate-900/[0.10] dark:border-white/[0.12] bg-[#F8FAFC]/90 dark:bg-white/[0.04] hover:border-[#0284C7] text-[#0F172A] dark:text-[#CBD5E1] text-sm font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <ShieldCheck className="w-4 h-4 text-[#0284C7] dark:text-sky-400" />
                      <span>Verifikasi Dokumen</span>
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-6">
                  <div className="glass-surface rounded-2xl p-2 sm:p-2.5">
                    <div className="relative aspect-[16/9] rounded-xl overflow-hidden border border-slate-900/[0.06] dark:border-white/[0.08] bg-[#F8FAFC] dark:bg-[#111318]">
                      <picture className="block w-full h-full">
                        <source type="image/webp" srcSet={heroBudayaWebp} />
                        <img
                          src={heroBudayaImg}
                          alt="Pelajar Indonesia berkolaborasi dalam literasi budaya Nusantara"
                          width={1280}
                          height={720}
                          fetchPriority="high"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </picture>
                      <div className="hidden sm:flex items-end justify-between gap-4 absolute inset-x-0 bottom-0 bg-[#09090B]/75 backdrop-blur-md border-t border-white/15 px-5 py-3 text-white">
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                            38 Provinsi Indonesia
                          </p>
                          <p className="text-sm font-bold leading-snug">
                            Satu Sistem, Satu Data, Satu Koordinasi
                          </p>
                        </div>
                        <img
                          src="/assets/optimized/assets-sayhai_01bf1f0f.webp"
                          alt="Maskot sapaan pelajar DPBI"
                          width={56}
                          height={56}
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="h-14 w-auto object-contain object-bottom -mb-3 shrink-0"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Concise 4-Metric Bento Strip on subtle alternating surface */}
          <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 pb-8 space-y-8 relative z-10">
            {overview?.statsApproved && stats && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <GlassCard className="p-4 sm:p-5 motion-card">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Provinsi Aktif</p>
                  <p className="font-mono text-2xl font-bold text-[#0284C7] dark:text-sky-400 tabular-nums mt-1">
                    {stats.activeProvinces}
                    <span className="text-sm font-normal text-slate-400">/{stats.totalProvinces}</span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    +{stats.developingProvinces ?? 0} pengembangan
                  </p>
                </GlassCard>

                <GlassCard className="p-4 sm:p-5 motion-card">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Kabupaten / Kota</p>
                  <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                    {stats.coveredRegencies ?? 0}
                    <span className="text-sm font-normal text-slate-400">/{stats.totalRegencies ?? 514}</span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Cakupan daerah</p>
                </GlassCard>

                <GlassCard className="p-4 sm:p-5 motion-card">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Kegiatan Terverifikasi</p>
                  <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                    {stats.approvedActivities}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">LKL tervalidasi</p>
                </GlassCard>

                <GlassCard className="p-4 sm:p-5 motion-card">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Duta &amp; Pengurus</p>
                  <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                    {stats.activePersonnel !== null ? stats.activePersonnel : 'Terdaftar'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    {stats.activeBatches} angkatan berjalan
                  </p>
                </GlassCard>
              </div>
            )}

            {/* Service Access Cards */}
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-slate-800/80">
                <div>
                  <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                    {servicesHeading}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">{servicesIntro}</p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/tentang')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline self-start sm:self-auto cursor-pointer"
                >
                  <span>Profil &amp; Tata Kelola Organisasi</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {[
                  {
                    title: 'Verifikasi Dokumen Resmi',
                    desc: 'Periksa keaslian SK, Surat Tugas, Undangan, dan Sertifikat DPBI via nomor atau pindai QR.',
                    action: 'Buka Verifikasi',
                    path: '/verify',
                    icon: ShieldCheck,
                    tone: 'bg-sky-50 dark:bg-sky-950/60 border-sky-200/80 dark:border-sky-900/70 text-[#0284C7] dark:text-sky-400',
                  },
                  {
                    title: 'Pustaka Dokumen & SOP',
                    desc: 'Akses langsung dokumen resmi publik, pedoman tata kelola, dan SOP organisasi berlaku.',
                    action: 'Buka Pustaka',
                    path: '/pustaka-dokumen',
                    icon: FolderOpen,
                    tone: 'bg-amber-50 dark:bg-amber-950/50 border-amber-200/80 dark:border-amber-900/70 text-amber-700 dark:text-amber-300',
                  },
                  {
                    title: 'Standar Operasional (SOP)',
                    desc: 'Direktori khusus SOP aktif, versi efektif, serta unit penerbit untuk koordinasi daerah.',
                    action: 'Lihat Pustaka SOP',
                    path: '/pustaka-sop',
                    icon: FileText,
                    tone: 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200/80 dark:border-emerald-900/70 text-emerald-700 dark:text-emerald-300',
                  },
                  {
                    title: 'Direktori Pengurus & 38 Provinsi',
                    desc: 'Lihat susunan Founder, Pengurus Nasional, serta kepengurusan wilayah sah di 38 provinsi Indonesia.',
                    action: 'Buka Direktori',
                    path: '/direktori',
                    icon: MapPin,
                    tone: 'bg-sky-50 dark:bg-sky-950/60 border-sky-200/80 dark:border-sky-900/70 text-[#0284C7] dark:text-sky-400',
                  },
                  {
                    title: 'Program Unggulan',
                    desc: 'Kenali program prioritas literasi budaya pelajar dan capaian dampak nasional.',
                    action: 'Lihat Program',
                    path: '/program',
                    icon: Sparkles,
                    tone: 'bg-amber-50 dark:bg-amber-950/50 border-amber-200/80 dark:border-amber-900/70 text-amber-700 dark:text-amber-300',
                  },
                  {
                    title: 'Aktivasi & Bantuan',
                    desc: 'Panduan aktivasi undangan resmi, OTP, peran internal, dan bantuan pengguna baru.',
                    action: 'Buka Panduan',
                    path: '/bantuan',
                    icon: BookOpen,
                    tone: 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200',
                  },
                ].map((svc) => {
                  const Icon = svc.icon;
                  return (
                    <button
                      key={svc.path}
                      type="button"
                      onClick={() => navigate(svc.path)}
                      className="motion-card text-left glass-surface rounded-2xl p-5 hover:border-[#0284C7] flex flex-col justify-between gap-4 group cursor-pointer"
                    >
                      <div className="space-y-2.5">
                        <div className={`w-10 h-10 rounded-xl border inline-flex items-center justify-center ${svc.tone}`}>
                          <Icon className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white group-hover:text-[#0284C7] transition-colors">
                          {svc.title}
                        </h3>
                        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {svc.desc}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] dark:text-sky-400 whitespace-nowrap">
                        <span>{svc.action}</span>
                        <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="glass-surface rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs">
                  <span className="font-bold text-slate-900 dark:text-white">Kanal Publik &amp; Kolaborasi DPBI:</span>{' '}
                  <span className="text-slate-500 dark:text-slate-400">Publikasi editorial &amp; partisipasi mitra</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  {[
                    { label: 'Berita Resmi', path: '/berita' },
                    { label: 'Artikel', path: '/artikel' },
                    { label: 'Opini Publik', path: '/opini' },
                    { label: 'Galeri Nusantara', path: '/galeri' },
                    { label: 'Formulir Kegiatan', path: '/formulir' },
                    { label: 'Portal Kemitraan', path: '/mitra' },
                  ].map((link) => (
                    <button
                      key={link.path}
                      type="button"
                      onClick={() => navigate(link.path)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-[#0284C7] hover:text-[#0284C7] transition-colors cursor-pointer"
                    >
                      {link.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Compact Access Guide & Interactive Map Preview */}
          <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-10 space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <GlassCard className="lg:col-span-8 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Peta Persebaran Nasional 38 Provinsi
                  </h2>
                  <button
                    type="button"
                    onClick={() => navigate('/wilayah')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline"
                  >
                    <span>Direktori Wilayah</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                <IndonesiaMap
                  provinces={provincesList}
                  selectedCode={selectedCode}
                  onSelect={(p) => {
                    setSelectedCode(p.code);
                    setDrillCode(null);
                  }}
                  drillProvinceCode={drillCode}
                  onChangeDrillProvince={setDrillCode}
                  regencies={drillRegencies}
                  categoryColors={overview?.mapCategoryColors}
                />
              </GlassCard>

              <div className="lg:col-span-4 space-y-4">
                <GlassCard className="p-5 space-y-3.5">
                  {selectedProv ? (
                    <>
                      <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                        <div className="flex items-start gap-3 min-w-0">
                          <img
                            src={getProvinceLogoUrl(selectedProv.code, selectedProv.logoFileId)}
                            alt={`Lambang Provinsi ${selectedProv.name}`}
                            width={44}
                            height={44}
                            loading="lazy"
                            decoding="async"
                            className="w-11 h-11 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 p-1 object-contain shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                              Wilayah {selectedProv.code} · {selectedProv.island}
                            </p>
                            <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                              {selectedProv.name}
                            </h3>
                          </div>
                        </div>
                        <StatusIndicator status={selectedProv.status} />
                      </div>
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                          <p className="text-slate-500 dark:text-slate-400">Kab/Kota</p>
                          <p className="font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                            {selectedProv.activeRegencyCount ?? 0}/{selectedProv.regencyCount ?? 0}
                          </p>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                          <p className="text-slate-500 dark:text-slate-400">LKL Disetujui</p>
                          <p className="font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                            {selectedProv.approvedLklCount ?? 0}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setDrillCode(drillCode === selectedProv.code ? null : selectedProv.code)}
                          className="w-full py-2.5 px-4 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold transition-colors"
                        >
                          {drillCode === selectedProv.code ? 'Kembali ke Peta Nasional' : `Peta Kab/Kota ${selectedProv.name}`}
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(`/wilayah/${selectedProv.code}`)}
                          className="w-full py-2 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0284C7]"
                        >
                          Detail Wilayah Provinsi
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-slate-500">Pilih provinsi pada peta untuk melihat ringkasan publik.</p>
                  )}
                </GlassCard>

                <GlassCard className="p-5 space-y-2.5 bg-sky-50/75 dark:bg-sky-950/35 border-sky-200/80 dark:border-sky-800/70">
                  <p className="text-xs font-bold text-[#0284C7] flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    <span>{accessGuideTitle}</span>
                  </p>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {accessGuideBody}
                  </p>
                  <div className="flex flex-wrap gap-3 pt-1 text-xs font-semibold">
                    <button type="button" onClick={() => navigate('/aktivasi-undangan')} className="text-[#0284C7] hover:underline cursor-pointer">
                      Aktivasi Undangan
                    </button>
                    <button type="button" onClick={() => navigate('/bantuan')} className="text-slate-700 dark:text-slate-200 hover:text-[#0284C7] cursor-pointer">
                      Pusat Bantuan
                    </button>
                  </div>
                </GlassCard>
              </div>
            </div>
          </section>

          {/* Programs & Public Announcements Compact Grid */}
          <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-10 grid grid-cols-1 lg:grid-cols-12 gap-5">
            {publicPrograms.length > 0 && (
              <GlassCard className="lg:col-span-6 p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
                    <Sparkles className="w-4 h-4" />
                    <span>Program Unggulan</span>
                  </div>
                  <button type="button" onClick={() => navigate('/program')} className="text-xs font-semibold text-[#0284C7] hover:underline">
                    Lihat Semua
                  </button>
                </div>
                <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {publicPrograms.map((prog) => (
                    <div key={prog.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        {prog.logoUrl && (
                          <img
                            src={apiUrl(prog.logoUrl)}
                            alt={`Logo ${prog.name}`}
                            loading="lazy"
                            className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-1 object-contain shrink-0 mt-0.5"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#0284C7]">{prog.bidang}</p>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{prog.name}</h3>
                          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 mt-0.5">
                            {prog.tagline}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(`/program/${prog.slug}`)}
                        className="text-xs font-semibold text-[#0284C7] hover:underline whitespace-nowrap shrink-0 mt-1"
                      >
                        Detail
                      </button>
                    </div>
                  ))}
                </div>
              </GlassCard>
            )}

            <GlassCard className={`${publicPrograms.length > 0 ? 'lg:col-span-6' : 'lg:col-span-12'} p-6 space-y-4`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
                  <Megaphone className="w-4 h-4" />
                  <span>Pengumuman Resmi Publik</span>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">Terverifikasi Sekretariat</span>
              </div>
              {overview?.publicAnnouncements && overview.publicAnnouncements.length > 0 ? (
                <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {overview.publicAnnouncements.slice(0, 3).map((ann) => {
                    const targetSlug = ann.slug || ann.id;
                    return (
                      <article key={ann.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="uppercase tracking-wider font-semibold text-[#0284C7]">{ann.scope}</span>
                          <span className="tabular-nums">{formatTanggalIndonesia(ann.publishedAt)}</span>
                        </div>
                        <a
                          href={`/pengumuman/${encodeURIComponent(targetSlug)}`}
                          onClick={(e) => {
                            e.preventDefault();
                            navigate(`/pengumuman/${encodeURIComponent(targetSlug)}`);
                          }}
                          className="block group mt-0.5"
                        >
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-[#0284C7] transition-colors">
                            {ann.title}
                          </h3>
                        </a>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 line-clamp-2 leading-relaxed">
                          {ann.body}
                        </p>
                        <div className="mt-1.5">
                          <a
                            href={`/pengumuman/${encodeURIComponent(targetSlug)}`}
                            onClick={(e) => {
                              e.preventDefault();
                              navigate(`/pengumuman/${encodeURIComponent(targetSlug)}`);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline"
                          >
                            <span>Baca Selengkapnya</span>
                            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </a>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  Belum ada pengumuman publik terbaru saat ini.
                </p>
              )}
            </GlassCard>
          </section>

          {/* Categorized Partners & Communities Showcase */}
          <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-10 space-y-5">
            {directoryStats && (
              <GlassCard className="p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 border-sky-200/80 dark:border-sky-800/70 bg-sky-50/45 dark:bg-sky-950/20">
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0284C7]">
                    Transparansi Struktur Nasional &amp; Daerah
                  </p>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                    Direktori Kepengurusan Resmi DPBI
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                    <span className="tabular-nums font-semibold text-slate-900 dark:text-white">{directoryStats.activeChaptersCount} provinsi terbentuk</span> ·{' '}
                    <span className="tabular-nums font-semibold text-slate-900 dark:text-white">{directoryStats.publishedNationalCount} jabatan nasional</span> ·{' '}
                    <span className="tabular-nums font-semibold text-slate-900 dark:text-white">{directoryStats.publishedRegionalCount} pengurus wilayah terverifikasi</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/direktori')}
                  className="motion-cta inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold shrink-0 self-start md:self-auto cursor-pointer whitespace-nowrap"
                >
                  <span>Jelajahi Direktori</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </GlassCard>
            )}

            <GlassCard className="p-6 space-y-5">
              {marqueePartners.length > 0 ? (
                <PartnerLogoMarquee
                  items={marqueePartners}
                  onNavigate={navigate}
                  title="Jejaring Mitra Resmi, Komunitas &amp; Kolaborator"
                  subtitle="Organisasi mitra, komunitas budaya pelajar, media partner, dan pendukung terverifikasi."
                />
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0284C7]">
                      Ekosistem Kolaborasi DPBI
                    </p>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      Mitra Resmi &amp; Komunitas Terverifikasi
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                      Institusi pendidikan, komunitas budaya, media, dan dunia usaha dapat bergabung dan berkolaborasi bersama DPBI.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => navigate('/mitra')}
                      className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7] cursor-pointer"
                    >
                      Lihat Direktori Mitra
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/mitra/daftar')}
                      className="px-4 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold cursor-pointer"
                    >
                      Ajukan Kemitraan
                    </button>
                  </div>
                </div>
              )}
            </GlassCard>
          </section>

          {/* Compact Public FAQ Section (CMS-managed faq_public) */}
          {faqItems.length > 0 && (
            <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-12">
              <GlassCard className="p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-[#0284C7]" />
                    <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                      {faqSectionTitle}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/bantuan')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline self-start sm:self-auto"
                  >
                    <span>Pusat Bantuan Lengkap</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {faqItems.map((item, idx) => {
                    const isOpen = openFaqIndex === idx;
                    return (
                      <div key={idx} className="py-3 first:pt-0 last:pb-0">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                          className="w-full flex items-center justify-between gap-4 text-left py-1 font-semibold text-sm text-slate-900 dark:text-white hover:text-[#0284C7] transition-colors"
                        >
                          <span>{item.question}</span>
                          <ChevronDown
                            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                              isOpen ? 'rotate-180 text-[#0284C7]' : ''
                            }`}
                          />
                        </button>
                        {isOpen && (
                          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed pt-1.5 pb-1">
                            {item.answer}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </GlassCard>
            </section>
          )}
        </main>

        <PublicFooter footerCopyright={overview?.cms?.footer_copyright} />
      </div>
    );
  }

  if (mode === 'announcement_detail') {
    const shareUrl =
      typeof window !== 'undefined' ? window.location.href : `/pengumuman/${encodeURIComponent(announcementSlug || '')}`;
    return (
      <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
        <PublicNavbar />
        <PublicPageBanner
          compact
          eyebrow="Warta &amp; Pengumuman Resmi"
          title={announcementDetail?.title || 'Detail Pengumuman Resmi Publik'}
          breadcrumbs={[
            { label: 'Beranda', path: '/' },
            { label: 'Pengumuman Resmi' },
          ]}
          rightSlot={
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard?.writeText(shareUrl);
                  notify('Tautan pengumuman berhasil disalin.', 'success');
                } catch {
                  notify('Salin tautan secara manual dari bilah alamat browser.', 'info');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/80 dark:bg-white/[0.06] hover:border-[#0284C7] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Salin Tautan</span>
            </button>
          }
        />
        <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 pt-6 pb-10 space-y-6 motion-page-enter">
          <div>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Kembali ke Beranda Portal</span>
            </button>
          </div>

          {announcementLoading ? (
            <GlassCard className="p-6 sm:p-8 space-y-4">
              <div className="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="h-8 w-3/4 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="space-y-2 pt-2">
                <div className="h-4 w-full rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-4 w-full rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-4 w-2/3 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              </div>
            </GlassCard>
          ) : announcementError || !announcementDetail ? (
            <GlassCard className="p-6 sm:p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
                <Megaphone className="w-5 h-5" />
              </div>
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                Pengumuman Tidak Tersedia (404)
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                {announcementError || 'Pengumuman publik tidak ditemukan, bersifat internal, atau belum diterbitkan.'}
              </p>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className="px-4 py-2 rounded-lg bg-[#0284C7] text-white text-xs font-semibold"
                >
                  Lihat Beranda Publik
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/program')}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                >
                  Program Unggulan
                </button>
              </div>
            </GlassCard>
          ) : (
            <article>
              <GlassCard className="p-6 sm:p-8 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200/80 dark:border-slate-800 pb-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#0284C7] uppercase tracking-wider">
                      <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Pengumuman Resmi · {announcementDetail.scope}</span>
                    </span>
                    {announcementDetail.provinceName && (
                      <span>· {announcementDetail.provinceName}</span>
                    )}
                    {announcementDetail.priority !== 'normal' && (
                      <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold uppercase">
                        Prioritas {announcementDetail.priority}
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{formatTanggalIndonesia(announcementDetail.publishedAt, true)}</span>
                  </span>
                </div>

                <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white leading-tight">
                  {announcementDetail.title}
                </h1>

                <div className="text-sm sm:text-base text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                  {announcementDetail.body}
                </div>

                <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>Diterbitkan oleh: <strong className="text-slate-800 dark:text-slate-200">{announcementDetail.authorName}</strong></span>
                    {announcementDetail.updatedAt && announcementDetail.updatedAt !== announcementDetail.publishedAt && (
                      <span className="tabular-nums">· Diperbarui: {formatTanggalIndonesia(announcementDetail.updatedAt, true)}</span>
                    )}
                  </div>
                  <span className="font-mono break-all">/pengumuman/{announcementDetail.slug}</span>
                </div>
              </GlassCard>
            </article>
          )}

          {announcementRelated.length > 0 && (
            <GlassCard className="p-6 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Pengumuman Publik Lainnya</h2>
              <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                {announcementRelated.map((rel) => (
                  <a
                    key={rel.id}
                    href={`/pengumuman/${encodeURIComponent(rel.slug)}`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(`/pengumuman/${encodeURIComponent(rel.slug)}`);
                    }}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3 group"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white group-hover:text-[#0284C7] truncate">
                        {rel.title}
                      </p>
                      <p className="text-[11px] text-slate-500 uppercase">
                        {rel.scope} · {formatTanggalIndonesia(rel.publishedAt)}
                      </p>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-[#0284C7] shrink-0" aria-hidden="true" />
                  </a>
                ))}
              </div>
            </GlassCard>
          )}
        </main>
        <PublicFooter footerCopyright={overview?.cms?.footer_copyright} />
      </div>
    );
  }

  // ==================== PORTAL AUTHENTICATION (/login, /admin-access, /forgot-password, /reset-password, /aktivasi-undangan) ====================
  const isAdminAccess = mode === 'admin_access';
  const isSecurityVisual =
    isAdminAccess || Boolean(otpChallenge) || authTab === 'forgot' || authTab === 'reset' || authTab === 'invite';
  const showcaseImage = isSecurityVisual
    ? '/assets/optimized/assets-keamananotp_7609a919.webp'
    : '/assets/optimized/assets-bersama_e0ffac58.webp';
  const showcaseAlt = isSecurityVisual
    ? 'Ilustrasi keamanan verifikasi OTP dan pemulihan akses akun'
    : 'Ilustrasi kolaborasi pengurus dan Duta Pelajar Berbudaya Indonesia';

  const activeRightPanelKey = otpChallenge
    ? 'otp'
    : overview?.bootstrapRequired
    ? 'bootstrap'
    : isAdminAccess
    ? 'admin_access'
    : authTab;

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      {!isAdminAccess && <PublicNavbar />}

      {!isAdminAccess && (overview?.isDemoMode || isDemoMode) && (
        <div className="hidden sm:block bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 px-4 py-1.5 text-center text-xs text-amber-900 dark:text-amber-200">
          <strong>Mode Simulasi Aktif</strong> — Lingkungan uji peran, RBAC, dan verifikasi OTP terisolasi.
        </div>
      )}

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-5 motion-page-enter flex flex-col justify-center">
        <div className="glass-surface rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[520px]">
          {/* Left Institutional Showcase Panel */}
          <div className="relative overflow-hidden lg:col-span-5 bg-[#F8FAFC] dark:bg-white/[0.04] border-b lg:border-b-0 lg:border-r border-slate-900/[0.08] dark:border-white/[0.10] text-[#0F172A] dark:text-[#F8FAFC] px-5 pt-5 pb-0 sm:px-7 sm:pt-6 lg:px-8 lg:pt-8 lg:pb-0 flex flex-col justify-between">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-14 -bottom-16 w-72 h-72 rounded-full bg-[#0284C7]/[0.07] dark:bg-sky-400/[0.08]"
            />

            <div className="relative z-10 flex items-end justify-between gap-3 lg:block lg:space-y-3">
              <div className="pb-3.5 lg:pb-0 space-y-1.5 lg:space-y-2.5 min-w-0">
                {!isAdminAccess ? (
                  <button
                    type="button"
                    onClick={() => navigate('/')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] dark:text-sky-400 hover:underline transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Beranda Publik</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] dark:text-sky-400">
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    <span>Portal Administrasi Terbatas</span>
                  </span>
                )}
                <h1 className="font-display text-xl sm:text-2xl lg:text-[28px] font-bold leading-[1.15] [text-wrap:balance]">
                  {otpChallenge
                    ? 'Verifikasi OTP'
                    : isAdminAccess
                    ? 'Akses Super Admin'
                    : authTab === 'invite'
                    ? 'Aktivasi Undangan'
                    : authTab === 'forgot'
                    ? 'Lupa Kata Sandi'
                    : authTab === 'reset'
                    ? 'Atur Ulang Sandi'
                    : 'Selamat Datang!'}
                </h1>
                <p className="text-xs sm:text-sm text-[#475569] dark:text-[#CBD5E1] leading-snug max-w-xs">
                  {otpChallenge
                    ? 'Masukkan 6 digit kode verifikasi yang dikirim ke email terdaftar Anda.'
                    : isAdminAccess
                    ? 'Jalur masuk khusus pengelola utama Super Admin dengan proteksi berlapis dan dukungan perangkat tepercaya.'
                    : isSecurityVisual
                    ? 'Verifikasi satu kali pakai menjaga keamanan akun pengurus dan duta.'
                    : 'Masuk ke ruang kerja terpadu SATU DPBI sesuai kewenangan peran Anda.'}
                </p>
              </div>

              {/* Compact Bottom-Flush Mobile Character (< lg) */}
              <img
                src={showcaseImage}
                alt={showcaseAlt}
                referrerPolicy="no-referrer"
                className="lg:hidden block h-24 sm:h-28 w-auto max-w-[124px] sm:max-w-[144px] object-contain object-bottom -mb-0.5 drop-shadow-md shrink-0 pointer-events-none select-none"
              />
            </div>

            {/* Large Desktop Bottom-Flush Character (>= lg) */}
            <div className="relative z-10 hidden lg:flex flex-col items-center justify-end pt-4 pb-0 flex-1">
              <AnimatePresence mode="wait">
                <motion.img
                  key={showcaseImage}
                  src={showcaseImage}
                  alt={showcaseAlt}
                  referrerPolicy="no-referrer"
                  initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 12, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
                  transition={{ duration: 0.24, ease: DPBI_EASE }}
                  className="block w-full max-w-[330px] h-[270px] xl:h-[300px] object-contain object-bottom -mb-0.5 drop-shadow-xl motion-char-float pointer-events-none select-none"
                />
              </AnimatePresence>
            </div>
          </div>

          {/* Right Panel — Uncluttered Clean Form Area (no duplicate top logo banner inside card) */}
          <div className="lg:col-span-7 p-5 sm:p-8 lg:p-10 flex flex-col justify-center">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeRightPanelKey}
                initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: DPBI_EASE }}
              >
                {overview?.bootstrapRequired ? (
                  <form onSubmit={handleBootstrap} className="space-y-4">
                    <div>
                      <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                        Inisialisasi Super Admin Pertama
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                        Buat akun pengelola utama sebelum portal digunakan oleh tim nasional.
                      </p>
                    </div>
                    <div>
                      <label htmlFor="bs-name" className="block text-xs font-semibold mb-1.5">Nama Lengkap</label>
                      <input
                        id="bs-name"
                        type="text"
                        required
                        value={bootstrapName}
                        onChange={(e) => setBootstrapName(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="bs-email" className="block text-xs font-semibold mb-1.5">Email Resmi</label>
                      <input
                        id="bs-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="bs-pass" className="block text-xs font-semibold mb-1.5">Kata Sandi (Min. 10 Karakter)</label>
                      <input
                        id="bs-pass"
                        type="password"
                        required
                        minLength={10}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    {error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
                    <button
                      type="submit"
                      disabled={submitting}
                      className="motion-cta w-full py-3 px-4 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold"
                    >
                      {submitting ? 'Memproses...' : 'Buat Akun Super Admin'}
                    </button>
                  </form>
                ) : otpChallenge ? (
                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-[#0284C7] flex items-center gap-1.5">
                          <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Otentikasi 2 Langkah</span>
                        </p>
                        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-0.5">
                          Masukkan Kode OTP 6 Digit
                        </h2>
                        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                          Dikirim ke <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{otpChallenge.maskedEmail}</span>
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                          <Clock className="w-3.5 h-3.5 text-[#0284C7]" aria-hidden="true" />
                          {otpRemainingSec > 0 ? formatCountdownSeconds(otpRemainingSec) : 'Kedaluwarsa'}
                        </span>
                      </div>
                    </div>

                    {/* Honest Delivery Status Notice */}
                    <div className="rounded-xl bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 px-3.5 py-2.5 text-xs text-sky-900 dark:text-sky-200 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#0284C7] shrink-0" aria-hidden="true" />
                      <span>
                        {otpChallenge.deliveryStatus === 'diterima_server_email'
                          ? 'Kode OTP telah diterima server email pengiriman.'
                          : 'Kode OTP tercatat di antrean internal portal (mode evaluasi).'}
                      </span>
                    </div>

                    {/* Demo Sandbox OTP Preview (rendered ONLY if returned by backend in Demo Mode) */}
                    {otpChallenge.sandboxOtpPreview && (
                      <div className="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
                        <span>
                          Kode Simulasi: <strong className="font-mono text-sm tracking-widest">{otpChallenge.sandboxOtpPreview}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setOtpCode(otpChallenge.sandboxOtpPreview || '')}
                          className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0"
                        >
                          Isi Otomatis
                        </button>
                      </div>
                    )}

                    <div>
                      <label htmlFor="otp-code-input" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Kode Verifikasi 6 Digit
                      </label>
                      <input
                        id="otp-code-input"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="[0-9]*"
                        maxLength={6}
                        required
                        autoFocus
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        onPaste={(e) => {
                          const pasted = e.clipboardData?.getData('text') || '';
                          const digits = pasted.replace(/\D/g, '').slice(0, 6);
                          if (digits) {
                            e.preventDefault();
                            setOtpCode(digits);
                          }
                        }}
                        placeholder="000000"
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-center font-mono text-2xl font-bold tracking-[0.45em] text-slate-900 dark:text-white"
                      />
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
                        Anda dapat beralih ke aplikasi email lalu kembali ke halaman ini—sesi OTP tetap tersimpan dengan aman selama masa berlaku.
                      </p>
                    </div>

                    {otpRemainingSec === 0 && (
                      <div role="alert" className="rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                        Sesi OTP telah berakhir. Klik tombol <strong>Kirim Ulang Kode</strong> atau <strong>Masuk Ulang</strong> di bawah untuk mendapatkan kode baru.
                      </div>
                    )}

                    {otpChallenge.allowTrustDevice && (
                      <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/60 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={trustThisDevice}
                          onChange={(e) => setTrustThisDevice(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300 text-[#0284C7] focus:ring-[#0284C7]"
                        />
                        <span>
                          <strong className="font-semibold text-slate-900 dark:text-white block">
                            Percayai perangkat ini selama 30 hari
                          </strong>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Masuk berikutnya sebagai Super Admin dari browser ini akan melewati kode OTP (dapat dicabut kapan saja di Pengaturan).
                          </span>
                        </span>
                      </label>
                    )}

                    {error && (
                      <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                        {error}
                      </div>
                    )}
                    {infoMsg && (
                      <div className="rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 px-3.5 py-2.5 text-xs text-sky-800 dark:text-sky-200">
                        {infoMsg}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting || otpRemainingSec === 0 || otpCode.length !== 6}
                      className="motion-cta w-full inline-flex items-center justify-center gap-2 py-3 px-4 min-h-[44px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold disabled:opacity-50"
                    >
                      <span>{submitting ? 'Memverifikasi OTP...' : 'Verifikasi & Masuk'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setOtpChallenge(null);
                          setOtpCode('');
                          setTrustThisDevice(false);
                          setError(null);
                          setInfoMsg(null);
                          apiDelete('/api/auth/otp-challenge').catch(() => {});
                        }}
                        className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Ganti Akun</span>
                      </button>
                      <button
                        type="button"
                        disabled={submitting || resendCooldown > 0}
                        onClick={handleResendOtp}
                        className="inline-flex items-center gap-1.5 font-semibold text-[#0284C7] hover:underline disabled:opacity-50 disabled:no-underline"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>
                          {resendCooldown > 0 ? `Kirim Ulang (${resendCooldown}d)` : 'Kirim Ulang Kode OTP'}
                        </span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-5">
                    {!isAdminAccess && authTab !== 'reset' && (
                      <div className="grid grid-cols-3 border-b border-slate-200 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => navigate('/login')}
                          className={`px-2 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors whitespace-nowrap text-center cursor-pointer ${
                            authTab === 'login'
                              ? 'border-[#0284C7] text-[#0284C7] dark:border-sky-400 dark:text-sky-300'
                              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          Masuk
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate('/forgot-password')}
                          className={`px-2 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors whitespace-nowrap text-center cursor-pointer ${
                            authTab === 'forgot'
                              ? 'border-[#0284C7] text-[#0284C7] dark:border-sky-400 dark:text-sky-300'
                              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          Lupa Sandi
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate('/aktivasi-undangan')}
                          className={`px-2 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors whitespace-nowrap text-center cursor-pointer ${
                            authTab === 'invite'
                              ? 'border-[#0284C7] text-[#0284C7] dark:border-sky-400 dark:text-sky-300'
                              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          Aktivasi
                        </button>
                      </div>
                    )}

                    {(authTab === 'login' || isAdminAccess) && (
                      <form onSubmit={handleLogin} className="space-y-4">
                        {!isAdminAccess && (
                          <div className="grid grid-cols-2 p-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/70 gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setLoginMode('internal');
                                setError(null);
                                setPartnerStatusNotice(null);
                              }}
                              className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                                loginMode === 'internal'
                                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                                  : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              Masuk Portal Internal
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setLoginMode('partner');
                                setError(null);
                                setPartnerStatusNotice(null);
                              }}
                              className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                                loginMode === 'partner'
                                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                                  : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              Masuk Mitra Resmi
                            </button>
                          </div>
                        )}
                        {pendingRedirectPath && !isAdminAccess && (
                          <div className="rounded-xl bg-sky-50/90 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 px-3.5 py-2.5 text-xs text-sky-900 dark:text-sky-200">
                            {pendingRedirectPath.startsWith('/share/dokumen/')
                              ? 'Masuk terlebih dahulu untuk membuka dokumen berbagi terverifikasi.'
                              : 'Masuk terlebih dahulu untuk melanjutkan ke halaman yang Anda tuju.'}
                          </div>
                        )}
                        <div className="space-y-1">
                          {isAdminAccess && (
                            <p className="text-[11px] font-bold uppercase tracking-wider text-[#0284C7] flex items-center gap-1.5">
                              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Akses Khusus Super Admin</span>
                            </p>
                          )}
                          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                            {isAdminAccess
                              ? 'Masuk Pengelola Utama'
                              : loginMode === 'partner'
                              ? 'Masuk Portal Mitra Resmi'
                              : 'Masuk ke SATU DPBI'}
                          </h2>
                          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                            {isAdminAccess
                              ? 'Hanya akun dengan peran Super Admin yang diizinkan masuk melalui jalur ini.'
                              : loginMode === 'partner'
                              ? 'Khusus organisasi/institusi mitra eksternal yang sudah terverifikasi oleh Sekretariat Nasional.'
                              : 'Gunakan email resmi dan kata sandi akun internal Anda.'}
                          </p>
                        </div>
                        <div>
                          <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                            Email
                          </label>
                          <div className="relative">
                            <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                            <input
                              id="login-email"
                              type="email"
                              required
                              autoComplete="email"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder={loginMode === 'partner' ? 'kemitraan@institusi.ac.id' : 'nama@dpbi.or.id'}
                              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-10 pr-3.5 py-2.5 text-sm"
                            />
                          </div>
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Kata Sandi
                            </label>
                            {!isAdminAccess && (
                              <button
                                type="button"
                                onClick={() => navigate(loginMode === 'partner' ? '/mitra/lupa-sandi' : '/forgot-password')}
                                className="text-xs font-medium text-[#0284C7] hover:underline"
                              >
                                Lupa kata sandi?
                              </button>
                            )}
                          </div>
                          <div className="relative">
                            <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                            <input
                              id="login-password"
                              type={showPassword ? 'text' : 'password'}
                              required
                              autoComplete="current-password"
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder="Masukkan kata sandi"
                              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-10 pr-10 py-2.5 text-sm"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword((v) => !v)}
                              aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>

                        {partnerStatusNotice && (
                          <div role="alert" className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/50 p-3.5 text-xs space-y-2">
                            <p className="font-bold text-amber-900 dark:text-amber-200">{partnerStatusNotice.message}</p>
                            {partnerStatusNotice.registrationCode && (
                              <p className="font-mono text-amber-800 dark:text-amber-300">
                                Kode Registrasi: <strong>{partnerStatusNotice.registrationCode}</strong>
                              </p>
                            )}
                            {partnerStatusNotice.revisionNote && (
                              <p className="text-slate-700 dark:text-slate-200">
                                Catatan Revisi: {partnerStatusNotice.revisionNote}
                              </p>
                            )}
                            {partnerStatusNotice.suspensionReason && (
                              <p className="text-rose-700 dark:text-rose-300">
                                Keterangan: {partnerStatusNotice.suspensionReason}
                              </p>
                            )}
                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() =>
                                  navigate(
                                    partnerStatusNotice.registrationCode
                                      ? `/mitra/daftar?code=${encodeURIComponent(partnerStatusNotice.registrationCode)}`
                                      : '/mitra/daftar'
                                  )
                                }
                                className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                              >
                                Cek Status / Ajukan Revisi Mitra
                              </button>
                            </div>
                          </div>
                        )}

                        {error && (
                          <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                            {error}
                          </div>
                        )}
                        {infoMsg && (
                          <div className="rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 px-3.5 py-2.5 text-xs text-sky-800 dark:text-sky-200 break-all">
                            {infoMsg}
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={submitting}
                          className="motion-cta w-full inline-flex items-center justify-center gap-2 py-3 px-4 min-h-[44px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold disabled:opacity-50"
                        >
                          <span>
                            {submitting
                              ? 'Memproses...'
                              : isAdminAccess
                              ? 'Verifikasi Super Admin'
                              : loginMode === 'partner'
                              ? 'Masuk Dashboard Mitra Resmi'
                              : 'Masuk ke Portal'}
                          </span>
                          <ArrowRight className="w-4 h-4" />
                        </button>

                        {!isAdminAccess && loginMode === 'partner' && (
                          <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 pt-1">
                            Institusi belum terdaftar?{' '}
                            <button
                              type="button"
                              onClick={() => navigate('/mitra/daftar')}
                              className="text-[#0284C7] font-semibold hover:underline"
                            >
                              Daftar Kemitraan Baru (4 Tahap)
                            </button>
                          </p>
                        )}
                      </form>
                    )}

                    {!isAdminAccess && authTab === 'forgot' && (
                      forgotSubmitted ? (
                        <div className="space-y-4">
                          <div className="rounded-2xl bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-4 space-y-2">
                            <div className="flex items-center gap-2 text-sky-900 dark:text-sky-100 font-bold text-sm">
                              <CheckCircle2 className="w-4 h-4 text-[#0284C7] shrink-0" />
                              <span>Permintaan Reset Kata Sandi Diproses</span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                              {forgotMessage || 'Jika email terdaftar dan aktif, tautan atur ulang kata sandi telah dikirimkan dan berlaku selama 30 menit.'}
                            </p>
                          </div>

                          {demoResetToken && (
                            <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-4 space-y-2.5 text-xs">
                              <p className="font-semibold text-amber-900 dark:text-amber-200">
                                Pratinjau Mode Simulasi (Email di Antrean Portal)
                              </p>
                              <p className="text-amber-800 dark:text-amber-300">
                                Karena lingkungan ini berjalan dalam mode simulasi tanpa server SMTP eksternal, gunakan tombol di bawah untuk langsung membuka halaman atur ulang kata sandi:
                              </p>
                              <button
                                type="button"
                                onClick={() => navigate(`/reset-password?token=${encodeURIComponent(demoResetToken)}`)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold"
                              >
                                <span>Buka Halaman Reset Kata Sandi</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}

                          {error && (
                            <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                              {error}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
                            <button
                              type="button"
                              onClick={() => navigate('/login')}
                              className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200 hover:text-[#0284C7]"
                            >
                              <ArrowLeft className="w-3.5 h-3.5" />
                              <span>Kembali ke Halaman Masuk</span>
                            </button>
                            <button
                              type="button"
                              disabled={submitting || forgotCooldown > 0}
                              onClick={() => handleResetRequest()}
                              className="inline-flex items-center gap-1.5 font-semibold text-[#0284C7] hover:underline disabled:opacity-50 disabled:no-underline"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>
                                {forgotCooldown > 0 ? `Kirim Ulang (${forgotCooldown}d)` : 'Kirim Ulang Tautan Reset'}
                              </span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <form onSubmit={handleResetRequest} className="space-y-4">
                          <div>
                            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                              Lupa Kata Sandi
                            </h2>
                            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                              Masukkan alamat email resmi akun Anda. Kami akan mengirimkan tautan satu kali pakai yang berlaku selama 30 menit.
                            </p>
                          </div>
                          <div>
                            <label htmlFor="forgot-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                              Email Terdaftar
                            </label>
                            <div className="relative">
                              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                              <input
                                id="forgot-email"
                                type="email"
                                required
                                autoComplete="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                placeholder="nama@dpbi.or.id"
                                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-10 pr-3.5 py-2.5 text-sm"
                              />
                            </div>
                          </div>

                          {error && (
                            <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                              {error}
                            </div>
                          )}

                          <button
                            type="submit"
                            disabled={submitting}
                            className="motion-cta w-full inline-flex items-center justify-center gap-2 py-3 px-4 min-h-[44px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold disabled:opacity-50"
                          >
                            <span>{submitting ? 'Mengirim Tautan...' : 'Kirim Tautan Reset'}</span>
                            <ArrowRight className="w-4 h-4" />
                          </button>

                          <div className="pt-1 text-center">
                            <button
                              type="button"
                              onClick={() => navigate('/login')}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0284C7]"
                            >
                              <ArrowLeft className="w-3.5 h-3.5" />
                              <span>Kembali ke Halaman Masuk</span>
                            </button>
                          </div>
                        </form>
                      )
                    )}

                    {!isAdminAccess && authTab === 'reset' && (
                      resetSuccess ? (
                        <div className="space-y-4">
                          <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-4 space-y-2">
                            <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-200 font-bold text-sm">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              <span>Kata Sandi Berhasil Diperbarui</span>
                            </div>
                            <p className="text-xs text-emerald-800 dark:text-emerald-300 leading-relaxed">
                              {infoMsg || 'Kata sandi baru telah aktif dan seluruh sesi login lama Anda sudah dicabut demi keamanan akun.'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate('/login')}
                            className="motion-cta w-full inline-flex items-center justify-center gap-2 py-3 px-4 min-h-[44px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold"
                          >
                            <span>Masuk ke Portal</span>
                            <ArrowRight className="w-4 h-4" />
                          </button>
                        </div>
                      ) : resetValidation === 'checking' ? (
                        <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
                          <RefreshCw className="w-6 h-6 text-[#0284C7] animate-spin" />
                          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                            Memeriksa validitas tautan reset kata sandi...
                          </p>
                        </div>
                      ) : resetValidation === 'invalid' ? (
                        <div className="space-y-4">
                          <div role="alert" className="rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-4 space-y-1.5">
                            <p className="font-bold text-sm text-rose-800 dark:text-rose-200">
                              Tautan Reset Tidak Valid atau Kedaluwarsa
                            </p>
                            <p className="text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                              {resetValidationError || 'Token reset hanya berlaku satu kali selama 30 menit.'}
                            </p>
                          </div>

                          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3.5 space-y-2">
                            <label htmlFor="manual-reset-token" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                              Punya kode token manual? Tempel di sini untuk memeriksa:
                            </label>
                            <div className="flex gap-2">
                              <input
                                id="manual-reset-token"
                                type="text"
                                value={token}
                                onChange={(e) => setToken(e.target.value)}
                                placeholder="Tempel token reset..."
                                className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                              />
                              <button
                                type="button"
                                disabled={!token.trim()}
                                onClick={() => validateResetToken(token)}
                                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7] disabled:opacity-50"
                              >
                                Cek Token
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2.5">
                            <button
                              type="button"
                              onClick={() => navigate('/forgot-password')}
                              className="flex-1 py-2.5 px-4 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
                            >
                              Minta Tautan Reset Baru
                            </button>
                            <button
                              type="button"
                              onClick={() => navigate('/login')}
                              className="py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                            >
                              Kembali ke Masuk
                            </button>
                          </div>
                        </div>
                      ) : (
                        <form onSubmit={handleCompleteReset} className="space-y-4">
                          <div>
                            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                              Buat Kata Sandi Baru
                            </h2>
                            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                              Tautan valid. Buat kata sandi baru minimal 8 karakter untuk mengamankan akun Anda.
                            </p>
                          </div>

                          <div>
                            <label htmlFor="reset-newpass" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                              Kata Sandi Baru (Min. 8 Karakter)
                            </label>
                            <div className="relative">
                              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                              <input
                                id="reset-newpass"
                                type={showNewPassword ? 'text' : 'password'}
                                required
                                minLength={8}
                                autoComplete="new-password"
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                                placeholder="Minimal 8 karakter"
                                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-10 pr-10 py-2.5 text-sm"
                              />
                              <button
                                type="button"
                                onClick={() => setShowNewPassword((v) => !v)}
                                aria-label={showNewPassword ? 'Sembunyikan kata sandi baru' : 'Lihat kata sandi baru'}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                              >
                                {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                              </button>
                            </div>
                          </div>

                          <div>
                            <label htmlFor="reset-confirmpass" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                              Konfirmasi Kata Sandi Baru
                            </label>
                            <div className="relative">
                              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                              <input
                                id="reset-confirmpass"
                                type={showConfirmPassword ? 'text' : 'password'}
                                required
                                minLength={8}
                                autoComplete="new-password"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                placeholder="Ketik ulang kata sandi baru"
                                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-10 pr-10 py-2.5 text-sm"
                              />
                              <button
                                type="button"
                                onClick={() => setShowConfirmPassword((v) => !v)}
                                aria-label={showConfirmPassword ? 'Sembunyikan konfirmasi kata sandi' : 'Lihat konfirmasi kata sandi'}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                              >
                                {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                              </button>
                            </div>
                            {confirmPassword && newPassword !== confirmPassword && (
                              <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                                Konfirmasi kata sandi belum cocok.
                              </p>
                            )}
                          </div>

                          {error && (
                            <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                              {error}
                            </div>
                          )}

                          <button
                            type="submit"
                            disabled={
                              submitting ||
                              newPassword.trim().length < 8 ||
                              newPassword !== confirmPassword
                            }
                            className="motion-cta w-full inline-flex items-center justify-center gap-2 py-3 px-4 min-h-[44px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold disabled:opacity-50"
                          >
                            <span>{submitting ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'}</span>
                            <ArrowRight className="w-4 h-4" />
                          </button>
                        </form>
                      )
                    )}

                    {!isAdminAccess && authTab === 'invite' && (
                      <form onSubmit={handleAcceptInvite} className="space-y-3">
                        <div>
                          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">Verifikasi Undangan Akun</h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            Masukkan token undangan satu kali pakai yang dikirimkan kepada Anda.
                          </p>
                        </div>
                        <div>
                          <label htmlFor="inv-token" className="block text-xs font-semibold mb-1">Token Undangan</label>
                          <div className="flex gap-2">
                            <input
                              id="inv-token"
                              type="text"
                              required
                              value={token}
                              onChange={(e) => setToken(e.target.value)}
                              placeholder="Tempel token undangan..."
                              className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => handleVerifyInvitationToken()}
                              disabled={verifyingInvite || !token.trim()}
                              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7] shrink-0"
                            >
                              {verifyingInvite ? 'Mengecek...' : 'Cek Token'}
                            </button>
                          </div>
                        </div>

                        {invitePreview && (
                          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-3 text-xs space-y-1">
                            <p className="font-bold text-emerald-900 dark:text-emerald-200">
                              Undangan Terverifikasi: {invitePreview.fullName}
                            </p>
                            <p className="text-emerald-800 dark:text-emerald-300">
                              Email: <span className="font-mono">{invitePreview.emailMasked}</span> · Peran: {invitePreview.roleLabel} · {invitePreview.provinceName}
                            </p>
                          </div>
                        )}

                        <div>
                          <label htmlFor="inv-pass" className="block text-xs font-semibold mb-1">Kata Sandi Pribadi (Min. 8 Karakter)</label>
                          <input
                            id="inv-pass"
                            type="password"
                            required
                            minLength={8}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm"
                          />
                        </div>
                        {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
                        {infoMsg && <p className="text-xs text-sky-700">{infoMsg}</p>}
                        <button
                          type="submit"
                          disabled={submitting}
                          className="w-full py-2.5 rounded-xl bg-[#0284C7] text-white text-xs font-semibold"
                        >
                          Aktifkan Akun Resmi
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>

        {/* Demo Mode Role Quick Switcher — strictly ONLY on standard auth portal when IS_DEMO_MODE active (NEVER on /admin-access) */}
        {!isAdminAccess && overview?.isDemoMode && overview.demoAccounts.length > 0 && (
          <GlassCard className="p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                  Akses Cepat Simulasi Peran (Khusus Demo Mode)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Masuk cepat sebagai peran uji tanpa mengubah alur login pengguna resmi.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDemoExpanded((v) => !v)}
                className="text-xs font-semibold text-[#0284C7] hover:underline shrink-0"
              >
                {demoExpanded ? 'Sembunyikan' : 'Tampilkan'}
              </button>
            </div>
            {demoExpanded && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 mt-3">
                {overview.demoAccounts.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    disabled={submitting}
                    onClick={() => handleDemoSwitch(acc.email)}
                    className="text-left px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 hover:border-[#0284C7] hover:bg-sky-50/60 dark:hover:bg-slate-800 transition-colors"
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {acc.roleLabel}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {acc.bidang || acc.provinceName || acc.fullName.replace(' (Simulasi)', '')}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </GlassCard>
        )}
      </main>

      {!isAdminAccess && <PublicFooter footerCopyright={overview?.cms?.footer_copyright} />}
    </div>
  );
}
