import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart3,
  CheckCircle2,
  Copy,
  Lock,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet, apiPost } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatTanggalIndonesia } from '../lib/rbac';
import { GlassCard, LoadingSkeleton, PageShellHeader, SearchBar, StatusIndicator } from '../components/ui';
import { Button } from '../components/ui/Button';

interface ImpactKpis {
  activeProvinces: number;
  totalProvinces: number;
  totalActiveDuta: number;
  totalBeneficiaries: number;
  lklApprovedCount: number;
  lklPendingCount: number;
  avgTicketReplyMinutes: number | null;
  openTickets: number;
}

interface RegionalBenchmark {
  code: string;
  name: string;
  island: string;
  status: string;
  activeDutaCount: number;
  proposalCount: number;
  lklCount: number;
  normalizedActivityPerDuta: number;
  monthlyReportSubmitted: boolean;
  riskIndicator: 'terkendali' | 'perlu_perhatian';
}

interface MonthlyPoint {
  period: string;
  activities: number;
  participants: number;
}

interface AnalyticsSnapshot {
  id: string;
  period_type: string;
  period_label: string;
  checksum_sha256: string;
  created_by_name: string;
  created_at: string;
}

interface ImpactPayload {
  kpis: ImpactKpis;
  proposalStats: { status: string; c: number }[];
  lklStats: { status: string; c: number; participants: number }[];
  monthlySeries: MonthlyPoint[];
  regionalBenchmarks: RegionalBenchmark[];
  methodologyNote: string;
  snapshots: AnalyticsSnapshot[];
}

