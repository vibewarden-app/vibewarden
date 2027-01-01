import { tr } from '../core/i18n.ts';
import path from 'node:path';
import { makeFinding, type FindingInput } from '../core/finding.ts';
import { makeLineLocator } from '../core/text.ts';
import type { Finding, ProjectContext, ScanFile } from '../core/types.ts';
import { readText } from '../core/walker.ts';
import { evidenceFor } from './secrets/detect.ts';

const SQL_FILE = /\.sql$/i;
const IDENT = String.raw`(?:"[^"\n]{1,63}"|[A-Za-z_][\w$]{0,62})`;
export const QUALIFIED = String.raw`${IDENT}(?:\s*\.\s*${IDENT})?`;
const CREATE_TABLE = new RegExp(
  String.raw`\bcreate\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(${QUALIFIED})`,
  'gi',
);
const RLS_TOGGLE = new RegExp(
  String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${QUALIFIED})\s+(enable|disable)\s+row\s+level\s+security`,
  'gi',
);
const DROP_TABLE = new RegExp(String.raw`\bdrop\s+table\s+(?:if\s+exists\s+)?(${QUALIFIED}(?:\s*,\s*${QUALIFIED}){0,50})`, 'gi');
const POLICY_NAME = String.raw`("[^"\n]{1,200}"|[\w$]{1,63})`;
const CREATE_POLICY = new RegExp(String.raw`\bcreate\s+policy\s+${POLICY_NAME}\s+on\s+(${QUALIFIED})([^;]{0,4000})`, 'gi');
const DROP_POLICY = new RegExp(String.raw`\bdrop\s+policy\s+(?:if\s+exists\s+)?${POLICY_NAME}\s+on\s+(${QUALIFIED})`, 'gi');
const ALTER_POLICY = new RegExp(String.raw`\balter\s+policy\s+${POLICY_NAME}\s+on\s+(${QUALIFIED})([^;]{0,4000})`, 'gi');
const RENAME_TABLE = new RegExp(String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${QUALIFIED})\s+(?:rename\s+to|set\s+schema)\s+(${IDENT})`, 'gi');
// Prima l'istruzione intera, poi le sue parti: così il tempo resta lineare anche su file ostili.
const GRANT = /\b(?:grant|revoke)\s[^;]{1,3000}/gi;
const GRANT_PARTS = /^(grant|revoke)\s([\s\S]*?)\son\s([\s\S]*?)\s(?:to|from)\s([\s\S]*)$/i;
const POLICY_ROLES = /\bto\s+((?:"[^"\n]{1,63}"|[a-z_]\w{0,62})(?:\s*,\s*(?:"[^"\n]{1,63}"|[a-z_]\w{0,62})){0,10})/i;
/** Ruoli del server: superano comunque la RLS, quindi una policy che nomina solo loro non apre nulla a nessuno. */
const SERVER_ROLES = new Set(['service_role', 'postgres', 'supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'dashboard_user']);
const SERVER_ONLY = /^(?:auth\.role\(\)|auth\.jwt\(\)->>'role')='service_role'(?:::text)?$/;
/**
 * Dal 30 ottobre 2026 una tabella nuova di public non è raggiungibile dall'API finché non c'è un GRANT; per i progetti
 * creati dal 30 maggio 2026 vale già dall'inizio. https://supabase.com/changelog/45329
 */
const GRANTS_FOR_NEW_PROJECTS = '20260530';
const GRANTS_FOR_ALL = '20261030';
const POLICY_COMMAND = /\bfor\s+(all|select|insert|update|delete)\b/i;
const USING_TRUE = /\busing\s*\(\s*true\s*\)/i;
const CHECK_TRUE = /\bwith\s+check\s*\(\s*true\s*\)/i;
const MAX_TABLE_BODY = 20_000;
const COMMAND_IT: Record<string, string> = {
  all: 'qualsiasi operazione',
  insert: 'l\'inserimento',
  update: 'la modifica',
  delete: 'la cancellazione',
};
const COMMAND_EN: Record<string, string> = { all: 'any operation', insert: 'inserts', update: 'updates', delete: 'deletes' };

export interface SupabaseTable {
  created: boolean;
  file: string;
  line: number;
  evidence: string;
  rls: boolean;
  /** Testo (minuscolo) della definizione delle colonne. */
  columns: string;
  /** true: c'è un GRANT esplicito per il pubblico; false: è stato tolto; undefined: valgono i permessi di default. */
  granted?: boolean;
}

export interface SupabasePolicy {
  name: string;
  table: string;
  command: string;
  /** Ruoli a cui si applica; vuoto = tutti. */
  roles: string[];
  body: string;
  file: string;
  line: number;
  evidence: string;
}

export interface SqlSource {
  file: string;
  /** SQL con i commenti sostituiti da spazi (posizioni e righe invariate). */
  sql: string;
  lineOf: (index: number) => number;
  evidenceAt: (line: number) => string;
}

export interface SupabaseModel {
  tables: Map<string, SupabaseTable>;
  policies: SupabasePolicy[];
  sources: SqlSource[];
  /** Data (AAAAMMGG) della prima migrazione, se i file ne hanno una. */
  since?: string;
}

/**
 * Analizza una sola volta tutte le migrazioni, in ordine di nome file (le migrazioni Supabase
 * iniziano con un timestamp), seguendo tabelle, stato RLS e policy: conta lo stato finale, quindi una policy eliminata o
 * corretta da una migrazione successiva non viene più segnalata.
 */
export function buildSupabaseModel(files: ScanFile[], ctx: ProjectContext): SupabaseModel | null {
  if (!ctx.usesSupabase) return null;
  const tables = new Map<string, SupabaseTable>();
  let policies: SupabasePolicy[] = [];
  const sources: SqlSource[] = [];
  let grantedByDefault = false;
  const sqlFiles = files.filter((f) => f.exposed && SQL_FILE.test(f.path)).sort((a, b) => a.path.localeCompare(b.path));

  for (const file of sqlFiles) {
    const raw = readText(file.absPath, file.size);
    if (raw === null) continue;
    const clean = stripSqlComments(raw);
    const lineOf = makeLineLocator(clean);
    const { sql, loops } = extractLoops(clean);
    const rawLines = raw.split(/\r?\n/);
    const evidenceAt = (line: number) => evidenceFor(rawLines[line - 1] ?? '', false);
    sources.push({ file: file.path, sql: clean, lineOf, evidenceAt });
    const events: Array<{ index: number; apply: () => void }> = [];

    for (const m of sql.matchAll(CREATE_TABLE)) {
      const index = m.index ?? 0;
      const name = normalizeTable(m[1] ?? '');
      const line = lineOf(index);
      const columns = tableBody(sql, index + m[0].length).toLowerCase();
      events.push({
        index,
        apply: () => {
          if (!tables.get(name)?.created) {
            tables.set(name, { created: true, file: file.path, line, evidence: evidenceAt(line), rls: false, columns, granted: grantedByDefault || undefined });
          }
        },
      });
    }
    for (const m of sql.matchAll(RLS_TOGGLE)) {
      const name = normalizeTable(m[1] ?? '');
      const enable = (m[2] ?? '').toLowerCase() === 'enable';
      events.push({
        index: m.index ?? 0,
        apply: () => {
          const state = tables.get(name);
          if (state) state.rls = enable;
          else tables.set(name, { created: false, file: file.path, line: 0, evidence: '', rls: enable, columns: '' });
        },
      });
    }
    for (const m of sql.matchAll(DROP_TABLE)) {
      const names = (m[1] ?? '').split(',').map(normalizeTable);
      events.push({
        index: m.index ?? 0,
        apply: () => {
          names.forEach((name) => tables.delete(name));
          policies = policies.filter((p) => !names.includes(p.table));
        },
      });
    }
    for (const m of sql.matchAll(RENAME_TABLE)) {
      const from = normalizeTable(m[1] ?? '');
      const target = normalizeIdent(m[2] ?? '');
      const to = /set\s+schema\s/i.test(m[0]) ? `${target}.${from.slice(from.indexOf('.') + 1)}` : `${from.slice(0, from.indexOf('.'))}.${target}`;
      events.push({
        index: m.index ?? 0,
        apply: () => {
          const state = tables.get(from);
          if (state) tables.set(to, { ...state, ...(tables.get(to)?.rls ? { rls: true } : {}) });
          tables.delete(from);
          policies = policies.map((p) => (p.table === from ? { ...p, table: to } : p));
        },
      });
    }
    for (const statement of sql.matchAll(GRANT)) {
      const m = GRANT_PARTS.exec(statement[0]);
      if (!m) continue;
      const index = statement.index ?? 0;
      if (!/\b(?:anon|authenticated|public)\b/i.test(m[4] ?? '')) continue;
      const on = (m[3] ?? '').trim();
      // Solo lettura e scrittura delle righe: "usage on schema" o "execute on function" non espongono una tabella.
      if (!/\b(?:all|select|insert|update|delete)\b/i.test(m[2] ?? '') || /^(?:schema|functions?|sequences?|all\s+(?:functions|sequences|routines)|database|type)\b/i.test(on)) continue;
      const granted = (m[1] ?? '').toLowerCase() === 'grant';
      const every = /^all\s+tables\s+in\s+schema\s+(?:"?public"?)/i.test(on);
      const names = every || /^tables$/i.test(on) ? [] : on.replace(/^table\s+/i, '').split(',').map(normalizeTable);
      const inDefaults = /\balter\s+default\s+privileges\b[^;]{0,200}$/i.test(sql.slice(Math.max(0, index - 220), index));
      events.push({
        index,
        apply: () => {
          if (inDefaults) grantedByDefault = granted;
          for (const [name, t] of tables) if ((every && isPublic(name)) || names.includes(name)) t.granted = granted;
        },
      });
    }
    for (const m of sql.matchAll(CREATE_POLICY)) {
      const body = m[3] ?? '';
      const line = lineOf(m.index ?? 0);
      const policy: SupabasePolicy = {
        name: normalizeIdent(m[1] ?? ''),
        table: normalizeTable(m[2] ?? ''),
        command: (POLICY_COMMAND.exec(body)?.[1] ?? 'all').toLowerCase(),
        roles: policyRoles(body),
        body,
        file: file.path,
        line,
        evidence: evidenceAt(line),
      };
      events.push({ index: m.index ?? 0, apply: () => policies.push(policy) });
    }
    for (const loop of loops) {
      const line = lineOf(loop.index);
      events.push({
        index: loop.index,
        apply: () => {
          const names = loop.tables ?? [...tables].filter(([name, t]) => t.created && isPublic(name)).map(([name]) => name.slice('public.'.length));
          for (const name of names) {
            const text = loop.statements(name);
            for (const m of text.matchAll(RLS_TOGGLE)) {
              const table = normalizeTable(m[1] ?? '');
              const state = tables.get(table);
              const enable = (m[2] ?? '').toLowerCase() === 'enable';
              if (state) state.rls = enable;
              else tables.set(table, { created: false, file: file.path, line: 0, evidence: '', rls: enable, columns: '' });
            }
            for (const m of text.matchAll(CREATE_POLICY)) {
              const body = m[3] ?? '';
              policies.push({
                name: normalizeIdent(m[1] ?? ''),
                table: normalizeTable(m[2] ?? ''),
                command: (POLICY_COMMAND.exec(body)?.[1] ?? 'all').toLowerCase(),
                roles: policyRoles(body),
                body,
                file: file.path,
                line,
                evidence: evidenceAt(line),
              });
            }
          }
        },
      });
    }
    for (const m of sql.matchAll(DROP_POLICY)) {
      const [name, table] = [normalizeIdent(m[1] ?? ''), normalizeTable(m[2] ?? '')];
      events.push({
        index: m.index ?? 0,
        apply: () => {
          policies = policies.filter((p) => p.name !== name || p.table !== table);
        },
      });
    }
    for (const m of sql.matchAll(ALTER_POLICY)) {
      const [name, table, body] = [normalizeIdent(m[1] ?? ''), normalizeTable(m[2] ?? ''), m[3] ?? ''];
      const line = lineOf(m.index ?? 0);
      // "alter policy" cambia solo le parti che nomina; il comando (for ...) resta quello di partenza.
      events.push({
        index: m.index ?? 0,
        apply: () => {
          policies = policies.map((p) => {
            if (p.name !== name || p.table !== table) return p;
            const using = policyClause(body, 'using') ?? policyClause(p.body, 'using');
            const check = policyClause(body, 'check') ?? policyClause(p.body, 'check');
            const merged = `${using === null ? '' : ` using (${using})`}${check === null ? '' : ` with check (${check})`}`;
            const roles = policyRoles(body);
            return { ...p, roles: roles.length ? roles : p.roles, body: merged, file: file.path, line, evidence: evidenceAt(line) };
          });
        },
      });
    }
    events.sort((a, b) => a.index - b.index).forEach((e) => e.apply());
  }
  const dates = sources.flatMap((s) => migrationDate(s.file) ?? []).sort();
  return { tables, policies: policies.filter((p) => !isServerOnly(p)), sources, since: dates[0] };
}

/** "supabase/migrations/20261105120000_orders.sql" -> "20261105". */
function migrationDate(file: string): string | null {
  return /^(20\d{6})\d{0,6}[_-]/.exec(path.posix.basename(file))?.[1] ?? null;
}

function policyRoles(body: string): string[] {
  const head = body.slice(0, /\b(?:using|with\s+check)\b/i.exec(body)?.index ?? body.length);
  return (POLICY_ROLES.exec(head)?.[1] ?? '').split(',').map(normalizeIdent).filter(Boolean);
}

/** Policy che vale solo per il server: con o senza, il pubblico non passa. */
function isServerOnly(p: SupabasePolicy): boolean {
  if (p.roles.length > 0 && p.roles.every((r) => SERVER_ROLES.has(r))) return true;
  const clauses = [policyClause(p.body, 'using'), policyClause(p.body, 'check')].filter((c): c is string => c !== null);
  return clauses.length > 0 && clauses.every((c) => SERVER_ONLY.test(bareExpression(c)));
}

/** L'espressione senza spazi, parentesi esterne e "(select ...)" attorno alle funzioni auth. */
export function bareExpression(clause: string): string {
  let expr = clause.toLowerCase().replace(/\s+/g, '').replace(/\(select(auth\.(?:uid|role|jwt)\(\))(?:as\w+)?\)/g, '$1');
  while (expr.startsWith('(') && policyClause(`using${expr}`, 'using') === expr.slice(1, -1)) expr = expr.slice(1, -1);
  return expr;
}

export function checkSupabaseMigrations(model: SupabaseModel | null): Finding[] {
  if (!model) return [];
  const findings: Finding[] = [];
  for (const p of model.policies) {
    if (p.command === 'select' || !(USING_TRUE.test(p.body) || CHECK_TRUE.test(p.body))) continue;
    findings.push(
      makeFinding('SUP002', {
        file: p.file,
        line: p.line,
        evidence: p.evidence,
        // Un inserimento aperto può essere voluto (lista d'attesa, modulo di contatto): si segnala, ma da verificare.
        ...(p.command === 'insert'
          ? {
              severity: 'medium' as const,
              needsReview: true,
              risk: tr(
                'Anyone can add rows to this table, even without logging in. That is normal for a waitlist or a contact form, as long as you limit spam. It is a problem if the rows say who wrote them: an attacker can write in someone else\'s name.',
                'Chiunque può aggiungere righe a questa tabella, anche senza login. È normale per una lista d\'attesa o un modulo di contatto, se limiti lo spam. È un problema se le righe dicono chi le ha scritte: un malintenzionato può scrivere a nome di altri.',
              ),
            }
          : {}),
        details: { table: p.table, command: tr(COMMAND_EN[p.command] ?? p.command, COMMAND_IT[p.command] ?? p.command) },
      }),
    );
  }
  for (const [name, t] of model.tables) {
    // Solo lo schema public è esposto dalle API di Supabase per default.
    if (!t.created || t.rls || !isPublic(name)) continue;
    findings.push(makeFinding('SUP001', { file: t.file, line: t.line, evidence: t.evidence, details: { table: name }, ...exposure(t, model) }));
  }
  return findings;
}

/** Una tabella senza RLS è aperta solo se l'API la raggiunge: dal 2026 dipende dai GRANT. */
function exposure(t: SupabaseTable, model: SupabaseModel): Pick<FindingInput, 'severity' | 'needsReview' | 'risk'> {
  if (t.granted === true) return {};
  const date = migrationDate(t.file) ?? '';
  const closed = t.granted === false || date >= GRANTS_FOR_ALL;
  if (!closed && !(date >= GRANTS_FOR_NEW_PROJECTS && (model.since ?? '') >= GRANTS_FOR_NEW_PROJECTS)) return {};
  return {
    severity: closed ? 'medium' : 'high',
    needsReview: true,
    risk: tr(
      'This table has no RLS. Supabase no longer opens new tables to the public key on its own (new projects from May 2026, all projects from 30 October 2026), and there is no GRANT for it in the migrations. So it is probably closed today, but a single GRANT or a click in the dashboard would open it to everyone.',
      'Questa tabella non ha la RLS. Supabase non apre più da solo le tabelle nuove alla chiave pubblica (progetti nuovi da maggio 2026, tutti dal 30 ottobre 2026), e nelle migrazioni non c\'è un GRANT. Quindi oggi è probabilmente chiusa, ma basta un GRANT o un clic nella dashboard per aprirla a tutti.',
    ),
  };
}

/** L'espressione tra parentesi di "using (...)" o "with check (...)", oppure null se manca. */
export function policyClause(body: string, clause: 'using' | 'check'): string | null {
  const m = (clause === 'using' ? /\busing\s*\(/i : /\bwith\s+check\s*\(/i).exec(body);
  if (!m) return null;
  const start = m.index + m[0].length;
  let depth = 1;
  for (let i = start; i < body.length; i++) {
    if (body[i] === '(') depth++;
    else if (body[i] === ')' && --depth === 0) return body.slice(start, i);
  }
  return body.slice(start);
}

export function isPublic(qualifiedName: string): boolean {
  return qualifiedName.startsWith('public.');
}

const USE_CLIENT = /^\s*(?:\/\/[^\n]*\n\s*)*['"]use client['"]/;
const CLIENT_EXT = /\.(?:vue|svelte)$/;
const SCRIPT_EXT = /\.[cm]?[jt]sx?$/;
const SERVER_PATH = /(?:^|\/)(?:server|api|functions|supabase|scripts?)\/|\.server\.|(?:^|\/)\+(?:page|layout)\.server\./;
const SERVICE_ROLE_REF = /SERVICE_ROLE|service_role|serviceRole|\bauth\.admin\./;

/** File che finiscono nel browser: 'use client', componenti Vue/Svelte, sorgenti di un progetto Vite. */
export function isClientFile(file: ScanFile, content: string, ctx: ProjectContext): boolean {
  if (SERVER_PATH.test(file.path)) return false;
  if (CLIENT_EXT.test(file.path)) return true;
  if (!SCRIPT_EXT.test(file.path)) return false;
  if (USE_CLIENT.test(content.slice(0, 2000))) return true;
  return ctx.viteProject && file.path.startsWith('src/');
}

export function checkSupabaseClient(file: ScanFile, lines: string[], content: string, ctx: ProjectContext): Finding[] {
  if (!file.exposed || !SERVICE_ROLE_REF.test(content) || !isClientFile(file, content, ctx)) return [];
  const index = lines.findIndex((l) => SERVICE_ROLE_REF.test(l));
  if (index === -1) return [];
  return [makeFinding('SUP003', { file: file.path, line: index + 1, evidence: evidenceFor(lines[index] ?? '', false) })];
}

function normalizeIdent(raw: string): string {
  const t = raw.trim();
  return t.startsWith('"') ? t.slice(1, -1) : t.toLowerCase();
}

export function normalizeTable(raw: string): string {
  const parts = raw.split('.').map(normalizeIdent);
  return parts.length === 1 ? `public.${parts[0]}` : parts.join('.');
}

/** Contenuto tra le parentesi di "create table x ( ... )", con limite di lunghezza. */
function tableBody(sql: string, from: number): string {
  let i = from;
  while (i < sql.length && /\s/.test(sql[i] ?? '')) i++;
  if (sql[i] !== '(') return '';
  let depth = 0;
  const end = Math.min(sql.length, i + MAX_TABLE_BODY);
  for (let j = i; j < end; j++) {
    const ch = sql[j];
    if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return sql.slice(i + 1, j);
  }
  return sql.slice(i + 1, end);
}

// Le stringhe vanno riconosciute prima dei commenti: 'image/*' o '--' dentro un testo non aprono un commento.
const COMMENT_START = /--|\/\*|'(?:[^']|'')*'|"[^"\n]{1,200}"/g;

/** Sostituisce i commenti con spazi (mantenendo gli a capo), in tempo lineare. */
function stripSqlComments(sql: string): string {
  let out = '';
  let last = 0;
  COMMENT_START.lastIndex = 0;
  for (let m = COMMENT_START.exec(sql); m; m = COMMENT_START.exec(sql)) {
    const start = m.index;
    if (m[0][0] === "'" || m[0][0] === '"') continue;
    const isLine = m[0] === '--';
    const end = isLine ? sql.indexOf('\n', start) : sql.indexOf('*/', start + 2);
    const stop = end === -1 ? sql.length : isLine ? end : end + 2;
    out += sql.slice(last, start) + sql.slice(start, stop).replace(/[^\n]/g, ' ');
    last = stop;
    COMMENT_START.lastIndex = stop;
  }
  return out + sql.slice(last);
}

interface SqlLoop {
  index: number;
  /** Tabelle elencate nel ciclo, oppure null se il ciclo passa su tutte quelle dello schema public. */
  tables: string[] | null;
  /** Le istruzioni eseguite dal ciclo per una tabella. */
  statements: (table: string) => string;
}

const LOOP = /\bfor(?:each)?\s+(\w{1,63})\s+in\s+([\s\S]{1,2000}?)\bloop\b([\s\S]{1,8000}?)\bend\s+loop\b/gi;
const SQL_STRING = String.raw`'(?:[^']|'')*'`;
const EXECUTE = new RegExp(String.raw`\bexecute\s+(?:format\s*\(\s*(${SQL_STRING})\s*((?:,[^;]{0,500})?)\)|((?:${SQL_STRING}|[^;'])+))\s*;`, 'gi');
// Solo "tutte le tabelle di public": con altri filtri non si può sapere quali tabelle tocca.
const ALL_PUBLIC =
  /^select\s+(?:\w+\.)?(?:tablename|table_name)\s+from\s+(?:pg_catalog\.)?(?:pg_tables|information_schema\.tables)\s+(?:\w+\s+)?where\s+(?:\w+\.)?(?:schemaname|table_schema)\s*=\s*'public'\s*$/i;

