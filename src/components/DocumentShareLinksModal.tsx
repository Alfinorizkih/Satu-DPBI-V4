import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Globe, History, Link2, Lock, Plus, Shield, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Modal } from './ui/Overlay';
import { formatTanggalIndonesia, ROLE_LABELS } from '../lib/rbac';
import type { RoleCode } from '../lib/types';

interface ShareLinkItem {
  id: string;
  docSource: 'documents' | 'official_documents';
  documentId: string;
  tokenPrefix: string;
  visibilityMode: 'public' | 'login' | 'role';
  allowedRoles: string[];
  expiresAt: string | null;
  revokedAt?: string | null;
  revokedBy?: string | null;
  isActive: boolean;
  isExpired: boolean;
  accessCount: number;
  lastAccessedAt?: string | null;
  createdByName: string;
  createdAt: string;
}

interface ShareAccessLogRow {
  id: string;
  share_link_id: string | null;
  user_id: string | null;
  user_name: string | null;
  user_role: string | null;
  action: string;
  outcome: string;
  created_at: string;
}

const SHARE_ROLE_OPTIONS: RoleCode[] = [
  'super_admin',
  'wakil_super_admin',
  'sekretariat_nasional',
  'pengurus_nasional',
  'koordinator_wilayah',
  'duta',
  'penanggung_jawab',
  'alumni',
];

