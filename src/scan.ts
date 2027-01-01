import { tr } from './core/i18n.ts';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { getGitInfo, ignoredDirectories } from './core/git.ts';
import { gitignoreMatcher } from './core/gitignore.ts';
import { LIMITS } from './core/limits.ts';
import { computeScore } from './core/score.ts';
import { SEVERITY_RANK, type Finding, type ProjectContext, type ScanFile, type ScanWarning } from './core/types.ts';
import { readText, walk } from './core/walker.ts';
import { checkApiRoutes, middlewareProtectsApi } from './rules/api.ts';
import { checkCors } from './rules/cors.ts';
import { checkDebugByName, checkDebugContent } from './rules/debug.ts';
import { checkDependencies } from './rules/deps/index.ts';
import { checkEnvFiles, isEnvFileName } from './rules/env.ts';
import { checkFirebaseRules } from './rules/firebase.ts';
import { checkHistory, checkSecrets } from './rules/secrets/index.ts';
import { checkFirebaseAdvanced } from './pro/rules/firebase-advanced.ts';
import { checkSupabaseAdvanced } from './pro/rules/supabase-advanced.ts';
import { buildSupabaseModel, checkSupabaseClient, checkSupabaseMigrations } from './rules/supabase.ts';

export interface ScanOptions {
  root: string;
  history: boolean;
  offline: boolean;
  userAgent: string;
  /** Per chi mostra l'avanzamento (la pagina del sito). */
  onProgress?: (done: number, total: number) => void;
}

export interface ScanResult {
  projectName: string;
  score: number;
  findings: Finding[];
  warnings: ScanWarning[];
  filesScanned: number;
  filesSkipped: number;
  /** Finding esclusi con un commento vibewarden-ignore: sempre mostrati, per trasparenza. */
  ignored?: number;
  gitHistoryScanned: boolean;
  durationMs: number;
  /** "url" per scan-url: filesScanned conta allora le richieste HTTP fatte. */
  target?: 'repo' | 'url';
  /** Nella cartella non c'è codice da controllare: un punteggio qui sarebbe una rassicurazione falsa. */
  noCode?: boolean;
}

