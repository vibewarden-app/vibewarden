import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tr } from '../core/i18n.ts';
import type { Finding } from '../core/types.ts';
import { findNamedSecretsInLine, findSecretsInLine } from '../rules/secrets/detect.ts';

/**
 * Correzione automatica (Pro). Solo correzioni SICURE e prevedibili, ognuna mostrata prima e applicata
 * dopo conferma: .env fuori da git, .gitignore, segreti spostati in variabili d'ambiente, migrazione RLS.
 * Tutto il resto resta ai prompt di correzione, che richiedono il giudizio dell'AI o dell'utente.
 */

export interface FixAction {
  ruleIds: string[];
  /** Cosa cambia, in una riga, per chi deve confermare. */
  summary: string;
  /** File toccati, relativi alla cartella del progetto. */
  files: string[];
  /** Cosa resta da fare a mano dopo questa correzione (per esempio ruotare la chiave). */
  afterwards?: string;
  apply: () => void;
}

const JS_FILE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i;
const PY_FILE = /\.py$/i;
const SECRET_FIX_RULES = new Set(['SEC001', 'SEC002', 'SEC003', 'SEC004', 'SEC005', 'SEC006', 'SEC007', 'SEC009', 'SEC010', 'SEC015']);
const DEFAULT_NAME: Record<string, string> = {
  SEC001: 'ANTHROPIC_API_KEY',
  SEC002: 'OPENAI_API_KEY',
  SEC003: 'STRIPE_SECRET_KEY',
  SEC004: 'STRIPE_TEST_SECRET_KEY',
  SEC005: 'SUPABASE_SERVICE_ROLE_KEY',
  SEC006: 'AWS_SECRET_ACCESS_KEY',
  SEC007: 'GITHUB_TOKEN',
};
const GITIGNORE_LINES = ['.env', '.env.*', '!.env.example'];
/** Se il file ha un altro nome (production.env) le righe qui sopra non bastano. */
const OTHER_ENV = '*.env';

function read(file: string): string {
  return readFileSync(file, 'utf8');
}

/** Nome della variabile d'ambiente: dal nome a cui il valore è assegnato, altrimenti uno standard. */
export function envNameFor(ruleId: string, before: string): string {
  const assigned = /([A-Za-z_][A-Za-z0-9_]*)['"]?\s*(?::|=|:=)\s*$/.exec(before)?.[1];
  // Nomi generici (apiKey, token, secret…) non dicono di quale servizio è la chiave: meglio il nome standard.
  const generic = /^(?:const|let|var|value|key|api_?key|token|secret|secret_?key|password|passwd|auth|access_?token)$/i;
  if (assigned && !(generic.test(assigned) && DEFAULT_NAME[ruleId])) {
    return assigned
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[^A-Za-z0-9_]/g, '_')
      .toUpperCase()
      .replace(/^NEXT_PUBLIC_|^VITE_|^REACT_APP_|^PUBLIC_/, '');
  }
  return DEFAULT_NAME[ruleId] ?? 'SECRET_KEY';
}

function isGitignored(root: string, name: string): boolean {
  const file = path.join(root, '.gitignore');
  if (!existsSync(file)) return false;
  const lines = read(file).split(/\r?\n/).map((l) => l.trim());
  return lines.includes(name) || lines.includes(`/${name}`) || lines.includes('.env*') || (name.startsWith('.env') && lines.includes('.env.*') && name !== '.env');
}

function ensureGitignore(root: string, envFile = ''): void {
  const file = path.join(root, '.gitignore');
  const current = existsSync(file) ? read(file) : '';
  const have = new Set(current.split(/\r?\n/).map((l) => l.trim()));
  const wanted = envFile && !path.posix.basename(envFile).startsWith('.env') ? [...GITIGNORE_LINES, OTHER_ENV] : GITIGNORE_LINES;
  const missing = wanted.filter((l) => !have.has(l));
  if (!missing.length) return;
  const prefix = current && !current.endsWith('\n') ? '\n' : '';
  appendFileSync(file, `${prefix}${current ? '\n' : ''}# VibeWarden: ${tr('files with secrets stay out of git', 'i file con i segreti non vanno su git')}\n${missing.join('\n')}\n`);
}

