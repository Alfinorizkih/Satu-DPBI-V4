export interface AuditData {
  generatedAt: string;
  counts: {
    sqliteTables: number;
    mysqlReferenceTables: number;
    migrations: number;
    endpoints: number;
    automationJobs: number;
    automationRules: number;
    officialDocTypes: number;
    certTypes: number;
    orgUnits: number;
    approvalMatrixRules: number;
    emailTemplates: number;
    systemSettings: number;
    provinces: number;
  };
  officialBidangs: Array<{ code: string; name: string; label?: string }>;
  rbacSummary: Array<{ role: string; permissions: Record<string, string[]> }>;
  migrations: Array<{ version: number; name: string; applied_at: string }>;
  tables: Array<{
    name: string;
    columnCount: number;
    columns: Array<{ name: string; type: string; pk: boolean; notnull: boolean }>;
    foreignKeys: string[];
    indexCount: number;
  }>;
  automationJobs: Array<{ job_key: string; name: string; schedule_label: string; enabled: number }>;
  automationRules: Array<{ rule_key: string; name: string; description: string; trigger_event: string; action_type: string; is_enabled: number; max_retries: number }>;
  officialDocTypes: Array<{ code: string; name: string; category?: string; requires_recipient?: number }>;
  certTypes: Array<{ code: string; name: string; description?: string }>;
  orgUnits: Array<{ code: string; name: string; unit_type?: string; description?: string }>;
  approvalMatrixRules: Array<{ id: string; bidang: string; category: string; risk_level: string; uses_dpbi_identity: number; external_permit_needed: number; approver_role: string; notes: string }>;
  roleDocRequirements: Array<{ id: string; role_code: string; doc_key: string; label: string; description: string; is_required: number; allowed_formats: string; max_size_mb: number }>;
  emailTemplates: Array<{ key?: string; template_key?: string; name?: string; category?: string; subject?: string }>;
  systemSettingsKeys: Array<{ key?: string; setting_key?: string; category?: string; description?: string }>;
  endpoints: Array<{ method: string; path: string; file: string }>;
  envVars: string[];
}

export type Block =
  | { type: 'p'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'callout'; kind: 'info' | 'warn' | 'danger' | 'audit'; title: string; text: string }
  | { type: 'table'; id: string; caption: string; headers: string[]; rows: string[][]; compact?: boolean }
  | { type: 'diagram'; id: string; caption: string; file: string }
  | { type: 'screenshot'; id: string; caption: string; file: string }
  | {
      type: 'guide';
      title: string;
      role: string;
      tujuan: string;
      persyaratan: string[];
      langkah: string[];
      hasil: string;
      kesalahanUmum: string[];
      solusi: string[];
    };

export interface Section {
  id: string;
  title: string;
  blocks: Block[];
}

export interface Chapter {
  id: string;
  number: number;
  title: string;
  subtitle: string;
  sections: Section[];
}

export function escHtml(s: string | undefined | null): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function inlineFormatHtml(raw: string | undefined | null): string {
  let out = escHtml(raw ?? '');
  // inline `code`
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  // **bold**
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // *italic*
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return out;
}
