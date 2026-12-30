import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import {
  BACKUP_STORAGE_DIR,
  cleanupSqliteSidecarFiles,
  createWalSafeSqliteSnapshot,
  DB_PATH,
  getDb,
  PRIVATE_STORAGE_DIR,
  PUBLIC_BANNERS_DIR,
  resetDbConnection,
  verifySqliteSnapshotIntegrity,
} from './db';
import {
  authenticatePlatformGateway,
  type PlatformGatewayReq,
  recordPlatformAudit,
  requireSuperAdminOnly,
  sendPlatformEnvelope,
} from './routes_platform_core';
import { type AuthenticatedRequest, readAppVersion, requireAuth, sha256, writeAuditLog } from './security';

let platformBackupMutex = false;

function resolveBackupFileSafe(rawName: string): string {
  const clean = path.basename(String(rawName || '').trim());
  const base = path.resolve(BACKUP_STORAGE_DIR);
  const full = path.resolve(base, clean);
  if (!clean || clean !== String(rawName || '').trim() || !full.startsWith(`${base}${path.sep}`)) {
    throw Object.assign(new Error('Nama arsip backup tidak sah.'), { statusCode: 403 });
  }
  return full;
}

async function createVerifiedWalBackupArchive(
  db: DatabaseSync,
  actorName: string,
  backupType: 'manual' | 'scheduled' | 'rollback' | 'api_trigger'
): Promise<{ id: string; backupName: string; sizeBytes: number; checksum: string; integrityCheck: string }> {
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const prefix = backupType === 'rollback' ? 'pre_restore_rollback' : 'satu_dpbi_platform_backup';
  const backupName = `${prefix}_${stamp}.zip`;
  const zip = new JSZip();

  let integrityCheck = 'ok';
  if (fs.existsSync(DB_PATH)) {
    const tmpSnap = path.join(BACKUP_STORAGE_DIR, `tmp_plat_${crypto.randomBytes(6).toString('hex')}.sqlite`);
    try {
      createWalSafeSqliteSnapshot(db, tmpSnap);
      const check = verifySqliteSnapshotIntegrity(tmpSnap);
      integrityCheck = check.integrityCheck;
      if (!check.ok) {
        throw new Error(`Snapshot gagal PRAGMA integrity_check (${check.integrityCheck}, fk=${check.foreignKeyViolations}).`);
      }
      zip.file('database.sqlite', fs.readFileSync(tmpSnap));
    } finally {
      if (fs.existsSync(tmpSnap)) fs.unlinkSync(tmpSnap);
    }
  }

  let includedFiles = 0;
  const addDir = (folder: JSZip | null, dirPath: string, skipDirs: string[] = []) => {
    if (!folder || !fs.existsSync(dirPath)) return;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (skipDirs.includes(entry.name)) continue;
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        addDir(folder.folder(entry.name), full, []);
      } else if (entry.isFile()) {
        folder.file(entry.name, fs.readFileSync(full));
        includedFiles += 1;
      }
    }
  };
  addDir(zip.folder('private_files'), PRIVATE_STORAGE_DIR, ['backups']);
  addDir(zip.folder('public_banners'), PUBLIC_BANNERS_DIR);

  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        createdAt: now.toISOString(),
        version: readAppVersion(),
        backupType,
        walSafeSnapshot: true,
        integrityCheck,
        includedFiles,
        createdBy: actorName,
      },
      null,
      2
    )
  );

  const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const outPath = resolveBackupFileSafe(backupName);
  fs.writeFileSync(outPath, zipBuf);
  const checksum = sha256(zipBuf);
  const id = `bkp-${crypto.randomUUID().slice(0, 12)}`;

  db.prepare(
    `INSERT INTO backups (id, backup_name, backup_type, size_bytes, checksum_sha256, status, notes, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, 'berhasil', ?, ?, ?)`
  ).run(
    id,
    backupName,
    backupType,
    zipBuf.length,
    checksum,
    `WAL-safe backup terverifikasi (integrity=${integrityCheck}, files=${includedFiles}).`,
    actorName,
    now.toISOString()
  );

  return { id, backupName, sizeBytes: zipBuf.length, checksum, integrityCheck };
}