function gitignoreAction(root: string, ruleIds: string[]): FixAction {
  return {
    ruleIds,
    summary: tr(`Add ${GITIGNORE_LINES.join(', ')} to .gitignore`, `Aggiungere ${GITIGNORE_LINES.join(', ')} a .gitignore`),
    files: ['.gitignore'],
    apply: () => ensureGitignore(root),
  };
}

interface SecretEdit {
  file: string;
  line: number;
  start: number;
  end: number;
  name: string;
  value: string;
  python: boolean;
  /** In un attributo JSX il valore va tra graffe: key={process.env.X}. */
  jsx: boolean;
}

/** Trova nel file il valore esatto del segreto (stessa impronta del report) e il testo da sostituire. */
function locateSecret(root: string, f: Finding): SecretEdit | null {
  if (!f.line || !f.secret || !SECRET_FIX_RULES.has(f.ruleId)) return null;
  const python = PY_FILE.test(f.file);
  if (!python && !JS_FILE.test(f.file)) return null;
  const abs = path.join(root, f.file);
  if (!existsSync(abs)) return null;
  const lines = read(abs).split('\n');
  const line = lines[f.line - 1];
  if (line === undefined) return null;
  const hits = [...findSecretsInLine(line, lines[f.line] ?? ''), ...findNamedSecretsInLine(line, false)];
  const hit = hits.find((h) => h.fingerprint === f.secret?.fingerprint);
  if (!hit) return null;
  const start = hit.column - 1;
  const end = start + hit.length;
  const open = line[start - 1];
  const close = line[end];
  // Solo un valore che è da solo tra virgolette: dentro un URL o una stringa più lunga serve il giudizio umano.
  if (!open || open !== close || !`'"\``.includes(open)) return null;
  return { file: f.file, line: f.line, start: start - 1, end: end + 1, name: envNameFor(f.ruleId, line.slice(0, start - 1)), value: line.slice(start, end), python, jsx: /\.(?:jsx|tsx|astro)$/i.test(f.file) && JSX_ATTRIBUTE.test(line.slice(0, start - 1)) };
}

/** "<Maps apiKey=": un attributo, non l'assegnazione di una variabile. */
const JSX_ATTRIBUTE = /(?:<[A-Za-z][\w.]*(?:\s[^<>]*)?\s|^\s*)[\w-]+=$/;

/** Come si scrive la variabile nel codice. In TypeScript il "!" evita un errore: per il compilatore potrebbe mancare. */
function reference(e: SecretEdit): string {
  if (e.python) return `os.environ["${e.name}"]`;
  const ref = `process.env.${e.name}${/\.[cm]?tsx?$/i.test(e.file) ? '!' : ''}`;
  return e.jsx ? `{${ref}}` : ref;
}