/**
 * Le migrazioni scritte dall'AI spesso attivano RLS e policy con un ciclo ("foreach t in array [...] loop execute format(...)").
 * Qui il ciclo viene tolto dal testo e trasformato nelle istruzioni che esegue per ogni tabella.
 */
function extractLoops(sql: string): { sql: string; loops: SqlLoop[] } {
  const loops: SqlLoop[] = [];
  const out = sql.replace(LOOP, (whole: string, variable: string, source: string, body: string, index: number) => {
    const all = ALL_PUBLIC.test(source.trim().replace(/^\(|\)$/g, '').trim());
    const listed = /^(?:array\s+)?(?:array\s*\[|'\{)/i.test(source.trim()) ? listNames(source) : [];
    if ((!all && listed.length === 0) || !/\bexecute\b/i.test(body)) return whole;
    const isVar = (arg: string) => new RegExp(String.raw`^(?:quote_ident\s*\(\s*)?${variable}(?:\.\w+)?(?:::\w+)?\s*\)?$`, 'i').test(arg.trim());
    const templates = [...body.matchAll(EXECUTE)].map((m) => {
      if (m[1]) {
        const args = (m[2] ?? '').split(',').slice(1);
        return (table: string) => {
          let next = 0;
          return unquote(m[1] ?? '').replace(/%(?:(\d+)\$)?([ILs%])/g, (_t, n: string | undefined, kind: string) => {
            if (kind === '%') return '%';
            const arg = args[n ? Number(n) - 1 : next++] ?? '';
            return isVar(arg) ? table : 'x';
          });
        };
      }
      const parts = (m[3] ?? '').split(/\|\|/);
      return (table: string) => parts.map((p) => (isVar(p) ? table : /^\s*'/.test(p) ? unquote(p.trim()) : 'x')).join('');
    });
    loops.push({ index, tables: all ? null : listed, statements: (table) => templates.map((t) => t(table)).join(';\n') });
    return whole.replace(/[^\n]/g, ' ');
  });
  return { sql: out, loops };
}

function listNames(source: string): string[] {
  const literal = /'\{([^}]*)\}'/.exec(source)?.[1];
  const names = literal !== undefined ? literal.split(',').map((n) => n.replace(/"/g, '').trim()) : [...source.matchAll(/'([^'\n]{1,130})'/g)].map((m) => (m[1] ?? '').trim());
  return names.filter((n) => /^[\w$.]+$/.test(n));
}

function unquote(literal: string): string {
  return literal.replace(/^'|'$/g, '').replace(/''/g, "'");
}