async function verifyBackupArchiveDeep(
  filePath: string,
  expectedSha256: string
): Promise<{
  sha256Valid: boolean;
  actualSha256: string;
  hasDatabase: boolean;
  sqliteIntegrityOk: boolean;
  integrityCheck: string;
  foreignKeyViolations: number;
  schemaVersion: number | null;
  compatible: boolean;
}> {
  const buf = fs.readFileSync(filePath);
  const actualSha256 = sha256(buf);
  const sha256Valid = actualSha256 === expectedSha256;
  const zip = await JSZip.loadAsync(buf);
  const dbEntry = zip.file('database.sqlite');
  if (!dbEntry) {
    return {
      sha256Valid,
      actualSha256,
      hasDatabase: false,
      sqliteIntegrityOk: false,
      integrityCheck: 'missing database.sqlite',
      foreignKeyViolations: 0,
      schemaVersion: null,
      compatible: false,
    };
  }
  const dbBuf = await dbEntry.async('nodebuffer');
  const tmpFile = path.join(BACKUP_STORAGE_DIR, `tmp_verify_${crypto.randomBytes(6).toString('hex')}.sqlite`);
  try {
    fs.writeFileSync(tmpFile, dbBuf);
    const integ = verifySqliteSnapshotIntegrity(tmpFile);
    const { DatabaseSync } = await import('node:sqlite');
    const checkDb = new DatabaseSync(tmpFile, { readOnly: true });
    let schemaVersion: number | null = null;
    try {
      const row = checkDb.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v?: number } | undefined;
      schemaVersion = row?.v !== undefined && row?.v !== null ? Number(row.v) : null;
    } finally {
      checkDb.close();
    }
    return {
      sha256Valid,
      actualSha256,
      hasDatabase: true,
      sqliteIntegrityOk: integ.ok,
      integrityCheck: integ.integrityCheck,
      foreignKeyViolations: integ.foreignKeyViolations,
      schemaVersion,
      compatible: sha256Valid && integ.ok && schemaVersion !== null && schemaVersion >= 40,
    };
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
}