export async function runScan(options: ScanOptions): Promise<ScanResult> {
  const started = Date.now();
  const deadline = started + LIMITS.scanTimeoutMs;
  const root = realpathSync(options.root);
  const warnings: ScanWarning[] = [];

  const walked = walk(root, deadline);
  if (walked.truncated) {
    warnings.push({
      code: 'walk-truncated',
      message: tr(`Scan stopped at ${walked.entries.length} files (file or time limit reached).`, `Analisi interrotta a ${walked.entries.length} file (limite di file o di tempo raggiunto).`),
    });
  }

  const git = await getGitInfo(root, walked.entries.map((e) => e.path));
  if (!git) {
    warnings.push({
      code: 'no-git',
      message: tr('The folder is not a git repository: .env and history checks are limited.', 'La cartella non è un repository git: controlli su .env e cronologia limitati.'),
    });
  }

  // Senza git (un progetto scaricato come ZIP) si leggono i .gitignore: un .env già escluso non è un segreto pubblicato.
  const sizes = new Map(walked.entries.map((e) => [e.path, e]));
  const excluded = git
    ? null
    : gitignoreMatcher(walked.entries, (p) => {
        const e = sizes.get(p);
        return e ? readText(e.absPath, e.size) : null;
      });
  const files: ScanFile[] = [];
  for (const entry of walked.entries) {
    const isEnvFile = isEnvFileName(path.posix.basename(entry.path));
    const tracked = git?.tracked.has(entry.path) ?? false;
    const ignored = excluded ? excluded(entry.path) : !tracked && (git?.ignored.has(entry.path) ?? false);
    // Rispettiamo .gitignore (build, cache, file locali), tranne per i .env: lì cerchiamo variabili pubbliche.
    if (ignored && !isEnvFile) continue;
    files.push({ ...entry, isEnvFile, tracked, exposed: !ignored });
  }
  // Un .env dentro una cartella ignorata per intero (es. una copia di un altro progetto) non fa parte di questo.
  if (git) {
    const dirs = [...new Set(files.filter((f) => f.isEnvFile && !f.exposed).map((f) => path.posix.dirname(f.path)))].filter((d) => d !== '.');
    const ignoredDirs = await ignoredDirectories(root, dirs);
    if (ignoredDirs.size > 0) {
      const inIgnoredDir = (p: string) => [...ignoredDirs].some((d) => p.startsWith(`${d}/`));
      files.splice(0, files.length, ...files.filter((f) => !(f.isEnvFile && !f.exposed && inIgnoredDir(f.path))));
    }
  }

  const ctx = buildContext(files);
  const findings: Finding[] = [];
  let skipped = 0;
  let analyzed = 0;
  for (const file of files) {
    if (Date.now() > deadline) {
      warnings.push({ code: 'scan-timeout', message: tr('Maximum scan time reached: partial results.', 'Tempo massimo di analisi raggiunto: risultati parziali.') });
      break;
    }
    analyzed++;
    if (analyzed % 25 === 0) options.onProgress?.(analyzed, files.length);
    findings.push(...checkDebugByName(file));
    const content = readText(file.absPath, file.size);
    if (content === null) {
      if (file.size > LIMITS.maxFileBytes) skipped++;
      continue;
    }
    const lines = content.split(/\r?\n/);
    findings.push(...checkSecrets(file, lines));
    findings.push(...checkCors(file, lines));
    findings.push(...checkDebugContent(file, content));
    findings.push(...checkFirebaseRules(file, lines, content));
    findings.push(...checkFirebaseAdvanced(file, lines, content));
    findings.push(...checkSupabaseClient(file, lines, content, ctx));
    findings.push(...checkApiRoutes(file, lines, content, ctx));
  }
  if (skipped > 0) {
    warnings.push({ code: 'large-files', message: tr(`${skipped} files larger than 1 MB were not read.`, `${skipped} file più grandi di 1 MB non sono stati letti.`) });
  }

  findings.push(...checkEnvFiles(root, files, git !== null));
  const supabase = buildSupabaseModel(files, ctx);
  findings.push(...checkSupabaseMigrations(supabase));
  findings.push(...checkSupabaseAdvanced(supabase, files));
  findings.push(...(await checkDependencies(files, { offline: options.offline, userAgent: options.userAgent }, warnings)));

  let gitHistoryScanned = false;
  if (options.history && git) {
    const known = new Set(findings.flatMap((f) => (f.secret ? [f.secret.fingerprint] : [])));
    const before = warnings.length;
    findings.push(...(await checkHistory(root, known, warnings)));
    gitHistoryScanned = warnings.length === before;
  }

  const { kept, ignored } = applyIgnoreComments(sortFindings(findings), files);
  const noCode = kept.length === 0 && ignored === 0 && !files.some((f) => f.isEnvFile || isCheckable(f.path));
  if (noCode) {
    warnings.unshift({
      code: 'no-code',
      message: tr('No code found in this folder, so there is no score. Open the folder of your project, the one with package.json.', 'In questa cartella non c\'è codice, quindi non c\'è un punteggio. Apri la cartella del tuo progetto, quella con package.json.'),
    });
  }
  return {
    projectName: path.basename(root),
    score: computeScore(kept),
    findings: kept,
    warnings,
    filesScanned: analyzed,
    filesSkipped: skipped,
    ignored,
    gitHistoryScanned,
    durationMs: Date.now() - started,
    ...(noCode ? { noCode } : {}),
  };
}

// Larga di proposito: nel dubbio il punteggio si dà. Restano fuori testi, immagini, documenti e cartelle vuote.
const CHECKABLE =
  /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|css|scss|py|ipynb|rb|erb|php|go|java|kts?|swift|dart|cs|fs|rs|ex|exs|scala|lua|pl|r|c|h|cc|cpp|hpp|m|mm|sol|sql|prisma|graphql|rules|sh|bash|ps1|bat|cmd|json|jsonc|ya?ml|toml|ini|cfg|conf|properties|xml|gradle|tf|tfvars|lock|env|pem|key)$|(?:^|\/)(?:Dockerfile|Makefile|Procfile|Gemfile|Pipfile|requirements[^/]*\.txt)$/i;

function isCheckable(file: string): boolean {
  return CHECKABLE.test(file);
}

