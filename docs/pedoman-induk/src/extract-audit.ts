import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../../server/db';
import { BASE_ROLE_PERMISSIONS, OFFICIAL_BIDANGS } from '../../../src/lib/rbac';

const db = getDb();

// 1. All SQLite tables + columns + foreign keys + indexes
const tableNames = (
  db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all() as { name: string }[]
).map((r) => r.name);

const tables = tableNames.map((name) => {
  const cols = db.prepare(`PRAGMA table_info("${name}")`).all() as Array<{
    cid: number; name: string; type: string; notnull: number; dflt_value: string | null; pk: number;
  }>;
  const fks = db.prepare(`PRAGMA foreign_key_list("${name}")`).all() as Array<{
    table: string; from: string; to: string; on_delete: string;
  }>;
  const idxs = db.prepare(`PRAGMA index_list("${name}")`).all() as Array<{
    name: string; unique: number;
  }>;
  return {
    name,
    columnCount: cols.length,
    columns: cols.map((c) => ({ name: c.name, type: c.type || 'TEXT', pk: !!c.pk, notnull: !!c.notnull })),
    foreignKeys: fks.map((f) => `${f.from} -> ${f.table}.${f.to}${f.on_delete ? ` (${f.on_delete})` : ''}`),
    indexCount: idxs.length,
  };
});

// 2. Migrations 1..41
const migrations = db.prepare(`SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC`).all() as Array<{
  version: number; name: string; applied_at: string;
}>;

// 3. Automation Jobs (19) & Automation Rules (14)
const automationJobs = db.prepare(`SELECT * FROM automation_jobs ORDER BY 1`).all();
const automationRules = db.prepare(`SELECT * FROM automation_rules ORDER BY 1`).all();

// 4. Official Document Types & Certificate Types & Org Units & Approval Rules
const officialDocTypes = db.prepare(`SELECT * FROM official_document_types ORDER BY 1`).all();
const certTypes = db.prepare(`SELECT * FROM document_certificate_types ORDER BY 1`).all();
const orgUnits = db.prepare(`SELECT * FROM organization_units ORDER BY 1`).all();
const approvalMatrixRules = db.prepare(`SELECT * FROM approval_matrix_rules ORDER BY id`).all();
const roleDocRequirements = db.prepare(`SELECT * FROM role_document_requirements ORDER BY id`).all();

// 5. Email Templates (names, category, subject — omit body HTML for compactness) & System Settings (keys ONLY, omit value!)
const emailTemplates = (db.prepare(`SELECT * FROM email_templates ORDER BY 1`).all() as Array<Record<string, unknown>>).map((r) => {
  const { body_html, html_body, body, text_body, ...rest } = r;
  return rest;
});
const systemSettingsKeys = (db.prepare(`SELECT * FROM system_settings ORDER BY 1`).all() as Array<Record<string, unknown>>).map((r) => {
  const { value, setting_value, secret_value, ...rest } = r;
  return rest;
});
const provincesCount = (db.prepare(`SELECT COUNT(*) as c FROM provinces`).get() as { c: number }).c;

// 6. MySQL reference table count
const mysqlSqlPath = path.resolve(process.cwd(), 'database/schema_mysql.sql');
let mysqlTableCount = 0;
if (fs.existsSync(mysqlSqlPath)) {
  const mysqlSql = fs.readFileSync(mysqlSqlPath, 'utf8');
  mysqlTableCount = (mysqlSql.match(/CREATE TABLE IF NOT EXISTS/gi) || []).length;
}

// 7. Scan Express Endpoints across server.ts and server/routes*.ts
const routeFiles = ['server.ts', ...fs.readdirSync(path.resolve(process.cwd(), 'server')).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => `server/${f}`)];
const endpointRegex = /\b(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*['"`]([^'"`]+)['"`]/g;
const endpoints: Array<{ method: string; path: string; file: string }> = [];
const envVarSet = new Set<string>();
const envRegex = /process\.env\.([A-Z0-9_]+)/g;

for (const rf of routeFiles) {
  const full = path.resolve(process.cwd(), rf);
  if (!fs.existsSync(full)) continue;
  const content = fs.readFileSync(full, 'utf8');
  let m: RegExpExecArray | null;
  endpointRegex.lastIndex = 0;
  while ((m = endpointRegex.exec(content)) !== null) {
    endpoints.push({ method: m[1].toUpperCase(), path: m[2], file: rf });
  }
  envRegex.lastIndex = 0;
  while ((m = envRegex.exec(content)) !== null) {
    envVarSet.add(m[1]);
  }
}

// Also scan .env.example keys (NAMES ONLY, never values)
const envExamplePath = path.resolve(process.cwd(), '.env.example');
const envExampleKeys: string[] = [];
if (fs.existsSync(envExamplePath)) {
  for (const line of fs.readFileSync(envExamplePath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) envExampleKeys.push(trimmed.slice(0, eqIdx).trim());
  }
}

// 8. RBAC summary
const rbacSummary = Object.entries(BASE_ROLE_PERMISSIONS).map(([role, perms]) => ({
  role,
  permissions: perms,
}));

// 9. Frontend routes from App.tsx & src/lib/routes.ts
const appTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
const spaPaths = Array.from(new Set(Array.from(appTsx.matchAll(/path=["']([^"']+)["']/g)).map((m) => m[1]))).sort();

const out = {
  generatedAt: new Date().toISOString(),
  counts: {
    sqliteTables: tables.length,
    mysqlReferenceTables: mysqlTableCount,
    migrations: migrations.length,
    endpoints: endpoints.length,
    automationJobs: automationJobs.length,
    automationRules: automationRules.length,
    officialDocTypes: officialDocTypes.length,
    certTypes: certTypes.length,
    orgUnits: orgUnits.length,
    approvalMatrixRules: approvalMatrixRules.length,
    emailTemplates: emailTemplates.length,
    systemSettings: systemSettingsKeys.length,
    provinces: provincesCount,
    spaRoutes: spaPaths.length,
  },
  officialBidangs: OFFICIAL_BIDANGS,
  rbacSummary,
  migrations,
  tables,
  automationJobs,
  automationRules,
  officialDocTypes,
  certTypes,
  orgUnits,
  approvalMatrixRules,
  roleDocRequirements,
  emailTemplates,
  systemSettingsKeys,
  endpoints,
  spaPaths,
  envVars: Array.from(new Set([...envExampleKeys, ...envVarSet])).sort(),
};

const outPath = path.resolve(process.cwd(), 'docs/pedoman-induk/src/audit-data.json');
fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log('Audit data written:', outPath);
console.log('Summary counts:', JSON.stringify(out.counts));
