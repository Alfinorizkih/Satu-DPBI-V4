import React, { useEffect, useState } from 'react';
import { ArrowRight, Award, Building2, Compass, Mail, ShieldCheck, Users } from 'lucide-react';
import { apiGet, apiUrl } from '../lib/api';
import { OFFICIAL_BIDANGS } from '../lib/rbac';
import { useAuth } from '../context/AuthContext';
import { PublicFooter, PublicHeader } from '../components/public/PublicChrome';
import { GlassCard } from '../components/ui';

interface PublicCmsPayload {
  cms?: Record<string, { title: string; body: string; updatedAt?: string }>;
}

interface HierarchyResponse {
  organization?: {
    name: string;
    shortName: string;
    totalProvinces: number;
    formedChaptersCount: number;
    publishedRegionalMembersCount: number;
    activeTerm?: { label: string } | null;
  };
  units?: Array<{ id: string; code: string; name: string; scopeLevel: string; tier: string; description: string }>;
  naungan?: {
    label: string;
    positions: Array<{ id: string; title: string; holderName: string | null; bidang: string; photoUrl: string | null; termLabel: string }>;
  };
  leadership?: {
    naungan?: Array<{ id: string; title: string; holderName: string | null; bidang: string; photoUrl: string | null; termLabel: string }>;
    founders: Array<{ id: string; title: string; holderName: string | null; bidang: string; photoUrl: string | null; termLabel: string }>;
    executives: Array<{ id: string; title: string; holderName: string | null; bidang: string; photoUrl: string | null; termLabel: string }>;
    bidang: Array<{ id: string; title: string; holderName: string | null; bidang: string; photoUrl: string | null; termLabel: string }>;
  };
  positions?: Array<{
    id: string;
    title: string;
    bidang: string;
    level: string;
    category: string;
    governanceLayer?: 'yayasan_pembina' | 'operasional';
    isVacant: boolean;
    holderName: string | null;
    photoUrl?: string | null;
  }>;
}