export function registerPlatformReliabilityRoutes(app: Express): void {
  // ==================== PRIORITY 6: VERIFIED BACKUP & RESTORE ====================

  app.get('/api/admin/api/backups', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM backups ORDER BY created_at DESC LIMIT 80').all() as Array<Record<string, unknown>>;
    const items = rows.map((r) => {
      const filePath = path.join(BACKUP_STORAGE_DIR, path.basename(String(r.backup_name || '')));
      const fileExists = fs.existsSync(filePath);
      const createdMs = Date.parse(String(r.created_at || ''));
      const ageDays = Number.isFinite(createdMs) ? Math.max(0, Math.floor((Date.now() - createdMs) / 86_400_000)) : 0;
      return {
        ...r,
        fileExists,
        ageDays,
      };
    });
    res.json({
      backups: items,
      storageDir: BACKUP_STORAGE_DIR,
      retentionPolicyDays: 30,
      walMode: 'WAL (VACUUM INTO snapshot + integrity_check + pre-restore rollback)',
    });
  });

  app.post('/api/admin/api/backups/create', requireAuth, requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response) => {
    if (platformBackupMutex) {
      res.status(409).json({ error: 'Operasi backup lain sedang berjalan.' });
      return;
    }
    platformBackupMutex = true;
    const db = getDb();
    try {
      const created = await createVerifiedWalBackupArchive(db, req.authUser!.fullName, 'manual');
      writeAuditLog(db, req.authUser!, 'CREATE_PLATFORM_BACKUP', 'backup', created.backupName, 'berhasil');
      res.status(201).json({ ok: true, ...created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membuat backup terverifikasi.' });
    } finally {
      platformBackupMutex = false;
    }
  });

  app.post('/api/admin/api/backups/:id/verify', requireAuth, requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const b = db.prepare('SELECT * FROM backups WHERE id = ? LIMIT 1').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!b) {
      res.status(404).json({ error: 'Arsip backup tidak ditemukan.' });
      return;
    }
    let filePath: string;
    try {
      filePath = resolveBackupFileSafe(String(b.backup_name));
    } catch (err: any) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Path backup tidak sah.' });
      return;
    }
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Berkas fisik backup tidak tersedia.' });
      return;
    }
    try {
      const verification = await verifyBackupArchiveDeep(filePath, String(b.checksum_sha256));
      writeAuditLog(
        db,
        req.authUser!,
        'VERIFY_PLATFORM_BACKUP',
        'backup',
        String(b.backup_name),
        verification.compatible ? 'berhasil' : 'gagal',
        `sha=${verification.sha256Valid}; integ=${verification.integrityCheck}; schema=${verification.schemaVersion}`
      );
      res.json({ ok: true, backupId: String(b.id), backupName: String(b.backup_name), ...verification });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Arsip backup rusak atau tidak dapat dibaca.' });
    }
  });

  app.post('/api/admin/api/backups/:id/restore', requireAuth, requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response) => {
    if (req.body?.confirmed !== true) {
      res.status(422).json({ error: 'Konfirmasi eksplisit (confirmed: true) wajib sebelum restore.' });
      return;
    }
    if (platformBackupMutex) {
      res.status(409).json({ error: 'Operasi backup/restore lain sedang berjalan.' });
      return;
    }
    platformBackupMutex = true;
    try {
      const db = getDb();
      const b = db.prepare('SELECT * FROM backups WHERE id = ? LIMIT 1').get(String(req.params.id)) as Record<string, unknown> | undefined;
      if (!b) {
        res.status(404).json({ error: 'Arsip backup tidak ditemukan.' });
        return;
      }
      const filePath = resolveBackupFileSafe(String(b.backup_name));
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Berkas fisik backup tidak ditemukan.' });
        return;
      }
      const check = await verifyBackupArchiveDeep(filePath, String(b.checksum_sha256));
      if (!check.compatible) {
        res.status(422).json({
          error: `Backup gagal verifikasi pra-restore (sha256=${check.sha256Valid}, integrity=${check.integrityCheck}, schema=${check.schemaVersion}). Pemulihan dibatalkan.`,
          verification: check,
        });
        return;
      }
      // Create automatic pre-restore rollback snapshot BEFORE swapping live DB
      const rollback = await createVerifiedWalBackupArchive(db, req.authUser!.fullName, 'rollback');

      const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
      const dbBuf = await zip.file('database.sqlite')!.async('nodebuffer');
      resetDbConnection();
      cleanupSqliteSidecarFiles(DB_PATH);
      fs.writeFileSync(DB_PATH, dbBuf);
      const freshDb = getDb();

      freshDb
        .prepare(
          `INSERT OR IGNORE INTO backups (id, backup_name, backup_type, size_bytes, checksum_sha256, status, notes, created_by, created_at)
           VALUES (?, ?, 'rollback', ?, ?, 'berhasil', ?, ?, ?)`
        )
        .run(
          rollback.id,
          rollback.backupName,
          rollback.sizeBytes,
          rollback.checksum,
          `Pre-restore snapshot otomatis sebelum pemulihan dari ${String(b.backup_name)}.`,
          req.authUser!.fullName,
          new Date().toISOString()
        );

      writeAuditLog(
        freshDb,
        req.authUser!,
        'RESTORE_VERIFIED_BACKUP',
        'backup',
        String(b.backup_name),
        'berhasil',
        `Pre-restore rollback tersimpan: ${rollback.backupName}`
      );
      res.json({
        ok: true,
        restoredBackupName: String(b.backup_name),
        preRestoreRollback: rollback,
        verification: check,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Restore terverifikasi gagal.' });
    } finally {
      platformBackupMutex = false;
    }
  });

  app.get('/api/v1/platform/backups/status', authenticatePlatformGateway('backup:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const latest = db
      .prepare('SELECT id, backup_name, backup_type, size_bytes, status, created_at FROM backups ORDER BY created_at DESC LIMIT 10')
      .all();
    sendPlatformEnvelope(req, res, { backups: latest }, { tenant: ctx.tenantSlug });
  });

  app.post('/api/v1/platform/backups/trigger', authenticatePlatformGateway('backup:trigger'), async (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    if (ctx.keyType !== 'server_secret') {
      res.status(403).json({ success: false, error: { code: 'SERVER_KEY_REQUIRED', message: 'Hanya server_secret key yang dapat memicu backup.' } });
      return;
    }
    const created = await createVerifiedWalBackupArchive(getDb(), `API:${ctx.tenantSlug}`, 'api_trigger');
    recordPlatformAudit(getDb(), `key:${ctx.keyPrefix}`, 'API_TRIGGER_BACKUP', 'backups', created.id, created.backupName, ctx.integrationId);
    sendPlatformEnvelope(req, res, created, { tenant: ctx.tenantSlug }, 201);
  });

  // ==================== PRIORITY 6: INCIDENT MANAGEMENT & ALERTING ====================

  app.get('/api/admin/api/incidents', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const incidents = db.prepare('SELECT * FROM platform_incidents ORDER BY started_at DESC LIMIT 100').all();
    res.json({ incidents });
  });

  app.post('/api/admin/api/incidents', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    const affectedService = String(b.affectedService || 'API Gateway').trim();
    if (title.length < 4) {
      res.status(422).json({ error: 'Judul insiden minimal 4 karakter.' });
      return;
    }
    const now = new Date().toISOString();
    const id = `inc-${crypto.randomUUID().slice(0, 10)}`;
    const code = `INC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    db.prepare(
      `INSERT INTO platform_incidents (id, incident_code, severity, affected_service, title, description, action_taken, root_cause, follow_up, owner_name, status, started_at, detected_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      code,
      ['kritis', 'tinggi', 'sedang', 'rendah'].includes(String(b.severity)) ? String(b.severity) : 'sedang',
      affectedService,
      title,
      String(b.description || ''),
      String(b.actionTaken || ''),
      String(b.rootCause || ''),
      String(b.followUp || ''),
      String(b.ownerName || req.authUser!.fullName),
      ['Investigating', 'Identified', 'Monitoring', 'Resolved'].includes(String(b.status)) ? String(b.status) : 'Investigating',
      String(b.startedAt || now),
      now,
      now,
      now
    );
    writeAuditLog(db, req.authUser!, 'CREATE_PLATFORM_INCIDENT', 'platform_incident', code, 'berhasil', title);
    res.status(201).json({ ok: true, id, incidentCode: code });
  });

  app.patch('/api/admin/api/incidents/:id', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM platform_incidents WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Insiden tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const nextStatus = ['Investigating', 'Identified', 'Monitoring', 'Resolved'].includes(String(b.status))
      ? String(b.status)
      : String(existing.status);
    const now = new Date().toISOString();
    const resolvedAt = nextStatus === 'Resolved' ? String(existing.resolved_at || now) : null;
    db.prepare(
      `UPDATE platform_incidents
       SET severity = ?, affected_service = ?, title = ?, description = ?, action_taken = ?, root_cause = ?, follow_up = ?, owner_name = ?, status = ?, resolved_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.severity !== undefined ? String(b.severity) : String(existing.severity),
      b.affectedService !== undefined ? String(b.affectedService) : String(existing.affected_service),
      b.title !== undefined ? String(b.title) : String(existing.title),
      b.description !== undefined ? String(b.description) : String(existing.description),
      b.actionTaken !== undefined ? String(b.actionTaken) : String(existing.action_taken),
      b.rootCause !== undefined ? String(b.rootCause) : String(existing.root_cause),
      b.followUp !== undefined ? String(b.followUp) : String(existing.follow_up),
      b.ownerName !== undefined ? String(b.ownerName) : String(existing.owner_name),
      nextStatus,
      resolvedAt,
      now,
      id
    );
    writeAuditLog(db, req.authUser!, 'UPDATE_PLATFORM_INCIDENT', 'platform_incident', String(existing.incident_code), 'berhasil', `status=${nextStatus}`);
    res.json({ ok: true, id, status: nextStatus, resolvedAt });
  });

  app.get('/api/admin/api/alerts', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rules = db.prepare('SELECT * FROM platform_alert_rules ORDER BY created_at ASC').all();
    const alerts = db.prepare('SELECT * FROM platform_alerts ORDER BY created_at DESC LIMIT 80').all();
    res.json({ rules, alerts });
  });

  app.post('/api/admin/api/alerts/rules', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const b = req.body ?? {};
    const ruleKey = String(b.ruleKey || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_');
    const title = String(b.title || '').trim();
    const metricKey = String(b.metricKey || '').trim();
    const thresholdValue = Number(b.thresholdValue ?? 0);
    if (!ruleKey || !title || !metricKey || !Number.isFinite(thresholdValue)) {
      res.status(422).json({ error: 'ruleKey, title, metricKey, dan thresholdValue numerik wajib diisi.' });
      return;
    }
    const now = new Date().toISOString();
    const existing = db.prepare('SELECT id FROM platform_alert_rules WHERE rule_key = ? LIMIT 1').get(ruleKey) as { id: string } | undefined;
    if (existing) {
      db.prepare('UPDATE platform_alert_rules SET title = ?, metric_key = ?, threshold_value = ?, severity = ?, enabled = ?, updated_at = ? WHERE id = ?').run(
        title,
        metricKey,
        thresholdValue,
        String(b.severity || 'sedang'),
        b.enabled === false ? 0 : 1,
        now,
        existing.id
      );
      res.json({ ok: true, id: existing.id, ruleKey });
      return;
    }
    const id = `arule-${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO platform_alert_rules (id, rule_key, title, metric_key, threshold_value, severity, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, ruleKey, title, metricKey, thresholdValue, String(b.severity || 'sedang'), b.enabled === false ? 0 : 1, now, now);
    res.status(201).json({ ok: true, id, ruleKey });
  });

  app.post('/api/admin/api/alerts/evaluate', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rules = db.prepare('SELECT * FROM platform_alert_rules WHERE enabled = 1').all() as Array<Record<string, unknown>>;
    const sinceIso = new Date(Date.now() - 86_400_000).toISOString();

    const s5xx = Number(
      (db.prepare('SELECT COUNT(*) AS c FROM api_usage_logs WHERE status_code >= 500 AND created_at >= ?').get(sinceIso) as { c: number })?.c || 0
    );
    const dlqCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM platform_jobs WHERE status = 'dead_lettered'").get() as { c: number })?.c || 0
    );
    const whFails = Number(
      (db.prepare('SELECT COUNT(*) AS c FROM api_tenant_webhook_logs WHERE success = 0 AND created_at >= ?').get(sinceIso) as { c: number })?.c || 0
    );
    const storageMb =
      Number(
        (db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS b FROM platform_storage_objects WHERE soft_deleted_at IS NULL').get() as { b: number })?.b || 0
      ) /
      (1024 * 1024);

    const metrics: Record<string, number> = {
      api_5xx_24h: s5xx,
      queue_dead_letter: dlqCount,
      webhook_failures_24h: whFails,
      platform_storage_mb: Math.round(storageMb * 100) / 100,
    };

    const triggered: Array<{ ruleKey: string; metricValue: number }> = [];
    const now = new Date().toISOString();
    for (const r of rules) {
      const mKey = String(r.metric_key);
      const val = metrics[mKey];
      if (val === undefined) continue;
      const threshold = Number(r.threshold_value);
      if (val >= threshold) {
        const existingOpen = db
          .prepare("SELECT id FROM platform_alerts WHERE rule_key = ? AND status = 'open' LIMIT 1")
          .get(String(r.rule_key)) as { id: string } | undefined;
        if (!existingOpen) {
          db.prepare(
            `INSERT INTO platform_alerts (id, rule_key, severity, title, message, metric_value, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`
          ).run(
            `alrt-${crypto.randomUUID().slice(0, 10)}`,
            String(r.rule_key),
            String(r.severity || 'sedang'),
            String(r.title),
            `Metrik '${mKey}' mencapai ${val} (ambang >= ${threshold}).`,
            val,
            now
          );
          triggered.push({ ruleKey: String(r.rule_key), metricValue: val });
        }
      }
    }

    res.json({ ok: true, metrics, evaluatedRules: rules.length, newlyTriggered: triggered });
  });

  app.post('/api/admin/api/alerts/:id/acknowledge', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id || '').trim();
    const upd = db
      .prepare("UPDATE platform_alerts SET status = 'acknowledged', acknowledged_by = ?, acknowledged_at = ? WHERE id = ?")
      .run(req.authUser!.fullName, new Date().toISOString(), id);
    if (Number(upd.changes || 0) === 0) {
      res.status(404).json({ error: 'Alert tidak ditemukan.' });
      return;
    }
    res.json({ ok: true, id });
  });
}
