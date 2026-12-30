import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { PRIVATE_STORAGE_DIR } from './db';
import { sha256 } from './security';

export interface StorageProviderCapabilities {
  adapterMode: 'local_private' | 's3_compatible';
  active: boolean;
  configured: boolean;
  providerLabel: string;
  note: string;
}

export interface StorageAdapterPutParams {
  tenantId: string;
  bucketSlug: string;
  objectKey: string;
  originalName: string;
  mimeType: string;
  buffer: Buffer;
}

export interface StorageProviderAdapter {
  readonly mode: 'local_private' | 's3_compatible';
  getCapabilities(): StorageProviderCapabilities;
  writeObject(params: StorageAdapterPutParams): { storedName: string; sizeBytes: number; checksumSha256: string };
  readObject(storedName: string): Buffer | null;
  deleteObjectPhysical(storedName: string): boolean;
}

export class LocalPrivateStorageAdapter implements StorageProviderAdapter {
  public readonly mode = 'local_private' as const;

  public getCapabilities(): StorageProviderCapabilities {
    return {
      adapterMode: 'local_private',
      active: true,
      configured: true,
      providerLabel: 'Local Private Filesystem (PRIVATE_STORAGE_DIR)',
      note: 'Berkas disimpan terisolasi di luar webroot dengan pemeriksaan path traversal & SHA-256.',
    };
  }

  public writeObject(params: StorageAdapterPutParams): {
    storedName: string;
    sizeBytes: number;
    checksumSha256: string;
  } {
    fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
    const safeName = path
      .basename(params.originalName || 'file')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .slice(0, 72);
    const tenantTag = params.tenantId.replace(/[^a-zA-Z0-9_-]+/g, '').slice(0, 18);
    const bucketTag = params.bucketSlug.replace(/[^a-zA-Z0-9_-]+/g, '').slice(0, 18);
    const storedName = `plt-${tenantTag}-${bucketTag}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeName}`;
    const resolvedBase = path.resolve(PRIVATE_STORAGE_DIR);
    const fullPath = path.resolve(resolvedBase, storedName);
    if (!fullPath.startsWith(resolvedBase + path.sep)) {
      throw new Error('Path penyimpanan tidak sah.');
    }
    fs.writeFileSync(fullPath, params.buffer);
    return {
      storedName,
      sizeBytes: params.buffer.length,
      checksumSha256: sha256(params.buffer),
    };
  }

  public readObject(storedName: string): Buffer | null {
    const resolvedBase = path.resolve(PRIVATE_STORAGE_DIR);
    const fullPath = path.resolve(resolvedBase, path.basename(String(storedName || '')));
    if (!fullPath.startsWith(resolvedBase + path.sep) || !fs.existsSync(fullPath)) {
      return null;
    }
    return fs.readFileSync(fullPath);
  }

  public deleteObjectPhysical(storedName: string): boolean {
    const resolvedBase = path.resolve(PRIVATE_STORAGE_DIR);
    const fullPath = path.resolve(resolvedBase, path.basename(String(storedName || '')));
    if (!fullPath.startsWith(resolvedBase + path.sep) || !fs.existsSync(fullPath)) {
      return false;
    }
    fs.unlinkSync(fullPath);
    return true;
  }
}

export class S3CompatibleStorageAdapter implements StorageProviderAdapter {
  public readonly mode = 's3_compatible' as const;

  public getCapabilities(): StorageProviderCapabilities {
    const endpoint = String(process.env.PLATFORM_S3_ENDPOINT || '').trim();
    const bucket = String(process.env.PLATFORM_S3_BUCKET || '').trim();
    const key = String(process.env.PLATFORM_S3_ACCESS_KEY || '').trim();
    const configured = Boolean(endpoint && bucket && key);
    return {
      adapterMode: 's3_compatible',
      active: false,
      configured,
      providerLabel: 'S3-Compatible Object Storage Adapter',
      note: configured
        ? 'Variabel lingkungan S3 terdeteksi; adapter lokal tetap menjadi fallback aman hingga SDK S3 diaktifkan.'
        : 'Belum terkonfigurasi pada environment hosting saat ini (PLATFORM_S3_ENDPOINT/BUCKET/ACCESS_KEY kosong). Tidak menjalankan simulasi palsu.',
    };
  }

  public writeObject(): never {
    throw Object.assign(
      new Error('Object storage S3-compatible belum dikonfigurasi pada server hosting saat ini.'),
      { statusCode: 501, code: 'S3_ADAPTER_NOT_CONFIGURED' }
    );
  }

  public readObject(): never {
    throw Object.assign(
      new Error('Object storage S3-compatible belum dikonfigurasi pada server hosting saat ini.'),
      { statusCode: 501, code: 'S3_ADAPTER_NOT_CONFIGURED' }
    );
  }

