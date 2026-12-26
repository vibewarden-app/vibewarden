import { tr } from '../../core/i18n.ts';
import { makeFinding } from '../../core/finding.ts';
import type { Finding, ScanFile } from '../../core/types.ts';
import { readText } from '../../core/walker.ts';
import { evidenceFor } from '../../rules/secrets/detect.ts';
import { isPublic, normalizeTable, policyClause, QUALIFIED, type SupabaseModel } from '../../rules/supabase.ts';

const OWNER_COLUMN = /\b(user_id|owner_id|author_id|created_by|profile_id)\b/;
const AUTH_CHECK = /\bauth\.uid\s*\(\s*\)|\bauth\.jwt\s*\(\s*\)/i;
const BUCKET_INSERT = /\binsert\s+into\s+storage\.buckets\b([^;]{0,1000})/gi;
const BUCKET_ID = /values\s*\(\s*'([^'\n]{1,100})'/i;
const FUNCTION_START = new RegExp(String.raw`\bcreate\s+(?:or\s+replace\s+)?function\s+(${QUALIFIED})\s*\(`, 'gi');
const NEXT_CREATE = /\bcreate\s/gi;
const SECURITY_DEFINER = /\bsecurity\s+definer\b/i;
const SEARCH_PATH = /\bset\s+search_path\b/i;
const VIEW = new RegExp(
  String.raw`\bcreate\s+(?:or\s+replace\s+)?(materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?(${QUALIFIED})([^;]{0,400}?)\bas\b`,
  'gi',
);
const SECURITY_INVOKER = /security_invoker\s*=\s*(?:true|on|1)\b/i;
const CONFIG_TOML = /(?:^|\/)supabase\/config\.toml$/;
const BUCKET_SECTION = /^\s*\[storage\.buckets\.([\w-]{1,100})\]/;
const TOML_SECTION = /^\s*\[/;
const PUBLIC_TRUE = /^\s*public\s*=\s*true\b/;
const MAX_FUNCTION_SCAN = 8_000;
const FUNCTION_FIXED = new RegExp(String.raw`\b(alter|drop)\s+function\s+(?:if\s+exists\s+)?(${QUALIFIED})([^;]{0,1000})`, 'gi');
const VIEW_FIXED = new RegExp(String.raw`\b(alter|drop)\s+(?:materialized\s+)?view\s+(?:if\s+exists\s+)?(${QUALIFIED})([^;]{0,400})`, 'gi');
const USER_METADATA = /\b(?:raw_)?user_meta_?data\b/i;
const LOGIN_ONLY = /^(?:auth\.uid\(\)isnotnull|auth\.role\(\)='authenticated'(?:::text)?)$/;
const WRITES_ROWS = new Set(['all', 'update', 'delete']);

/** Regole Pro: richiedono il modello delle migrazioni costruito da buildSupabaseModel. */
export function checkSupabaseAdvanced(model: SupabaseModel | null, files: ScanFile[]): Finding[] {
  if (!model) return [];
  return [
    ...ownerPolicies(model),
    ...publicBuckets(model, files),
    ...definerFunctions(model),
    ...rlsBypassViews(model),
    ...editableMetadata(model),
    ...loginOnlyWrites(model),
  ];
}

/** SUP101: c'è una colonna proprietario, la RLS è attiva, ma nessuna policy usa auth.uid(). */
function ownerPolicies(model: SupabaseModel): Finding[] {
  const findings: Finding[] = [];
  for (const [name, t] of model.tables) {
    const column = OWNER_COLUMN.exec(t.columns)?.[1];
    if (!t.created || !t.rls || !isPublic(name) || !column) continue;
    const policies = model.policies.filter((p) => p.table === name);
    // Nessuna policy = nessun accesso via API: è sicuro, non va segnalato.
    if (policies.length === 0 || policies.some((p) => AUTH_CHECK.test(p.body) && !isLoginOnly(p.body))) continue;
    if (policies.some((p) => WRITES_ROWS.has(p.command) && isLoginOnly(p.body))) continue; // già segnalata da SUP106
    findings.push(makeFinding('SUP101', { file: t.file, line: t.line, evidence: t.evidence, details: { table: name, column } }));
  }
  return findings;
}

/** SUP102: bucket di Storage pubblici, da migrazione SQL o da supabase/config.toml. */
function publicBuckets(model: SupabaseModel, files: ScanFile[]): Finding[] {
  const findings: Finding[] = [];
  for (const src of model.sources) {
    for (const m of src.sql.matchAll(BUCKET_INSERT)) {
      const body = m[1] ?? '';
      if (!/\bpublic\b/i.test(body) || !/\btrue\b/i.test(body)) continue;
      const line = src.lineOf(m.index ?? 0);
      findings.push(
        makeFinding('SUP102', {
          file: src.file,
          line,
          evidence: src.evidenceAt(line),
          details: { bucket: BUCKET_ID.exec(body)?.[1] ?? tr('unnamed', 'senza nome') },
        }),
      );
    }
  }
  for (const file of files) {
    if (!file.exposed || !CONFIG_TOML.test(file.path)) continue;
    const lines = (readText(file.absPath, file.size) ?? '').split(/\r?\n/);
    let bucket: string | null = null;
    lines.forEach((line, i) => {
      const section = BUCKET_SECTION.exec(line);
      if (section) bucket = section[1] ?? null;
      else if (TOML_SECTION.test(line)) bucket = null;
      else if (bucket && PUBLIC_TRUE.test(line)) {
        findings.push(
          makeFinding('SUP102', { file: file.path, line: i + 1, evidence: evidenceFor(line, false), details: { bucket } }),
        );
      }
    });
  }
  return findings;
}

/** SUP103: funzioni security definer senza search_path fisso. Conta l'ultima definizione, comprese le "alter function". */
function definerFunctions(model: SupabaseModel): Finding[] {
  const open = new Map<string, Finding>();
  const forget = (name: string): void => {
    for (const key of open.keys()) if (key.startsWith(`${name}(`)) open.delete(key);
  };
  for (const src of model.sources) {
    const events: Array<{ index: number; apply: () => void }> = [];
    for (const m of src.sql.matchAll(FUNCTION_START)) {
      const start = m.index ?? 0;
      NEXT_CREATE.lastIndex = start + 6;
      const next = NEXT_CREATE.exec(src.sql);
      const segment = src.sql.slice(start, Math.min(next?.index ?? src.sql.length, start + MAX_FUNCTION_SCAN));
      const name = normalizeTable(m[1] ?? '');
      const args = segment.slice(m[0].length, segment.search(/\breturns\b/i)).replace(/\s+/g, ' ').trim().toLowerCase();
      const key = `${name}(${args}`;
      const line = src.lineOf(start);
      events.push({
        index: start,
        apply: () => {
          open.delete(key);
          if (!SECURITY_DEFINER.test(segment) || SEARCH_PATH.test(segment)) return;
          open.set(key, makeFinding('SUP103', { file: src.file, line, evidence: src.evidenceAt(line), details: { function: name } }));
        },
      });
    }
    for (const m of src.sql.matchAll(FUNCTION_FIXED)) {
      const rest = m[3] ?? '';
      if ((m[1] ?? '').toLowerCase() === 'alter' && !SEARCH_PATH.test(rest) && !/\bsecurity\s+invoker\b/i.test(rest)) continue;
      events.push({ index: m.index ?? 0, apply: () => forget(normalizeTable(m[2] ?? '')) });
    }
    events.sort((a, b) => a.index - b.index).forEach((e) => e.apply());
  }
  return [...open.values()];
}

/** SUP104: viste nello schema public che leggono con i permessi del proprietario (ignorano la RLS). Conta lo stato finale. */
function rlsBypassViews(model: SupabaseModel): Finding[] {
  const open = new Map<string, Finding>();
  for (const src of model.sources) {
    const events: Array<{ index: number; apply: () => void }> = [];
    for (const m of src.sql.matchAll(VIEW)) {
      const name = normalizeTable(m[2] ?? '');
      const materialized = Boolean(m[1]);
      const line = src.lineOf(m.index ?? 0);
      events.push({
        index: m.index ?? 0,
        apply: () => {
          open.delete(name);
          if (!isPublic(name) || (!materialized && SECURITY_INVOKER.test(m[3] ?? ''))) return;
          const kind = materialized ? tr('materialized view', 'vista materializzata') : tr('view', 'vista');
          open.set(name, makeFinding('SUP104', { file: src.file, line, evidence: src.evidenceAt(line), details: { view: name, kind } }));
        },
      });
    }
    for (const m of src.sql.matchAll(VIEW_FIXED)) {
      if ((m[1] ?? '').toLowerCase() === 'alter' && !SECURITY_INVOKER.test(m[3] ?? '')) continue;
      events.push({ index: m.index ?? 0, apply: () => open.delete(normalizeTable(m[2] ?? '')) });
    }
    events.sort((a, b) => a.index - b.index).forEach((e) => e.apply());
  }
  return [...open.values()];
}

/** SUP105: la policy decide in base a user_metadata, che ogni utente può modificare da solo. */
function editableMetadata(model: SupabaseModel): Finding[] {
  return model.policies
    .filter((p) => USER_METADATA.test(p.body))
    .map((p) => makeFinding('SUP105', { file: p.file, line: p.line, evidence: p.evidence, details: { table: p.table, policy: p.name } }));
}

/** SUP106: chiunque abbia fatto l'accesso può modificare o cancellare le righe di tutti. */
function loginOnlyWrites(model: SupabaseModel): Finding[] {
  return model.policies
    .filter((p) => WRITES_ROWS.has(p.command) && isLoginOnly(p.body))
    .map((p) => makeFinding('SUP106', { file: p.file, line: p.line, evidence: p.evidence, details: { table: p.table, policy: p.name } }));
}

/** Vero se "using (...)" controlla solo che ci sia un accesso, non di chi è la riga. */
function isLoginOnly(body: string): boolean {
  let expr = (policyClause(body, 'using') ?? '').toLowerCase().replace(/\s+/g, '').replace(/\(select(auth\.(?:uid|role)\(\))(?:as\w+)?\)/g, '$1');
  while (expr.startsWith('(') && policyClause(`using${expr}`, 'using') === expr.slice(1, -1)) expr = expr.slice(1, -1);
  return LOGIN_ONLY.test(expr);
}