// "vibewarden-ignore" esclude tutto; "vibewarden-ignore SEC001, COR003" solo quelle regole.
const IGNORE_COMMENT = /vibewarden-ignore(?:\s+([A-Z]{3}\d{3}(?:\s*,\s*[A-Z]{3}\d{3}){0,20}))?/;
const COMMENT_ONLY = /^\s*(?:\/\/|#|--|\{?\s*\/\*|\*|<!--)/;

/**
 * Un commento vibewarden-ignore sulla stessa riga o su quella precedente esclude il finding.
 * Vale solo per i file attuali: un segreto nella cronologia git (SEC020) non si può "ignorare".
 */
function applyIgnoreComments(findings: Finding[], files: ScanFile[]): { kept: Finding[]; ignored: number } {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const cache = new Map<string, string[]>();
  const linesOf = (p: string) => {
    let cached = cache.get(p);
    if (!cached) {
      const file = byPath.get(p);
      cached = file ? (readText(file.absPath, file.size, LIMITS.maxLockfileBytes) ?? '').split(/\r?\n/) : [];
      cache.set(p, cached);
    }
    return cached;
  };
  const isIgnored = (f: Finding): boolean => {
    if (!f.line || f.commit) return false;
    const lines = linesOf(f.file);
    const previous = lines[f.line - 2] ?? '';
    // La riga sopra conta solo se è un commento a sé: un commento in fondo alla riga N non copre la N+1.
    const candidates = [lines[f.line - 1] ?? '', COMMENT_ONLY.test(previous) ? previous : ''];
    return candidates.some((line) => {
      const m = IGNORE_COMMENT.exec(line);
      return m !== null && (!m[1] || m[1].split(/\s*,\s*/).includes(f.ruleId));
    });
  };
  const kept = findings.filter((f) => !isIgnored(f));
  return { kept, ignored: findings.length - kept.length };
}

const MIDDLEWARE_FILES = ['middleware', 'proxy'].flatMap((name) =>
  ['', 'src/'].flatMap((dir) => ['ts', 'js', 'mjs'].map((ext) => `${dir}${name}.${ext}`)),
);

function buildContext(files: ScanFile[]): ProjectContext {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const read = (f: ScanFile | undefined) => (f ? (readText(f.absPath, f.size) ?? '') : '');
  return {
    viteProject: files.some((f) => /^vite\.config\.[cm]?[jt]s$/.test(f.path)),
    usesSupabase:
      files.some((f) => /(?:^|\/)supabase\//.test(f.path)) ||
      files.some((f) => path.posix.basename(f.path) === 'package.json' && read(f).includes('"@supabase/')),
    nextMiddlewareAuth: MIDDLEWARE_FILES.some((p) => {
      const content = read(byPath.get(p));
      return content.length > 0 && middlewareProtectsApi(content);
    }),
    openEdgeFunctions: openEdgeFunctions(files.filter((f) => f.exposed && /(?:^|\/)supabase\/config\.toml$/.test(f.path)).map(read)),
  };
}

function openEdgeFunctions(configs: string[]): Set<string> {
  const open = new Set<string>();
  for (const text of configs) {
    let name = '';
    for (const line of text.split(/\r?\n/)) {
      const section = /^\s*\[([^\]]+)\]/.exec(line)?.[1];
      if (section !== undefined) name = /^functions\.["']?([\w-]+)["']?$/.exec(section.trim())?.[1] ?? '';
      else if (name && /^\s*verify_jwt\s*=\s*false\b/.test(line)) open.add(name);
    }
  }
  return open;
}

/** Deduplica e ordina: prima i più gravi, poi per file e riga. La numerazione di fix-prompts.md segue questo ordine. */
export function sortFindings(findings: Finding[]): Finding[] {
  return dedupe(findings).sort(compareFindings);
}

function dedupe(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((f) => {
    // L'estratto distingue problemi diversi sulla stessa riga (es. due pacchetti in un lockfile minificato).
    const key = [f.ruleId, f.file, f.line, f.commit, f.secret?.fingerprint, f.evidence].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function compareFindings(a: Finding, b: Finding): number {
  return (
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    a.file.localeCompare(b.file) ||
    (a.line ?? 0) - (b.line ?? 0)
  );
}
