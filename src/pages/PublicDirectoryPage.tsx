import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Building2,
  CheckCircle2,
  Compass,
  MapPin,
  Newspaper,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import { apiGet, apiUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { getProvinceLogoUrl } from '../lib/provinces';
import { formatTanggalIndonesia } from '../lib/rbac';
import { PublicFooter, PublicHeader } from '../components/public/PublicChrome';
import { EmptyState, GlassCard, LoadingSkeleton } from '../components/ui';

interface NationalPositionItem {
  id: string;
  title: string;
  bidang: string;
  level: string;
  tier: 'founder' | 'co_founder' | 'pengurus_nasional' | 'sekretariat_nasional' | 'bidang';
  governanceLayer?: 'yayasan_pembina' | 'operasional';
  category: string;
  isVacant: boolean;
  holderName: string | null;
  termLabel: string;
  bioShort: string;
  photoUrl: string | null;
}

interface RegionalMemberItem {
  id: string;
  slug?: string;
  provinceCode?: string;
  provinceSlug?: string;
  provinceName?: string;
  island?: string;
  fullName: string;
  positionTitle: string;
  positionRole: string;
  bidang: string;
  termLabel: string;
  shortBio: string;
  photoUrl: string | null;
}

interface ChapterSummaryItem {
  provinceCode: string;
  slug: string;
  provinceName: string;
  island: string;
  status: 'aktif' | 'pengajuan' | 'belum_terbentuk';
  statusLabel: string;
  termLabel: string;
  coordinatorName: string | null;
  publishedMembersCount: number;
}

interface DirectoryOverviewResponse {
  stats: {
    totalProvinces: number;
    activeChaptersCount: number;
    unformedChaptersCount: number;
    publishedNationalCount: number;
    publishedRegionalCount: number;
  };
  leadership: {
    founders: NationalPositionItem[];
    executives: NationalPositionItem[];
    bidang: NationalPositionItem[];
  };
  nationalPositions: NationalPositionItem[];
  regionalMembers: RegionalMemberItem[];
  chapters: ChapterSummaryItem[];
}

interface ProvinceDirectoryResponse {
  province: {
    code: string;
    slug: string;
    name: string;
    island: string;
    status: 'aktif' | 'pengajuan' | 'belum_terbentuk';
    statusLabel: string;
    termLabel: string;
    publishedMembersCount: number;
    approvedActivitiesCount: number;
  };
  coordinator: RegionalMemberItem | null;
  board: RegionalMemberItem[];
  positionHierarchy: Array<{
    role: string;
    label: string;
    members: RegionalMemberItem[];
  }>;
  programs: Array<{ id: string; slug: string; name: string; bidang: string }>;
  recentNews: Array<{ id: string; slug: string; title: string; excerpt: string; category: string; published_at: string }>;
}

function PortraitMedia({
  photoUrl,
  name,
  subtitle,
}: {
  photoUrl: string | null;
  name: string;
  subtitle?: string;
}) {
  const [imgError, setImgError] = useState(false);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'DP';

  return (
    <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-[#F8FAFC] dark:bg-white/[0.05]">
      {photoUrl && !imgError ? (
        <img
          src={apiUrl(photoUrl)}
          alt={`Foto formal ${name}${subtitle ? ` — ${subtitle}` : ''}`}
          loading="lazy"
          decoding="async"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover object-top"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center text-[#0F172A] dark:text-[#F8FAFC]">
          <div className="w-16 h-16 rounded-2xl bg-[#0284C7]/10 dark:bg-sky-400/15 border border-[#0284C7]/20 dark:border-sky-400/25 flex items-center justify-center font-display text-xl font-extrabold tracking-tight text-[#0284C7] dark:text-sky-300">
            {initials}
          </div>
          <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8] mt-2.5">Pas Foto Resmi</p>
        </div>
      )}
    </div>
  );
}

function NationalLeadershipCard({ item }: { item: NationalPositionItem }) {
  const displayName = item.holderName || item.title;
  return (
    <GlassCard className="p-4 flex flex-col gap-3.5 motion-card h-full">
      <PortraitMedia photoUrl={item.photoUrl} name={displayName} subtitle={item.title} />
      <div className="space-y-1.5 flex-1 flex flex-col justify-between">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0284C7] dark:text-sky-400">
            {item.title}
          </p>
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white leading-snug">
            {displayName}
          </h3>
          {item.bidang && item.bidang !== item.title && (
            <p className="text-xs text-slate-500 dark:text-slate-400">{item.bidang}</p>
          )}
          {item.bioShort && (
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3 pt-1">
              {item.bioShort}
            </p>
          )}
        </div>
        <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>Masa Bakti {item.termLabel || '2026–2027'}</span>
          <span className="font-semibold text-emerald-700 dark:text-emerald-400">Aktif</span>
        </div>
      </div>
    </GlassCard>
  );
}

