import type { AuthUser, ModuleCode, PermissionAction } from './types';

export type MobileTabIcon =
  | 'home'
  | 'dashboard'
  | 'tasks'
  | 'proposal'
  | 'lkl'
  | 'approval'
  | 'regions'
  | 'personnel'
  | 'correspondence'
  | 'archive'
  | 'documents'
  | 'chat'
  | 'settings';

export interface MobileBottomTabItem {
  label: string;
  shortLabel: string;
  path: string;
  icon: MobileTabIcon;
  module?: ModuleCode;
}

const CANDIDATE_TABS: Record<string, MobileBottomTabItem[]> = {
  super_admin: [
    { label: 'Beranda', shortLabel: 'Beranda', path: '/beranda', icon: 'home', module: 'dashboard' },
    { label: 'Dashboard', shortLabel: 'Dashboard', path: '/dashboard', icon: 'dashboard', module: 'dashboard' },
    { label: 'Persetujuan', shortLabel: 'Setuju', path: '/persetujuan', icon: 'approval', module: 'persetujuan' },
    { label: 'Pengaturan', shortLabel: 'Setelan', path: '/pengaturan', icon: 'settings', module: 'pengaturan' },
  ],
  wakil_super_admin: [
    { label: 'Beranda', shortLabel: 'Beranda', path: '/beranda', icon: 'home', module: 'dashboard' },
    { label: 'Dashboard', shortLabel: 'Dashboard', path: '/dashboard', icon: 'dashboard', module: 'dashboard' },
    { label: 'Persetujuan', shortLabel: 'Setuju', path: '/persetujuan', icon: 'approval', module: 'persetujuan' },
    { label: 'Wilayah', shortLabel: 'Wilayah', path: '/wilayah', icon: 'regions', module: 'wilayah' },
  ],
  penanggung_jawab: [
    { label: 'Beranda', shortLabel: 'Beranda', path: '/beranda', icon: 'home', module: 'dashboard' },
    { label: 'Dashboard', shortLabel: 'Dashboard', path: '/dashboard', icon: 'dashboard', module: 'dashboard' },
    { label: 'Persetujuan', shortLabel: 'Setuju', path: '/persetujuan', icon: 'approval', module: 'persetujuan' },
    { label: 'Proposal', shortLabel: 'Proposal', path: '/proposal', icon: 'proposal', module: 'proposal' },
  ],
  pengurus_nasional: [
    { label: 'Beranda', shortLabel: 'Beranda', path: '/beranda', icon: 'home', module: 'dashboard' },
    { label: 'Persetujuan', shortLabel: 'Setuju', path: '/persetujuan', icon: 'approval', module: 'persetujuan' },
    { label: 'Proposal', shortLabel: 'Proposal', path: '/proposal', icon: 'proposal', module: 'proposal' },
    { label: 'Dashboard', shortLabel: 'Dashboard', path: '/dashboard', icon: 'dashboard', module: 'dashboard' },
  ],
  sekretariat_nasional: [
    { label: 'Beranda', shortLabel: 'Beranda', path: '/beranda', icon: 'home', module: 'dashboard' },
    { label: 'Personalia', shortLabel: 'Personel', path: '/personalia', icon: 'personnel', module: 'personalia' },
    { label: 'Persuratan', shortLabel: 'Surat', path: '/persuratan', icon: 'correspondence', module: 'persuratan' },
    { label: 'Pengaturan', shortLabel: 'Setelan', path: '/pengaturan', icon: 'settings', module: 'pengaturan' },
  ],
  koordinator_wilayah: [
    { label: 'Beranda', shortLabel: 'Beranda', path: '/beranda', icon: 'home', module: 'dashboard' },
    { label: 'Wilayah', shortLabel: 'Wilayah', path: '/wilayah', icon: 'regions', module: 'wilayah' },
    { label: 'Persetujuan', shortLabel: 'Setuju', path: '/persetujuan', icon: 'approval', module: 'persetujuan' },
    { label: 'LKL', shortLabel: 'LKL', path: '/laporan-kegiatan', icon: 'lkl', module: 'lkl' },
  ],
  duta: [
    { label: 'Beranda', shortLabel: 'Beranda', path: '/beranda', icon: 'home', module: 'dashboard' },
    { label: 'Tugas', shortLabel: 'Tugas', path: '/tugas-saya', icon: 'tasks', module: 'tugas' },
    { label: 'Proposal', shortLabel: 'Proposal', path: '/proposal', icon: 'proposal', module: 'proposal' },
    { label: 'LKL', shortLabel: 'LKL', path: '/laporan-kegiatan', icon: 'lkl', module: 'lkl' },
  ],
  alumni: [
    { label: 'Beranda', shortLabel: 'Beranda', path: '/beranda', icon: 'home', module: 'dashboard' },
    { label: 'Arsip', shortLabel: 'Arsip', path: '/arsip', icon: 'archive', module: 'arsip' },
    { label: 'Dokumen', shortLabel: 'Dokumen', path: '/dokumen', icon: 'documents', module: 'dokumen' },
    { label: 'Pengaturan', shortLabel: 'Profil', path: '/pengaturan', icon: 'settings', module: 'pengaturan' },
  ],
};

const FALLBACK_TABS: MobileBottomTabItem[] = [
  { label: 'Beranda', shortLabel: 'Beranda', path: '/beranda', icon: 'home', module: 'dashboard' },
  { label: 'Tugas', shortLabel: 'Tugas', path: '/tugas-saya', icon: 'tasks', module: 'tugas' },
  { label: 'Dokumen', shortLabel: 'Dokumen', path: '/dokumen', icon: 'documents', module: 'dokumen' },
  { label: 'Pengaturan', shortLabel: 'Setelan', path: '/pengaturan', icon: 'settings', module: 'pengaturan' },
];

export function resolveMobileBottomTabs(
  user: Pick<AuthUser, 'role'> | null | undefined,
  can: (module: ModuleCode, action?: PermissionAction) => boolean
): MobileBottomTabItem[] {
  if (!user) return [];
  const preferred = CANDIDATE_TABS[user.role] || FALLBACK_TABS;
  const filtered = preferred.filter((item) => !item.module || can(item.module, 'view'));

  if (filtered.length < 3) {
    const seen = new Set(filtered.map((f) => f.path));
    for (const item of FALLBACK_TABS) {
      if (!seen.has(item.path) && (!item.module || can(item.module, 'view'))) {
        filtered.push(item);
        seen.add(item.path);
      }
      if (filtered.length >= 4) break;
    }
  }

  return filtered.slice(0, 4);
}