export function DocumentShareLinksModal({
  open,
  onClose,
  docSource,
  documentId,
  documentTitle,
}: {
  open: boolean;
  onClose: () => void;
  docSource: 'documents' | 'official_documents';
  documentId: string;
  documentTitle: string;
}) {
  const { notify } = useAuth();
  const [links, setLinks] = useState<ShareLinkItem[]>([]);
  const [accessLogs, setAccessLogs] = useState<ShareAccessLogRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const [visibilityMode, setVisibilityMode] = useState<'public' | 'login' | 'role'>('login');
  const [allowedRoles, setAllowedRoles] = useState<RoleCode[]>(['koordinator_wilayah', 'pengurus_nasional']);
  const [expiresInDays, setExpiresInDays] = useState<string>('30');
  const [justCreatedUrl, setJustCreatedUrl] = useState<string | null>(null);
  const [copiedJustCreated, setCopiedJustCreated] = useState(false);

  const endpointBase =
    docSource === 'official_documents'
      ? `/api/official-documents/${encodeURIComponent(documentId)}/share-links`
      : `/api/documents/${encodeURIComponent(documentId)}/share-links`;

  const load = async () => {
    if (!documentId) return;
    setLoading(true);
    try {
      const res = await apiGet<{ links: ShareLinkItem[]; accessLogs: ShareAccessLogRow[] }>(endpointBase);
      setLinks(res.links || []);
      setAccessLogs(res.accessLogs || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat tautan berbagi dokumen.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && documentId) {
      setJustCreatedUrl(null);
      setCopiedJustCreated(false);
      void load();
    }
  }, [open, documentId, docSource]);

  const toggleRole = (role: RoleCode) => {
    setAllowedRoles((prev) => (prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (visibilityMode === 'role' && allowedRoles.length === 0) {
      notify('Pilih minimal 1 peran untuk tautan berbagi khusus peran.', 'warning');
      return;
    }
    setCreating(true);
    try {
      const res = await apiPost<{ ok: boolean; link: ShareLinkItem; sharePath: string; shareUrl: string }>(
        endpointBase,
        {
          visibilityMode,
          allowedRoles: visibilityMode === 'role' ? allowedRoles : [],
          expiresInDays: expiresInDays ? Number(expiresInDays) : null,
        }
      );
      const clientOriginUrl =
        typeof window !== 'undefined' ? `${window.location.origin}${res.sharePath}` : res.shareUrl;
      setJustCreatedUrl(clientOriginUrl);
      setCopiedJustCreated(false);
      try {
        await navigator.clipboard?.writeText(clientOriginUrl);
        setCopiedJustCreated(true);
        notify('Tautan berbagi aman diterbitkan & disalin ke papan klip.', 'success');
      } catch {
        notify('Tautan berbagi aman diterbitkan.', 'success');
      }
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat tautan berbagi.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (linkId: string) => {
    setRevokingId(linkId);
    try {
      await apiDelete(`/api/documents/share-links/${encodeURIComponent(linkId)}`);
      notify('Tautan berbagi dicabut. Akses melalui tautan ini langsung ditutup.', 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencabut tautan berbagi.', 'error');
    } finally {
      setRevokingId(null);
    }
  };

  const visibilityLabel = (mode: string) =>
    mode === 'public' ? 'Publik (Siapa saja dengan tautan)' : mode === 'role' ? 'Khusus Peran Terpilih' : 'Wajib Login Akun DPBI';

  return (
    <Modal open={open} onClose={onClose} title={`Tautan Berbagi Dokumen — ${documentTitle}`} maxWidth="max-w-2xl">
      <div className="space-y-5 text-xs">
        <div className="rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50/70 dark:bg-sky-950/30 p-3.5 text-slate-700 dark:text-slate-200">
          <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-[#0284C7]" /> Kontrol Akses Tautan Berbagi Dokumen (v5.0.0)
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
            Setiap tautan memakai token unik bertandatangan server, tercatat pada log audit akses, dapat dibatasi kedaluwarsa, dan dapat dicabut seketika tanpa mengungkapkan jalur file server.
          </p>
        </div>

        <form onSubmit={handleCreate} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-white dark:bg-zinc-950/70">
          <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5 text-[#0284C7]" /> Terbitkan Tautan Berbagi Baru
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Mode Visibilitas</label>
              <select
                value={visibilityMode}
                onChange={(e) => setVisibilityMode(e.target.value as 'public' | 'login' | 'role')}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-zinc-950 px-3 py-2"
              >
                <option value="login">Wajib Login Akun SATU DPBI</option>
                <option value="role">Khusus Peran (Role) Tertentu</option>
                <option value="public">Publik Terbuka via Tautan Aman</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Masa Berlaku Tautan</label>
              <select
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-zinc-950 px-3 py-2"
              >
                <option value="7">7 Hari</option>
                <option value="14">14 Hari</option>
                <option value="30">30 Hari (Disarankan)</option>
                <option value="90">90 Hari</option>
                <option value="">Tanpa Kedaluwarsa</option>
              </select>
            </div>
          </div>

          {visibilityMode === 'role' && (
            <div className="space-y-1.5">
              <p className="font-semibold text-slate-700 dark:text-slate-300">Pilih Peran yang Diizinkan Membuka Dokumen:</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {SHARE_ROLE_OPTIONS.map((role) => (
                  <label key={role} className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={allowedRoles.includes(role)}
                      onChange={() => toggleRole(role)}
                    />
                    <span>{ROLE_LABELS[role] || role}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-60"
            >
              <Link2 className="w-3.5 h-3.5" /> {creating ? 'Menerbitkan...' : 'Terbitkan Tautan Berbagi'}
            </button>
          </div>
        </form>

        {justCreatedUrl && (
          <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 space-y-2">
            <p className="font-bold text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
              <Check className="w-4 h-4" /> Tautan Siap Dibagikan (Simpan sekarang, token lengkap hanya muncul sekali)
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                readOnly
                value={justCreatedUrl}
                className="flex-1 min-w-[200px] rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard?.writeText(justCreatedUrl);
                    setCopiedJustCreated(true);
                    notify('Tautan disalin.', 'success');
                  } catch {
                    notify(justCreatedUrl, 'info');
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
              >
                <Copy className="w-3.5 h-3.5" /> {copiedJustCreated ? 'Tersalin' : 'Salin'}
              </button>
              <a
                href={justCreatedUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-400 text-emerald-800 dark:text-emerald-200 font-semibold"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Buka
              </a>
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900 dark:text-white">Daftar Tautan Berbagi ({links.length})</h3>
            {loading && <span className="text-[11px] text-slate-400">Memuat...</span>}
          </div>
          {links.length === 0 ? (
            <p className="text-slate-500 py-2">Belum ada tautan berbagi diterbitkan untuk dokumen ini.</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-xl overflow-hidden">
              {links.map((lk) => {
                const statusLabel = !lk.isActive
                  ? lk.isExpired
                    ? 'Kedaluwarsa'
                    : 'Dicabut'
                  : 'Aktif';
                return (
                  <div key={lk.id} className="p-3 bg-white dark:bg-zinc-950/60 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {lk.visibilityMode === 'public' ? (
                          <Globe className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Lock className="w-3.5 h-3.5 text-[#0284C7]" />
                        )}
                        <span className="font-mono font-bold text-slate-900 dark:text-white">
                          /share/dokumen/{lk.tokenPrefix}…
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            lk.isActive
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-slate-200 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400'
                          }`}
                        >
                          {statusLabel}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {visibilityLabel(lk.visibilityMode)}
                        {lk.visibilityMode === 'role' && lk.allowedRoles.length > 0
                          ? ` (${lk.allowedRoles.map((r) => ROLE_LABELS[r as RoleCode] || r).join(', ')})`
                          : ''}
                        {' · '}Dibuka {lk.accessCount}× · Dibuat {lk.createdByName} ({formatTanggalIndonesia(lk.createdAt, true)})
                      </p>
                      {lk.expiresAt && (
                        <p className="text-[11px] text-slate-400">
                          Berlaku hingga: {formatTanggalIndonesia(lk.expiresAt, true)}
                        </p>
                      )}
                    </div>
                    {lk.isActive && (
                      <button
                        type="button"
                        disabled={revokingId === lk.id}
                        onClick={() => handleRevoke(lk.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> {revokingId === lk.id ? 'Mencabut...' : 'Cabut Tautan'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <h3 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <History className="w-3.5 h-3.5 text-[#0284C7]" /> Jejak Akses Tautan Berbagi Terbaru
          </h3>
          {accessLogs.length === 0 ? (
            <p className="text-slate-500">Belum ada aktivitas akses tautan.</p>
          ) : (
            <div className="max-h-40 overflow-y-auto divide-y divide-slate-200/70 dark:divide-zinc-800 rounded-xl border border-slate-200 dark:border-zinc-800">
              {accessLogs.map((log) => (
                <div key={log.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {log.user_name || 'Pengunjung Publik'}
                    </span>
                    <span className="text-slate-500">
                      {' '}· {log.action} ({log.outcome})
                    </span>
                  </div>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {formatTanggalIndonesia(log.created_at, true)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