function RegionalBoardCard({
  member,
  onSelectProvince,
}: {
  member: RegionalMemberItem;
  onSelectProvince?: (provinceSlug: string) => void;
}) {
  return (
    <GlassCard className="p-4 flex flex-col gap-3.5 motion-card h-full">
      <PortraitMedia
        photoUrl={member.photoUrl}
        name={member.fullName}
        subtitle={member.positionTitle}
      />
      <div className="space-y-1.5 flex-1 flex flex-col justify-between">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0284C7] dark:text-sky-400">
            {member.positionTitle}
          </p>
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white leading-snug">
            {member.fullName}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">{member.bidang}</p>
          {member.shortBio && (
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3 pt-1">
              {member.shortBio}
            </p>
          )}
        </div>
        <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          {member.provinceName && member.provinceSlug && onSelectProvince ? (
            <button
              type="button"
              onClick={() => onSelectProvince(member.provinceSlug!)}
              className="font-semibold text-[#0284C7] hover:underline truncate cursor-pointer"
            >
              {member.provinceName}
            </button>
          ) : (
            <span>Masa Bakti {member.termLabel || '2026–2027'}</span>
          )}
          <span className="font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
            Sah Nasional
          </span>
        </div>
      </div>
    </GlassCard>
  );
}

export function PublicDirectoryPage({ provinceSlug }: { provinceSlug?: string }) {
  const { navigate } = useAuth();
  const [cmsFooter, setCmsFooter] = useState<{ title: string; body: string } | null>(null);

  // National & all-provinces view state
  const [directoryData, setDirectoryData] = useState<DirectoryOverviewResponse | null>(null);
  const [loadingList, setLoadingList] = useState(!provinceSlug);
  const [searchQuery, setSearchQuery] = useState('');
  const [provinceFilter, setProvinceFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [chapterStatusFilter, setChapterStatusFilter] = useState<'all' | 'aktif' | 'belum_terbentuk'>('all');

  // Province detail view state
  const [provinceData, setProvinceData] = useState<ProvinceDirectoryResponse | null>(null);
  const [loadingProvince, setLoadingProvince] = useState(Boolean(provinceSlug));
  const [provinceError, setProvinceError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ cms?: Record<string, { title: string; body: string }> }>('/api/public/overview', true)
      .then((res) => {
        if (res.cms?.footer_copyright) setCmsFooter(res.cms.footer_copyright);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (provinceSlug) {
      setLoadingProvince(true);
      setProvinceError(null);
      apiGet<ProvinceDirectoryResponse>(`/api/public/directory/${encodeURIComponent(provinceSlug)}`, true)
        .then((res) => {
          setProvinceData(res);
          if (res.province?.name) {
            document.title = `Direktori ${res.province.name} — SATU DPBI`;
          }
        })
        .catch((err) => {
          setProvinceData(null);
          setProvinceError(err instanceof Error ? err.message : 'Direktori provinsi tidak ditemukan.');
        })
        .finally(() => setLoadingProvince(false));
      return;
    }

    setLoadingList(true);
    document.title = 'Direktori Kepengurusan Nasional & 38 Provinsi — SATU DPBI';
    apiGet<DirectoryOverviewResponse>('/api/public/directory', true)
      .then((res) => setDirectoryData(res))
      .catch(() => setDirectoryData(null))
      .finally(() => setLoadingList(false));
  }, [provinceSlug]);

  const filteredChapters = useMemo(() => {
    const list = directoryData?.chapters || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((ch) => {
      if (chapterStatusFilter === 'aktif' && ch.status !== 'aktif') return false;
      if (chapterStatusFilter === 'belum_terbentuk' && ch.status === 'aktif') return false;
      if (provinceFilter !== 'all' && ch.provinceCode !== provinceFilter) return false;
      if (!q) return true;
      return (
        ch.provinceName.toLowerCase().includes(q) ||
        ch.island.toLowerCase().includes(q) ||
        (ch.coordinatorName || '').toLowerCase().includes(q)
      );
    });
  }, [directoryData?.chapters, chapterStatusFilter, provinceFilter, searchQuery]);

  const filteredRegionalMembers = useMemo(() => {
    const list = directoryData?.regionalMembers || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((m) => {
      if (provinceFilter !== 'all' && m.provinceCode !== provinceFilter) return false;
      if (roleFilter !== 'all' && m.positionRole !== roleFilter) return false;
      if (!q) return true;
      return (
        m.fullName.toLowerCase().includes(q) ||
        m.positionTitle.toLowerCase().includes(q) ||
        m.bidang.toLowerCase().includes(q) ||
        (m.provinceName || '').toLowerCase().includes(q)
      );
    });
  }, [directoryData?.regionalMembers, provinceFilter, roleFilter, searchQuery]);

  const filteredNational = useMemo(() => {
    const list = directoryData?.nationalPositions || [];
    const q = searchQuery.trim().toLowerCase();
    const byQuery = list.filter((p) => {
      if (p.isVacant || !p.holderName) return false;
      if (!q) return true;
      return (
        (p.holderName || '').toLowerCase().includes(q) ||
        p.title.toLowerCase().includes(q) ||
        p.bidang.toLowerCase().includes(q)
      );
    });
    const naungan = byQuery.filter((p) => p.governanceLayer === 'yayasan_pembina');
    const operasional = byQuery.filter((p) => p.governanceLayer !== 'yayasan_pembina');
    return {
      naungan,
      founders: operasional.filter((p) => p.tier === 'founder' || p.tier === 'co_founder'),
      executives: operasional.filter((p) => p.tier === 'pengurus_nasional' || p.tier === 'sekretariat_nasional'),
      bidang: operasional.filter((p) => p.tier === 'bidang'),
    };
  }, [directoryData?.nationalPositions, searchQuery]);

  // ==================== PROVINCE DETAIL VIEW (/direktori/:provinceSlug) ====================
  if (provinceSlug) {
    const prov = provinceData?.province;
    return (
      <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
        <PublicHeader
          eyebrow={prov ? `Kepengurusan Wilayah · ${prov.island}` : 'Direktori Wilayah DPBI'}
          title={prov ? `Kepengurusan DPBI Provinsi ${prov.name}` : 'Direktori Wilayah Provinsi'}
          subtitle={
            prov
              ? `Susunan pengurus wilayah resmi yang telah diverifikasi Pengurus Nasional untuk masa bakti ${prov.termLabel}.`
              : 'Memuat susunan kepengurusan resmi tingkat provinsi.'
          }
          breadcrumbs={[
            { label: 'Beranda', path: '/' },
            { label: 'Direktori', path: '/direktori' },
            { label: prov?.name || provinceSlug },
          ]}
          rightSlot={
            <button
              type="button"
              onClick={() => navigate('/direktori')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-xl border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] hover:border-[#0284C7] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Semua 38 Provinsi</span>
            </button>
          }
        />

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-6 pb-14 space-y-8 motion-page-enter">
          {loadingProvince ? (
            <LoadingSkeleton rows={6} />
          ) : provinceError || !provinceData || !prov ? (
            <EmptyState
              title="Direktori Provinsi Tidak Ditemukan"
              description={provinceError || 'Periksa kembali tautan provinsi pada direktori nasional.'}
              actionLabel="Kembali ke Direktori"
              onAction={() => navigate('/direktori')}
            />
          ) : (
            <>
              {/* Province Header Card + Verified Metrics */}
              <GlassCard className="p-5 sm:p-6">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
                  <div className="lg:col-span-7 flex items-center gap-4">
                    <img
                      src={getProvinceLogoUrl(prov.code)}
                      alt={`Lambang Provinsi ${prov.name}`}
                      width={60}
                      height={60}
                      decoding="async"
                      className="w-15 h-15 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-1.5 object-contain shrink-0"
                    />
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs font-semibold text-[#0284C7] dark:text-sky-400">
                        Kode Wilayah {prov.code} · {prov.island}
                      </p>
                      <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white truncate">
                        DPBI Wilayah {prov.name}
                      </h2>
                      <p
                        className={`text-xs font-semibold ${
                          prov.status === 'aktif'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : prov.status === 'pengajuan'
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {prov.statusLabel} · Masa Bakti {prov.termLabel}
                      </p>
                    </div>
                  </div>

                  <div className="lg:col-span-5 grid grid-cols-3 gap-3 text-xs">
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60">
                      <p className="text-slate-500 dark:text-slate-400">Pengurus Sah</p>
                      <p className="font-mono text-xl font-bold text-[#0284C7] dark:text-sky-400 tabular-nums mt-0.5">
                        {prov.publishedMembersCount}
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60">
                      <p className="text-slate-500 dark:text-slate-400">Kegiatan LKL</p>
                      <p className="font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        {prov.approvedActivitiesCount}
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60">
                      <p className="text-slate-500 dark:text-slate-400">Program Terkait</p>
                      <p className="font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        {provinceData.programs.length}
                      </p>
                    </div>
                  </div>
                </div>
              </GlassCard>

              {/* Korwil Highlight */}
              {provinceData.coordinator && (
                <section className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#0284C7]">
                    <Award className="w-4 h-4" aria-hidden="true" />
                    <span>Pimpinan Koordinasi Provinsi</span>
                  </div>
                  <GlassCard className="p-5 sm:p-6">
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
                      <div className="md:col-span-3 max-w-[220px] w-full mx-auto md:mx-0">
                        <PortraitMedia
                          photoUrl={provinceData.coordinator.photoUrl}
                          name={provinceData.coordinator.fullName}
                          subtitle={provinceData.coordinator.positionTitle}
                        />
                      </div>
                      <div className="md:col-span-9 space-y-2.5">
                        <p className="text-xs font-bold uppercase tracking-wider text-[#0284C7] dark:text-sky-400">
                          {provinceData.coordinator.positionTitle}
                        </p>
                        <h3 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                          {provinceData.coordinator.fullName}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {provinceData.coordinator.bidang} · Masa Bakti {provinceData.coordinator.termLabel}
                        </p>
                        {provinceData.coordinator.shortBio && (
                          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                            {provinceData.coordinator.shortBio}
                          </p>
                        )}
                      </div>
                    </div>
                  </GlassCard>
                </section>
              )}

              {/* Regional Board Hierarchy */}
              {provinceData.board.length === 0 ? (
                <GlassCard className="p-8 text-center space-y-3">
                  <Building2 className="w-8 h-8 text-[#0284C7] mx-auto" aria-hidden="true" />
                  <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                    Kepengurusan Wilayah {prov.name} Belum Terbentuk
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 max-w-xl mx-auto leading-relaxed">
                    Saat ini belum ada struktur pengurus wilayah yang disahkan dan dipublikasikan oleh Pengurus Nasional untuk Provinsi {prov.name}. Informasi pembentukan cabang provinsi tersedia melalui Sekretariat Nasional DPBI.
                  </p>
                  <div className="pt-2 flex flex-wrap justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => navigate(`/wilayah/${prov.code}`)}
                      className="px-4 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold cursor-pointer"
                    >
                      Lihat Data Administratif Wilayah
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/bantuan')}
                      className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0284C7] cursor-pointer"
                    >
                      Informasi Sekretariat Nasional
                    </button>
                  </div>
                </GlassCard>
              ) : (
                <div className="space-y-8">
                  {provinceData.positionHierarchy.map((group) => (
                    <section key={group.role} className="space-y-4">
                      <div className="flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800 pb-2.5">
                        <h3 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                          {group.label}
                        </h3>
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {group.members.length} Pengurus
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {group.members.map((m) => (
                          <RegionalBoardCard key={m.id} member={m} />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}

              {/* Regional Programs & Approved News */}
              {(provinceData.programs.length > 0 || provinceData.recentNews.length > 0) && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {provinceData.programs.length > 0 && (
                    <GlassCard className="lg:col-span-5 p-5 space-y-3">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
                        <Sparkles className="w-4 h-4" aria-hidden="true" />
                        <span>Program Terlaksana di {prov.name}</span>
                      </div>
                      <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                        {provinceData.programs.map((pr) => (
                          <div key={pr.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{pr.name}</p>
                              <p className="text-[11px] text-slate-500 truncate">{pr.bidang}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => navigate(`/program/${encodeURIComponent(pr.slug)}`)}
                              className="text-xs font-semibold text-[#0284C7] hover:underline shrink-0 cursor-pointer"
                            >
                              Detail
                            </button>
                          </div>
                        ))}
                      </div>
                    </GlassCard>
                  )}

                  {provinceData.recentNews.length > 0 && (
                    <GlassCard className={`${provinceData.programs.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'} p-5 space-y-3`}>
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
                        <Newspaper className="w-4 h-4" aria-hidden="true" />
                        <span>Warta &amp; Liputan Wilayah {prov.name}</span>
                      </div>
                      <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                        {provinceData.recentNews.map((n) => (
                          <div key={n.id} className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 dark:text-white">{n.title}</p>
                              <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">{n.excerpt}</p>
                            </div>
                            <div className="text-right shrink-0 space-y-0.5">
                              <p className="text-[11px] text-slate-400 tabular-nums">{formatTanggalIndonesia(n.published_at)}</p>
                              <button
                                type="button"
                                onClick={() => navigate(`/berita/${encodeURIComponent(n.slug)}`)}
                                className="text-xs font-semibold text-[#0284C7] hover:underline cursor-pointer"
                              >
                                Baca
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </GlassCard>
                  )}
                </div>
              )}
            </>
          )}
        </main>

        <PublicFooter footerCopyright={cmsFooter} />
      </div>
    );
  }

  // ==================== NATIONAL & ALL-PROVINCES DIRECTORY (/direktori) ====================
  const stats = directoryData?.stats;

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicHeader
        eyebrow="Direktori Struktur Resmi DPBI"
        title="Kepengurusan Nasional &amp; Wilayah 38 Provinsi"
        subtitle="Daftar pimpinan organisasi tingkat nasional serta kepengurusan wilayah resmi yang telah diverifikasi dan disahkan tanpa menampilkan data pribadi pelajar."
        breadcrumbs={[
          { label: 'Beranda', path: '/' },
          { label: 'Direktori Kepengurusan' },
        ]}
        rightSlot={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => navigate('/wilayah')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-xl border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] hover:border-[#0284C7] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <MapPin className="w-3.5 h-3.5 text-[#0284C7] dark:text-sky-400" aria-hidden="true" />
              <span>Peta 38 Provinsi</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/tentang')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>Tata Kelola &amp; Struktur</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        }
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-6 pb-14 space-y-10 motion-page-enter">
        {loadingList ? (
          <LoadingSkeleton rows={6} />
        ) : !directoryData ? (
          <EmptyState
            title="Direktori Publik Sedang Dimuat Ulang"
            description="Terjadi kendala saat mengambil data direktori resmi organisasi."
          />
        ) : (
          <>
            {/* Summary Metrics Strip */}
            {stats && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <GlassCard className="p-4 sm:p-5">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Provinsi Terbentuk</p>
                  <p className="font-mono text-2xl font-bold text-[#0284C7] dark:text-sky-400 tabular-nums mt-1">
                    {stats.activeChaptersCount}
                    <span className="text-sm font-normal text-slate-400">/{stats.totalProvinces}</span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {stats.unformedChaptersCount} belum terbentuk
                  </p>
                </GlassCard>
                <GlassCard className="p-4 sm:p-5">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Pimpinan Nasional</p>
                  <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                    {stats.publishedNationalCount}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Jabatan inti terpublikasi</p>
                </GlassCard>
                <GlassCard className="p-4 sm:p-5">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Pengurus Wilayah Sah</p>
                  <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                    {stats.publishedRegionalCount}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Tervalidasi Nasional</p>
                </GlassCard>
                <GlassCard className="p-4 sm:p-5">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Kerahasiaan Data</p>
                  <p className="font-display text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-1 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Bebas PII</span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Hanya nama &amp; jabatan resmi</p>
                </GlassCard>
              </div>
            )}

            {/* Search & Filters */}
            <GlassCard className="p-4 sm:p-5">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center text-xs">
                <div className="md:col-span-5 relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama, jabatan, atau wilayah..."
                    aria-label="Cari pengurus atau provinsi"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div className="md:col-span-4">
                  <select
                    aria-label="Filter provinsi"
                    value={provinceFilter}
                    onChange={(e) => setProvinceFilter(e.target.value)}
                    className="w-full py-2.5 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="all">Semua 38 Provinsi</option>
                    {directoryData.chapters.map((ch) => (
                      <option key={ch.provinceCode} value={ch.provinceCode}>
                        {ch.provinceName} ({ch.status === 'aktif' ? `${ch.publishedMembersCount} pengurus` : ch.statusLabel})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-3">
                  <select
                    aria-label="Filter jabatan wilayah"
                    value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value)}
                    className="w-full py-2.5 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="all">Semua Peran Wilayah</option>
                    <option value="korwil">Koordinator Wilayah</option>
                    <option value="wakil_korwil">Wakil Koordinator Wilayah</option>
                    <option value="sekretaris">Sekretaris Wilayah</option>
                    <option value="bendahara">Bendahara Wilayah</option>
                    <option value="bidang">Pengurus Bidang</option>
                  </select>
                </div>
              </div>
            </GlassCard>

            {/* National Leadership Tiers (Show ONLY on 'all' province & role filter or when matches exist) */}
            {(filteredNational.naungan.length > 0 ||
              filteredNational.founders.length > 0 ||
              filteredNational.executives.length > 0 ||
              filteredNational.bidang.length > 0) &&
              provinceFilter === 'all' &&
              roleFilter === 'all' && (
                <section className="space-y-8">
                  {filteredNational.naungan.length > 0 && (
                    <GlassCard className="p-5 sm:p-6 border-slate-900/[0.12] dark:border-white/[0.12] space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-3">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                            Naungan Organisasi (Non-Operasional Harian)
                          </p>
                          <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                            Naungan Yayasan &amp; Dewan Pembina
                          </h2>
                        </div>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Terpisah dari rantai operasional harian DPBI
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {filteredNational.naungan.map((pos) => (
                          <NationalLeadershipCard key={pos.id} item={pos} />
                        ))}
                      </div>
                    </GlassCard>
                  )}

                  {filteredNational.founders.length > 0 && (
                    <div className="space-y-4">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wider text-[#0284C7]">
                          Pendiri &amp; Pelopor Gerakan
                        </p>
                        <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                          Founder &amp; Co-Founder DPBI
                        </h2>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {filteredNational.founders.map((pos) => (
                          <NationalLeadershipCard key={pos.id} item={pos} />
                        ))}
                      </div>
                    </div>
                  )}

                  {filteredNational.executives.length > 0 && (
                    <div className="space-y-4">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wider text-[#0284C7]">
                          Kepemimpinan Nasional
                        </p>
                        <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                          Pengurus Nasional &amp; Sekretariat Nasional
                        </h2>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {filteredNational.executives.map((pos) => (
                          <NationalLeadershipCard key={pos.id} item={pos} />
                        ))}
                      </div>
                    </div>
                  )}

                  {filteredNational.bidang.length > 0 && (
                    <div className="space-y-4">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wider text-[#0284C7]">
                          Pimpinan Bidang Strategis
                        </p>
                        <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                          Koordinator 6 Bidang Nasional
                        </h2>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {filteredNational.bidang.map((pos) => (
                          <NationalLeadershipCard key={pos.id} item={pos} />
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              )}

            {/* Published Regional Board Members */}
            <section className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#0284C7]">
                    Pengurus Wilayah Terverifikasi
                  </p>
                  <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                    Direktori Pengurus Provinsi ({filteredRegionalMembers.length})
                  </h2>
                </div>
              </div>

              {filteredRegionalMembers.length === 0 ? (
                <EmptyState
                  title="Belum Ada Pengurus Wilayah Terpublikasi yang Cocok"
                  description="Hanya pengurus wilayah yang telah disetujui dan dipublikasikan oleh Pengurus Nasional yang tampil pada direktori publik."
                />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {filteredRegionalMembers.map((m) => (
                    <RegionalBoardCard
                      key={m.id}
                      member={m}
                      onSelectProvince={(slug) => navigate(`/direktori/${encodeURIComponent(slug)}`)}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* 38-Province Chapters Index */}
            <section className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#0284C7]">
                    Keterwakilan Nasional 38 Provinsi
                  </p>
                  <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                    Direktori Kepengurusan per Provinsi
                  </h2>
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(
                    [
                      ['all', 'Semua (38)'],
                      ['aktif', 'Sudah Terbentuk'],
                      ['belum_terbentuk', 'Belum Terbentuk'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setChapterStatusFilter(k)}
                      className={`px-3 py-1.5 rounded-lg font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                        chapterStatusFilter === k
                          ? 'bg-[#0284C7] border-[#0284C7] text-white'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#0284C7]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {filteredChapters.map((ch) => (
                  <button
                    key={ch.provinceCode}
                    type="button"
                    onClick={() => navigate(`/direktori/${encodeURIComponent(ch.slug)}`)}
                    className="motion-card text-left glass-surface rounded-2xl p-4 hover:border-[#0284C7] flex items-center justify-between gap-3 group cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={getProvinceLogoUrl(ch.provinceCode)}
                        alt=""
                        aria-hidden="true"
                        width={36}
                        height={36}
                        loading="lazy"
                        decoding="async"
                        className="w-9 h-9 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 p-1 object-contain shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-[#0284C7] truncate">
                          {ch.provinceName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {ch.coordinatorName
                            ? `Korwil: ${ch.coordinatorName}`
                            : ch.status === 'pengajuan'
                            ? 'Dalam pengajuan verifikasi nasional'
                            : 'Kepengurusan belum terbentuk'}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`text-[11px] font-semibold block ${
                          ch.status === 'aktif'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : ch.status === 'pengajuan'
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {ch.status === 'aktif' ? `${ch.publishedMembersCount} Pengurus` : ch.statusLabel}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0284C7] mt-0.5">
                        Buka <ArrowRight className="w-3 h-3" aria-hidden="true" />
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          </>
        )}
      </main>

      <PublicFooter footerCopyright={cmsFooter} />
    </div>
  );
}