export function PublicAboutPage() {
  const { navigate } = useAuth();
  const [cms, setCms] = useState<Record<string, { title: string; body: string }>>({});
  const [hierarchy, setHierarchy] = useState<HierarchyResponse | null>(null);

  useEffect(() => {
    apiGet<PublicCmsPayload>('/api/public/overview', true)
      .then((d) => {
        if (d.cms) setCms(d.cms);
      })
      .catch(() => {});
    apiGet<HierarchyResponse>('/api/public/organization/hierarchy', true)
      .then((d) => setHierarchy(d))
      .catch(() => {});
  }, []);

  const about = cms.about_dpbi;
  const orgProfile = cms.org_profile;
  const vision = cms.vision_mission;
  const contact = cms.official_contact;
  const social = cms.social_links;
  const naunganPositions = (hierarchy?.naungan?.positions || hierarchy?.leadership?.naungan || []).filter(
    (p) => p.holderName
  );
  const foundersAndExecs = [
    ...(hierarchy?.leadership?.founders || []),
    ...(hierarchy?.leadership?.executives || []),
  ].filter((p) => p.holderName);
  const orgMeta = hierarchy?.organization;

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicHeader
        eyebrow="Tentang Organisasi"
        title={about?.title || 'Duta Pelajar Berbudaya Indonesia (DPBI)'}
        subtitle={
          about?.body ||
          'Organisasi kepemimpinan pelajar independen di bawah naungan yayasan yang membina pelajar di 38 provinsi.'
        }
        breadcrumbs={[
          { label: 'Beranda', path: '/' },
          { label: 'Tentang Organisasi' },
        ]}
        rightSlot={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => navigate('/direktori')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Direktori Kepengurusan</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/wilayah')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-xl border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] hover:border-[#0284C7] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>Peta 38 Provinsi</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        }
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-6 pb-14 space-y-10 motion-page-enter">
        {/* Institutional Snapshot KPIs */}
        {orgMeta && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <GlassCard className="p-4 sm:p-5">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Masa Bakti Berjalan</p>
              <p className="font-mono text-xl font-bold text-[#0284C7] dark:text-sky-400 tabular-nums mt-1">
                {orgMeta.activeTerm?.label || '2026–2027'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Periode Pengurus Nasional</p>
            </GlassCard>
            <GlassCard className="p-4 sm:p-5">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Provinsi Terbentuk</p>
              <p className="font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                {orgMeta.formedChaptersCount}
                <span className="text-sm font-normal text-slate-400">/{orgMeta.totalProvinces}</span>
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Kepengurusan daerah resmi</p>
            </GlassCard>
            <GlassCard className="p-4 sm:p-5">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Pengurus Wilayah Sah</p>
              <p className="font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                {orgMeta.publishedRegionalMembersCount}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Terpublikasi pada direktori</p>
            </GlassCard>
            <GlassCard className="p-4 sm:p-5">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Unit Struktur Nasional</p>
              <p className="font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                {hierarchy?.units?.length || 6}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Pembina, Sekretariat &amp; Bidang</p>
            </GlassCard>
          </div>
        )}

        {orgProfile && (orgProfile.title || orgProfile.body) && (
          <GlassCard className="p-5 sm:p-6 border-sky-200 dark:border-sky-800/70 bg-sky-50/40 dark:bg-sky-950/20 space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0284C7]">
              Profil Resmi Organisasi
            </p>
            <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
              {orgProfile.title}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
              {orgProfile.body}
            </p>
          </GlassCard>
        )}

        {/* Vision, Mission & Governance */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <GlassCard className="lg:col-span-7 p-6 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
              <Compass className="w-4 h-4" />
              <span>Arah Gerakan</span>
            </div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {vision?.title || 'Visi, Misi, dan Prinsip Tata Kelola'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
              {vision?.body ||
                'Mewujudkan generasi pelajar Indonesia yang berakar pada nilai budaya Nusantara, aktif bergerak di daerahnya, dan memberi dampak sosial yang terukur.'}
            </p>
          </GlassCard>

          <GlassCard className="lg:col-span-5 p-6 space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
              <ShieldCheck className="w-4 h-4" />
              <span>Tata Kelola Independen</span>
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Kejelasan Status &amp; Perlindungan Pelajar
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              DPBI berdiri sebagai organisasi pelajar independen di bawah naungan yayasan, bukan bagian dari kementerian atau instansi pemerintah. Seluruh administrasi internal dikelola melalui SATU DPBI dengan kontrol akses RBAC yang ketat untuk melindungi data pribadi pelajar.
            </p>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                <Mail className="w-3.5 h-3.5 text-[#0284C7]" />
                <span>{contact?.title || 'Sekretariat Nasional & Kontak Resmi'}</span>
              </div>
              <p className="whitespace-pre-line">{contact?.body || 'Email Resmi: sekretariat@dpbi.or.id'}</p>
              {social?.body && <p className="text-[11px] text-slate-500">{social.body}</p>}
            </div>
          </GlassCard>
        </section>

        {/* Naungan Yayasan & Dewan Pembina (Isolated Non-Operational Layer) */}
        {naunganPositions.length > 0 && (
          <section className="space-y-3">
            <GlassCard className="p-5 sm:p-6 border-slate-900/[0.12] dark:border-white/[0.12] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                    Lapisan Pembinaan &amp; Pelindung
                  </p>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white mt-0.5">
                    Naungan Yayasan &amp; Dewan Pembina (Non-Operasional Harian)
                  </h2>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Terpisah dari komando operasional harian DPBI
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {naunganPositions.map((pos) => (
                  <div
                    key={pos.id}
                    className="p-4 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-[#F8FAFC] dark:bg-white/[0.04] flex items-center gap-3.5"
                  >
                    <div className="w-12 h-16 rounded-xl overflow-hidden bg-[#0284C7]/10 dark:bg-sky-400/15 text-[#0284C7] dark:text-sky-300 flex items-center justify-center shrink-0 border border-slate-900/[0.08] dark:border-white/[0.10]">
                      {pos.photoUrl ? (
                        <img
                          src={apiUrl(pos.photoUrl)}
                          alt={pos.holderName || pos.title}
                          loading="lazy"
                          className="w-full h-full object-cover object-top"
                        />
                      ) : (
                        <span className="font-display text-sm font-bold">
                          {(pos.holderName || pos.title)
                            .split(/\s+/)
                            .slice(0, 2)
                            .map((w) => w[0]?.toUpperCase() || '')
                            .join('')}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 truncate">{pos.title}</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{pos.holderName}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{pos.termLabel}</p>
                    </div>
                  </div>
                ))}
              </div>
            </GlassCard>
          </section>
        )}

        {/* Operational National Leadership Highlights */}
        {foundersAndExecs.length > 0 && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
                  <Award className="w-4 h-4" />
                  <span>Pimpinan &amp; Pengurus Operasional Inti</span>
                </div>
                <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1">
                  Founder &amp; Pengurus Nasional DPBI
                </h2>
              </div>
              <button
                type="button"
                onClick={() => navigate('/direktori')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Buka Direktori Lengkap</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {foundersAndExecs.slice(0, 8).map((pos) => (
                <GlassCard key={pos.id} className="p-4 flex items-center gap-3.5 motion-card">
                  <div className="w-12 h-16 rounded-xl overflow-hidden bg-[#0284C7]/10 dark:bg-sky-400/15 text-[#0284C7] dark:text-sky-300 flex items-center justify-center shrink-0 border border-slate-900/[0.08] dark:border-white/[0.10]">
                    {pos.photoUrl ? (
                      <img
                        src={apiUrl(pos.photoUrl)}
                        alt={pos.holderName || pos.title}
                        loading="lazy"
                        className="w-full h-full object-cover object-top"
                      />
                    ) : (
                      <span className="font-display text-sm font-bold">
                        {(pos.holderName || pos.title)
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((w) => w[0]?.toUpperCase() || '')
                          .join('')}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-[#0284C7] truncate">{pos.title}</p>
                    <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{pos.holderName}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{pos.termLabel}</p>
                  </div>
                </GlassCard>
              ))}
            </div>
          </section>
        )}

        {/* 6 Official Bidang */}
        <section className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
                <Building2 className="w-4 h-4" />
                <span>Struktur Pengurus Nasional</span>
              </div>
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1">
                6 Bidang Resmi Kepengurusan DPBI
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/wilayah')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Lihat Persebaran Wilayah</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {OFFICIAL_BIDANGS.map((b) => (
              <GlassCard key={b.id} className="p-5 space-y-2 motion-card">
                <p className="font-mono text-xs font-bold text-[#0284C7] tabular-nums">{b.number}.</p>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">{b.id}</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{b.summary}</p>
              </GlassCard>
            ))}
          </div>
        </section>

        {/* Public Organization Structure Overview */}
        {(hierarchy?.positions || []).length > 0 && (
          <section className="space-y-4">
            <div>
              <p className="text-xs font-semibold text-[#0284C7]">Susunan Kepengurusan Nasional (Publik)</p>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                Bagan Jabatan Inti Organisasi
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(hierarchy?.positions || []).slice(0, 12).map((pos) => (
                <GlassCard key={pos.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-[#0284C7] truncate">{pos.category}</p>
                    <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{pos.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {pos.isVacant ? 'Posisi Terbuka / Lowong' : pos.holderName || 'Terisi'}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-semibold shrink-0 ${
                      pos.isVacant
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {pos.isVacant ? 'Lowong' : 'Aktif'}
                  </span>
                </GlassCard>
              ))}
            </div>
          </section>
        )}
      </main>

      <PublicFooter footerCopyright={cms.footer_copyright} />
    </div>
  );
}