/** La riga in cui mettere "import os": dopo commenti iniziali, docstring e "from __future__", che devono restare in cima. */
function pythonImportLine(lines: string[]): number {
  let i = 0;
  const skip = (): void => {
    while (i < lines.length && /^\s*(?:#.*)?$/.test(lines[i] ?? '')) i++;
  };
  skip();
  const quote = /^\s*[rRuU]?("""|''')/.exec(lines[i] ?? '')?.[1];
  if (quote) {
    const first = (lines[i] ?? '').indexOf(quote) + 3;
    if (!(lines[i] ?? '').includes(quote, first)) do i++; while (i < lines.length && !(lines[i] ?? '').includes(quote));
    i++;
    skip();
  }
  while (/^\s*from\s+__future__\s+import\b/.test(lines[i] ?? '')) {
    if ((lines[i] ?? '').includes('(')) while (i < lines.length && !(lines[i] ?? '').includes(')')) i++;
    i++;
  }
  return Math.min(i, lines.length);
}

/** Un valore con # o spazi va tra virgolette, altrimenti dotenv lo taglia. */
function envLine(name: string, value: string): string {
  return `${name}=${/^[\w.:/+@%=,~-]*$/.test(value) ? value : value.includes("'") ? JSON.stringify(value) : `'${value}'`}`;
}

function uniqueName(name: string, taken: Map<string, string>, value: string): string {
  let candidate = name;
  for (let i = 2; taken.has(candidate) && taken.get(candidate) !== value; i++) candidate = `${name}_${i}`;
  taken.set(candidate, value);
  return candidate;
}

function envFileValues(root: string): Map<string, string> {
  const file = path.join(root, '.env');
  const out = new Map<string, string>();
  if (!existsSync(file)) return out;
  for (const l of read(file).split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(l);
    if (m?.[1]) out.set(m[1], (m[2] ?? '').replace(/^(['"])(.*)\1$/, '$2'));
  }
  return out;
}

function applySecretEdit(root: string, e: SecretEdit): void {
  const abs = path.join(root, e.file);
  const text = read(abs);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split('\n');
  // Ricerca di nuovo il valore tra virgolette: un'altra correzione può averlo spostato nella riga o, con "import os", di una riga.
  const variants = [...`'"\``].map((q) => `${q}${e.value}${q}`);
  const at = [e.line - 1, e.line].find((n) => variants.some((q) => (lines[n] ?? '').includes(q)));
  const line = at === undefined ? '' : (lines[at] ?? '');
  const quoted = variants.find((q) => line.includes(q));
  if (!quoted || at === undefined) throw new Error(tr(`${e.file}:${e.line} changed, skipped`, `${e.file}:${e.line} è cambiato, saltato`));
  lines[at] = line.replace(quoted, () => reference(e));
  if (e.python && !/^import\s+(?:[\w.]+\s*,\s*)*os\b(?!\.)/m.test(lines.join('\n'))) lines.splice(pythonImportLine(lines), 0, `import os${eol === '\r\n' ? '\r' : ''}`);
  writeFileSync(abs, lines.join('\n'));

  const env = envFileValues(root);
  if (env.get(e.name) !== e.value) {
    const file = path.join(root, '.env');
    const current = existsSync(file) ? read(file) : '';
    appendFileSync(file, `${current && !current.endsWith('\n') ? '\n' : ''}${envLine(e.name, e.value)}\n`);
  }
  ensureGitignore(root);
}

function migrationsDir(root: string, findings: Finding[]): string {
  const fromFinding = findings.map((f) => path.posix.dirname(f.file)).find((d) => /(^|\/)supabase\/migrations$/.test(d));
  return fromFinding ?? 'supabase/migrations';
}

function timestamp(now: Date): string {
  return now.toISOString().replace(/\D/g, '').slice(0, 14);
}

/** public.User -> public."User": senza virgolette Postgres cercherebbe un'altra tabella (o si fermerebbe su "order"). */
function quoteTable(name: string): string {
  const dot = name.indexOf('.');
  const quote = (p: string) => (/^[a-z_][a-z0-9_]*$/.test(p) && !RESERVED.has(p) ? p : `"${p}"`);
  return dot === -1 ? quote(name) : `${quote(name.slice(0, dot))}.${quote(name.slice(dot + 1))}`;
}
const RESERVED = new Set(['user', 'order', 'group', 'table', 'column', 'check', 'default', 'end', 'grant', 'limit', 'offset', 'references', 'select', 'session_user', 'to', 'union', 'unique', 'when', 'where', 'window', 'with', 'all', 'analyze', 'array', 'case', 'collate', 'desc', 'asc', 'do', 'for', 'from', 'having', 'in', 'into', 'not', 'null', 'on', 'only', 'or', 'primary', 'some', 'then', 'true', 'false', 'using', 'variadic']);

export function rlsMigration(names: string[]): string {
  const body = names.map(quoteTable)
    .map(
      (t) => `alter table ${t} enable row level security;

${tr('-- Example policy: everyone sees and changes only their own rows. Adapt "user_id" to your column,\n-- check it, then remove the two dashes.', '-- Policy di esempio: ognuno vede e modifica solo le proprie righe. Adatta "user_id" alla tua colonna,\n-- controllala, poi togli i due trattini.')}
-- create policy "own rows" on ${t} for all using (auth.uid() = user_id) with check (auth.uid() = user_id);`,
    )
    .join('\n\n');
  return `${tr(
    `-- Created by VibeWarden: turns on Row Level Security.
-- WARNING: without policies the app can no longer read these tables with the public key.
-- Add the policies you need BEFORE applying this migration in production.`,
    `-- Creato da VibeWarden: attiva la Row Level Security.
-- ATTENZIONE: senza policy, l'app non potrà più leggere queste tabelle con la chiave pubblica.
-- Aggiungi le policy di cui hai bisogno PRIMA di applicare la migrazione in produzione.`,
  )}

${body}
`;
}

export function planFixes(root: string, findings: Finding[], now = new Date()): FixAction[] {
  const actions: FixAction[] = [];
  let needsGitignore = false;

  // .env caricato su git: si toglie dall'indice (il file resta sul disco).
  for (const f of findings.filter((x) => x.ruleId === 'ENV001')) {
    actions.push({
      ruleIds: ['ENV001'],
      summary: tr(`Stop tracking ${f.file} in git (the file stays on your computer)`, `Togliere ${f.file} da git (il file resta sul tuo computer)`),
      files: [f.file, '.gitignore'],
      afterwards: tr(
        'The secrets in this file are still in the git history: rotate them (create new keys and delete the old ones).',
        'I segreti di questo file restano nella cronologia di git: ruotali (crea chiavi nuove e cancella le vecchie).',
      ),
      apply: () => {
        execFileSync('git', ['rm', '--cached', '--quiet', '--', f.file], { cwd: root, stdio: 'ignore' });
        ensureGitignore(root, f.file);
      },
    });
  }
  if (findings.some((x) => x.ruleId === 'ENV002' || x.ruleId === 'ENV001')) needsGitignore = true;

  // Segreti tra virgolette in file JS/TS/Python: spostati in .env.
  const taken = envFileValues(root);
  for (const f of findings) {
    const edit = locateSecret(root, f);
    if (!edit) continue;
    edit.name = uniqueName(edit.name, taken, edit.value);
    const ref = reference(edit);
    actions.push({
      ruleIds: [f.ruleId],
      summary: tr(`${edit.file}:${edit.line}: replace the key (${f.secret?.type ?? 'secret'}) with ${ref} and save it in .env`, `${edit.file}:${edit.line}: sostituire la chiave (${f.secret?.type ?? 'segreto'}) con ${ref} e salvarla in .env`),
      files: [edit.file, '.env', '.gitignore'],
      afterwards: tr(
        `The key is still in the git history and may have been seen: rotate it. If ${edit.file} runs in the browser, the key must move to the server (an API route or an edge function).`,
        `La chiave resta nella cronologia di git e potrebbe essere già stata vista: ruotala. Se ${edit.file} gira nel browser, la chiave va spostata sul server (una route API o una edge function).`,
      ),
      apply: () => applySecretEdit(root, edit),
    });
    needsGitignore = false; // applySecretEdit sistema già .gitignore
  }
  if (needsGitignore && !isGitignored(root, '.env')) actions.push(gitignoreAction(root, ['ENV002']));

  // Tabelle Supabase senza RLS: una migrazione nuova (quelle applicate non si toccano).
  const sup = findings.filter((x) => x.ruleId === 'SUP001' && x.details?.table);
  const tables = [...new Set(sup.map((x) => x.details?.table ?? ''))].filter((t) => /^[A-Za-z_][\w.$ -]{0,130}$/.test(t));
  if (tables.length) {
    const dir = migrationsDir(root, sup);
    const file = path.posix.join(dir, `${timestamp(now)}_vibewarden_enable_rls.sql`);
    actions.push({
      ruleIds: ['SUP001'],
      summary: tr(`Create the migration ${file} that enables Row Level Security on ${tables.join(', ')}`, `Creare la migrazione ${file} che attiva la Row Level Security su ${tables.join(', ')}`),
      files: [file],
      afterwards: tr(
        'Without policies the app can no longer read these tables with the public key: add the policies you need (an example is in the file), then apply the migration.',
        "Senza policy l'app non potrà più leggere queste tabelle con la chiave pubblica: aggiungi le policy che ti servono (c'è un esempio nel file), poi applica la migrazione.",
      ),
      apply: () => {
        mkdirSync(path.join(root, dir), { recursive: true });
        writeFileSync(path.join(root, file), rlsMigration(tables));
      },
    });
  }
  return actions;
}