  public deleteObjectPhysical(): boolean {
    return false;
  }
}

export const localPlatformStorage = new LocalPrivateStorageAdapter();
export const s3PlatformStorageScaffold = new S3CompatibleStorageAdapter();

export function getStorageAdapterOverview(): StorageProviderCapabilities[] {
  return [localPlatformStorage.getCapabilities(), s3PlatformStorageScaffold.getCapabilities()];
}

export function normalizeObjectKeyPath(rawFolder: string | undefined, fileName: string): {
  folderPath: string;
  objectKey: string;
  cleanFileName: string;
} {
  const cleanFileName = path
    .basename(String(fileName || 'berkas').trim())
    .replace(/[\r\n\0]/g, '')
    .slice(0, 120) || 'berkas';
  const rawSegs = String(rawFolder || '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && s !== '.' && s !== '..');
  const folderPath = rawSegs.length > 0 ? `/${rawSegs.join('/')}/` : '/';
  const objectKey = rawSegs.length > 0 ? `${rawSegs.join('/')}/${cleanFileName}` : cleanFileName;
  return { folderPath, objectKey, cleanFileName };
}

export function findPlatformObjectReferences(
  db: DatabaseSync,
  objectId: string,
  storedFileId: string
): Array<{ source: string; refId: string; detail: string }> {
  const refs: Array<{ source: string; refId: string; detail: string }> = [];

  // Check explicit reference array on the object itself
  const objRow = db
    .prepare('SELECT referenced_by_json FROM platform_storage_objects WHERE id = ? LIMIT 1')
    .get(objectId) as { referenced_by_json?: string } | undefined;
  if (objRow?.referenced_by_json) {
    try {
      const parsed = JSON.parse(objRow.referenced_by_json) as unknown[];
      if (Array.isArray(parsed)) {
        for (const r of parsed) {
          refs.push({ source: 'application_reference', refId: String(r), detail: `Direferensikan oleh ${String(r)}` });
        }
      }
    } catch {
      // ignore
    }
  }

  // Check selection announcements / export / import / official docs sharing same stored_file_id
  try {
    const selAnn = db
      .prepare('SELECT id, title FROM selection_announcements WHERE attachment_file_id IN (?, ?) LIMIT 5')
      .all(objectId, storedFileId) as Array<{ id: string; title: string }>;
    for (const a of selAnn) {
      refs.push({ source: 'selection_announcements', refId: a.id, detail: `Pengumuman Seleksi: ${a.title}` });
    }
  } catch {
    // ignore
  }

  try {
    const appLogo = db
      .prepare('SELECT id, name FROM api_tenants WHERE logo_file_id IN (?, ?) LIMIT 5')
      .all(objectId, storedFileId) as Array<{ id: string; name: string }>;
    for (const t of appLogo) {
      refs.push({ source: 'api_tenants', refId: t.id, detail: `Logo Aplikasi: ${t.name}` });
    }
  } catch {
    // ignore
  }

  try {
    const offDocs = db
      .prepare('SELECT id, title FROM official_documents WHERE deleted_at IS NULL AND (active_file_id = ? OR final_file_id = ?) LIMIT 5')
      .all(storedFileId, storedFileId) as Array<{ id: string; title: string }>;
    for (const d of offDocs) {
      refs.push({ source: 'official_documents', refId: d.id, detail: `Dokumen Resmi: ${d.title}` });
    }
  } catch {
    // ignore
  }

  return refs;
}

export function isStoredFileReferencedElsewhere(db: DatabaseSync, storedFileId: string, excludingObjectId?: string): boolean {
  const otherObj = excludingObjectId
    ? db
        .prepare('SELECT 1 FROM platform_storage_objects WHERE stored_file_id = ? AND id != ? LIMIT 1')
        .get(storedFileId, excludingObjectId)
    : db.prepare('SELECT 1 FROM platform_storage_objects WHERE stored_file_id = ? LIMIT 1').get(storedFileId);
  if (otherObj) return true;

  const versionRef = db
    .prepare('SELECT 1 FROM platform_storage_versions WHERE stored_file_id = ? AND object_id != ? LIMIT 1')
    .get(storedFileId, excludingObjectId || '');
  if (versionRef) return true;

  const docRef = db
    .prepare('SELECT 1 FROM official_documents WHERE active_file_id = ? OR final_file_id = ? LIMIT 1')
    .get(storedFileId, storedFileId);
  if (docRef) return true;

  const tenantFileRef = db
    .prepare('SELECT 1 FROM api_tenant_files WHERE stored_file_id = ? LIMIT 1')
    .get(storedFileId);
  if (tenantFileRef) return true;

  return false;
}

export function computeSignedUrlTokenHash(rawToken: string): string {
  return crypto.createHash('sha256').update(String(rawToken || ''), 'utf8').digest('hex');
}