export function AnalyticsPage() {
  const { user, navigate, notify } = useAuth();
  const [data, setData] = useState<ImpactPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [provQuery, setProvQuery] = useState('');
  const [riskFilter, setRiskFilter] = useState<'semua' | 'perlu_perhatian' | 'terkendali'>('semua');

  const [sealOpen, setSealOpen] = useState(false);
  const [periodType, setPeriodType] = useState<'bulanan' | 'triwulan' | 'tahunan'>('bulanan');
  const [periodLabel, setPeriodLabel] = useState(() => new Date().toISOString().slice(0, 7));
  const [sealing, setSealing] = useState(false);

  const canSealSnapshot = Boolean(
    user && ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab'].includes(user.role)
  );

  const loadAnalytics = useCallback(() => {
    setLoading(true);
    setError(null);
    apiGet<ImpactPayload>('/api/v47/analytics/impact')
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat analitik dampak nasional.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const filteredBenchmarks = useMemo(() => {
    if (!data) return [];
    const q = provQuery.trim().toLowerCase();
    return data.regionalBenchmarks.filter((r) => {
      if (riskFilter !== 'semua' && r.riskIndicator !== riskFilter) return false;
      if (q && !r.name.toLowerCase().includes(q) && !r.island.toLowerCase().includes(q) && !r.code.includes(q)) {
        return false;
      }
      return true;
    });
  }, [data, provQuery, riskFilter]);

  const topNormalizedChart = useMemo(() => {
    if (!data) return [];
    return [...data.regionalBenchmarks]
      .sort((a, b) => b.normalizedActivityPerDuta - a.normalizedActivityPerDuta || b.lklCount - a.lklCount)
      .slice(0, 10)
      .map((r) => ({
        name: r.name.length > 16 ? `${r.name.slice(0, 15)}…` : r.name,
        rasio: r.normalizedActivityPerDuta,
        lkl: r.lklCount,
        proposal: r.proposalCount,
      }));
  }, [data]);

  const handleSealSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!periodLabel.trim()) {
      notify('Label periode snapshot wajib diisi.', 'warning');
      return;
    }
    setSealing(true);
    try {
      const res = await apiPost<{ ok: boolean; id: string; checksumSha256: string; periodLabel: string }>(
        '/api/v47/analytics/snapshots',
        { periodType, periodLabel: periodLabel.trim() }
      );
      notify(`Snapshot analitik ${res.periodLabel} berhasil disegel (SHA-256).`, 'success');
      setSealOpen(false);
      loadAnalytics();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyegel snapshot analitik.', 'error');
    } finally {
      setSealing(false);
    }
  };

  if (loading) {
    return <LoadingSkeleton rows={6} />;
  }

  if (error || !data) {
    return (
      <GlassCard className="p-6 space-y-3">
        <h1 className="text-lg font-bold text-slate-900 dark:text-white">Analitik Dampak Nasional</h1>
        <p className="text-sm text-rose-600 dark:text-rose-400">{error || 'Data analitik belum tersedia.'}</p>
        <div className="flex gap-2">
          <Button size="sm" onClick={loadAnalytics}>
            <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
          </Button>
          <Button size="sm" variant="outline" onClick={() => navigate('/dashboard')}>
            Kembali ke Dashboard
          </Button>
        </div>
      </GlassCard>
    );
  }

  const attentionCount = data.regionalBenchmarks.filter((r) => r.riskIndicator === 'perlu_perhatian').length;

  return (
    <div className="space-y-6">
      <PageShellHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: () => navigate('/dashboard') },
          { label: 'Analitik Dampak Nasional' },
        ]}
        title="Analitik Dampak & Kinerja 38 Provinsi"
        description="Pengukuran dampak program berbasis rasio aktivitas per duta aktif, tren LKL bulanan, kepatuhan laporan wilayah, dan penyegelan snapshot berkala berintegritas SHA-256."
        onBack={() => navigate('/dashboard')}
        backLabel="Dashboard"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={loadAnalytics}>
              <RefreshCw className="w-3.5 h-3.5" /> Segarkan Data
            </Button>
            {canSealSnapshot && (
              <Button size="sm" onClick={() => setSealOpen((v) => !v)}>
                <Lock className="w-3.5 h-3.5" /> {sealOpen ? 'Tutup Form Segel' : 'Segel Snapshot Periode'}
              </Button>
            )}
          </div>
        }
      />

      {/* Inline Collapsible Seal Snapshot Panel */}
      {sealOpen && canSealSnapshot && (
        <GlassCard className="p-5 border-sky-300 dark:border-sky-800 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#0284C7]" /> Segel Snapshot Analitik Terverifikasi
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Menyimpan rekaman angka dampak saat ini secara permanen lengkap dengan sidik jari kriptografi SHA-256 di log audit.
              </p>
            </div>
          </div>
          <form onSubmit={handleSealSnapshot} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label htmlFor="snap-type" className="block text-xs font-semibold mb-1">
                Jenis Periode
              </label>
              <select
                id="snap-type"
                value={periodType}
                onChange={(e) => setPeriodType(e.target.value as 'bulanan' | 'triwulan' | 'tahunan')}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              >
                <option value="bulanan">Bulanan</option>
                <option value="triwulan">Triwulan</option>
                <option value="tahunan">Tahunan</option>
              </select>
            </div>
            <div>
              <label htmlFor="snap-label" className="block text-xs font-semibold mb-1">
                Label Periode (mis. 2026-12 atau Q4-2026)
              </label>
              <input
                id="snap-label"
                type="text"
                required
                value={periodLabel}
                onChange={(e) => setPeriodLabel(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" size="sm" loading={sealing}>
                Simpan &amp; Segel Snapshot
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setSealOpen(false)}>
                Batal
              </Button>
            </div>
          </form>
        </GlassCard>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <GlassCard className="p-4 sm:p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Provinsi Aktif</span>
            <Activity className="w-4 h-4 text-[#0284C7]" />
          </div>
          <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {data.kpis.activeProvinces}/{data.kpis.totalProvinces}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {attentionCount} belum lapor bulanan / pembinaan
          </p>
        </GlassCard>

        <GlassCard className="p-4 sm:p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Penerima Manfaat LKL</span>
            <Users className="w-4 h-4 text-[#0284C7]" />
          </div>
          <p className="font-mono text-2xl font-bold text-[#0284C7] tabular-nums">
            {data.kpis.totalBeneficiaries.toLocaleString('id-ID')}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Dari {data.kpis.lklApprovedCount} LKL terverifikasi
          </p>
        </GlassCard>

        <GlassCard className="p-4 sm:p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Duta Aktif Terdata</span>
            <Award className="w-4 h-4 text-[#0284C7]" />
          </div>
          <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {data.kpis.totalActiveDuta.toLocaleString('id-ID')}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {data.kpis.lklPendingCount} LKL menunggu review
          </p>
        </GlassCard>

        <GlassCard className="p-4 sm:p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>SLA Tiket Bantuan</span>
            <CheckCircle2 className="w-4 h-4 text-[#0284C7]" />
          </div>
          <p className="font-mono text-lg sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums truncate">
            {data.kpis.avgTicketReplyMinutes !== null ? `${data.kpis.avgTicketReplyMinutes} mnt` : 'Terkendali'}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {data.kpis.openTickets} tiket aktif terbuka
          </p>
        </GlassCard>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard className="p-5 space-y-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#0284C7]" /> Tren Kegiatan &amp; Peserta Bulanan
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Jumlah laporan LKL dan total peserta kegiatan terdata per bulan.
            </p>
          </div>
          <div className="h-64 w-full">
            {data.monthlySeries.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Belum ada deret LKL bulanan yang tercatat.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.monthlySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.35} />
                  <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="left" tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar yAxisId="left" dataKey="activities" name="Kegiatan (LKL)" fill="#0284C7" maxBarSize={44} radius={[4, 4, 0, 0]} />
                  <Bar yAxisId="right" dataKey="participants" name="Peserta" fill="#059669" maxBarSize={44} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </GlassCard>

        <GlassCard className="p-5 space-y-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#0284C7]" /> 10 Provinsi Terproduktif (Rasio per Duta)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Perbandingan adil dengan menormalkan total proposal &amp; LKL terhadap jumlah Duta aktif provinsi.
            </p>
          </div>
          <div className="h-64 w-full">
            {topNormalizedChart.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Belum ada benchmark wilayah.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topNormalizedChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.35} />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} angle={-15} textAnchor="end" height={46} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="rasio" name="Rasio / Duta" fill="#0284C7" maxBarSize={32} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="lkl" name="LKL" fill="#10B981" maxBarSize={32} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </GlassCard>
      </div>

      {/* Regional Benchmarks Table */}
      <GlassCard className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Benchmark Kinerja 38 Provinsi (Ternormalisasi)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {data.methodologyNote}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchBar
              value={provQuery}
              onChange={setProvQuery}
              placeholder="Cari provinsi atau kepulauan..."
              className="w-56"
            />
            <select
              aria-label="Filter indikator risiko provinsi"
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value as 'semua' | 'perlu_perhatian' | 'terkendali')}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            >
              <option value="semua">Semua Status ({data.regionalBenchmarks.length})</option>
              <option value="perlu_perhatian">Perlu Perhatian ({attentionCount})</option>
              <option value="terkendali">Terkendali ({data.regionalBenchmarks.length - attentionCount})</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2.5 px-2">Provinsi</th>
                <th className="py-2.5 px-2">Status</th>
                <th className="py-2.5 px-2 text-right">Duta Aktif</th>
                <th className="py-2.5 px-2 text-right">Proposal</th>
                <th className="py-2.5 px-2 text-right">LKL</th>
                <th className="py-2.5 px-2 text-right">Rasio / Duta</th>
                <th className="py-2.5 px-2">Laporan Bulanan</th>
                <th className="py-2.5 px-2">Indikator</th>
                <th className="py-2.5 px-2 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredBenchmarks.map((r) => (
                <tr key={r.code} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-2">
                    <p className="font-semibold text-slate-900 dark:text-white">{r.name}</p>
                    <p className="text-[11px] text-slate-500">{r.island} · {r.code}</p>
                  </td>
                  <td className="py-2.5 px-2">
                    <StatusIndicator status={r.status} />
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums">{r.activeDutaCount}</td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums">{r.proposalCount}</td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums">{r.lklCount}</td>
                  <td className="py-2.5 px-2 text-right font-mono font-bold text-[#0284C7] tabular-nums">
                    {r.normalizedActivityPerDuta.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-2">
                    {r.monthlyReportSubmitted ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Terpenuhi
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5" /> Belum Kirim
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-2">
                    <StatusIndicator status={r.riskIndicator} />
                  </td>
                  <td className="py-2.5 px-2 text-right">
                    <button
                      type="button"
                      onClick={() => navigate(`/wilayah/${r.code}`)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline"
                    >
                      War Room <ArrowRight className="w-3 h-3" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </GlassCard>

      {/* Sealed Snapshots History */}
      <GlassCard className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#0284C7]" /> Arsip Snapshot Analitik Tersegel (SHA-256)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Rekam jejak laporan metrik berkala yang dikunci secara kriptografis untuk audit tahunan DPBI.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">{data.snapshots.length} snapshot</span>
        </div>

        {data.snapshots.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            Belum ada snapshot analitik yang disegel. Gunakan tombol "Segel Snapshot Periode" di atas untuk membuat arsip pertama.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2 px-2">Periode</th>
                  <th className="py-2 px-2">Jenis</th>
                  <th className="py-2 px-2">Checksum SHA-256</th>
                  <th className="py-2 px-2">Disegel Oleh</th>
                  <th className="py-2 px-2">Waktu (WIB)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.snapshots.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2.5 px-2 font-semibold text-slate-900 dark:text-white">{s.period_label}</td>
                    <td className="py-2.5 px-2 capitalize">{s.period_type}</td>
                    <td className="py-2.5 px-2 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      <span className="inline-flex items-center gap-1.5">
                        {s.checksum_sha256.slice(0, 16)}…
                        <button
                          type="button"
                          aria-label={`Salin hash snapshot ${s.period_label}`}
                          onClick={async () => {
                            try {
                              await navigator.clipboard?.writeText(s.checksum_sha256);
                              notify('Hash SHA-256 snapshot disalin.', 'success');
                            } catch {
                              notify('Salin hash secara manual.', 'info');
                            }
                          }}
                          className="text-[#0284C7] hover:underline"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </span>
                    </td>
                    <td className="py-2.5 px-2">{s.created_by_name}</td>
                    <td className="py-2.5 px-2 tabular-nums text-slate-500">
                      {formatTanggalIndonesia(s.created_at, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>
    </div>
  );
}
