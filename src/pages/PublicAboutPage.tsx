import React, { useEffect, useState } from 'react';
import { ArrowRight, Building2, Compass, Mail, ShieldCheck } from 'lucide-react';
import { apiGet } from '../lib/api';
import { OFFICIAL_BIDANGS } from '../lib/rbac';
import { useAuth } from '../context/AuthContext';
import { PublicFooter, PublicNavbar } from '../components/public/PublicChrome';
import { CharacterHeroCard, GlassCard } from '../components/ui';

interface PublicCmsPayload {
  cms?: Record<string, { title: string; body: string; updatedAt?: string }>;
}

interface PublicOrgPosition {
  id: string;
  title: string;
  bidang: string;
  level: string;
  category: string;
  isVacant: boolean;
  holderName: string | null;
}

export function PublicAboutPage() {
  const { navigate } = useAuth();
  const [cms, setCms] = useState<Record<string, { title: string; body: string }>>({});
  const [positions, setPositions] = useState<PublicOrgPosition[]>([]);

  useEffect(() => {
    apiGet<PublicCmsPayload>('/api/public/overview', true)
      .then((d) => {
        if (d.cms) setCms(d.cms);
      })
      .catch(() => {});
    apiGet<{ positions: PublicOrgPosition[] }>('/api/public/organization', true)
      .then((d) => setPositions(d.positions || []))
      .catch(() => {});
  }, []);

  const about = cms.about_dpbi;
  const orgProfile = cms.org_profile;
  const vision = cms.vision_mission;
  const contact = cms.official_contact;
  const social = cms.social_links;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16] text-[#0F172A] dark:text-slate-100">
      <PublicNavbar />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-10 motion-page-enter">
        {/* Heading with bottom-anchored illustration */}
        <CharacterHeroCard
          variant="subtle"
          eyebrow="Tentang Organisasi"
          title={about?.title || 'Duta Pelajar Berbudaya Indonesia (DPBI)'}
          subtitle={
            about?.body ||
            'Duta Pelajar Berbudaya Indonesia (DPBI) adalah organisasi kepemimpinan pelajar independen di bawah naungan yayasan yang membina pelajar di 38 provinsi.'
          }
          characterSrc="/assets/optimized/assets-bersama_e0ffac58.webp"
          characterAlt="Ilustrasi kolaborasi pengurus dan Duta Pelajar Berbudaya Indonesia"
        />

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
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline whitespace-nowrap shrink-0"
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
        {positions.length > 0 && (
          <section className="space-y-4">
            <div>
              <p className="text-xs font-semibold text-[#0284C7]">Susunan Kepengurusan Nasional (Publik)</p>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                Bagan Jabatan Inti Organisasi
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {positions.slice(0, 12).map((pos) => (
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
