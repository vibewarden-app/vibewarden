import { tr } from '../../core/i18n.ts';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeFinding } from '../../core/finding.ts';
import { runGit, streamGitLines } from '../../core/git.ts';
import { LIMITS } from '../../core/limits.ts';
import { DOC_FILE } from '../../core/paths.ts';
import type { Finding, ScanWarning } from '../../core/types.ts';
import { SKIP_DIRS } from '../../core/walker.ts';
import { isEnvFileName } from '../env.ts';
import { evidenceFor, findSecretsInLine } from './detect.ts';

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
/** Enormi e senza segreti: rallenterebbero la lettura della cronologia senza trovare nulla. */
const EXCLUDED = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'uv.lock', 'poetry.lock', 'composer.lock', 'Cargo.lock', '*.min.js', '*.map', '*.svg'];
const CACHE_VERSION = 1;

interface HistoryHit {
  ruleId: string;
  file: string;
  line: number;
  commit: string;
  /** Già redatto: qui, come nel report, il valore vero non c'è mai. */
  evidence: string;
  secret: { type: string; masked: string; fingerprint: string };
}

interface HistoryScan {
  hits: HistoryHit[];
  /** false: la cronologia è troppo lunga, si è letta solo la parte più recente. */
  complete: boolean;
}

/**
 * Cerca segreti nelle righe AGGIUNTE negli ultimi commit.
 * `known` contiene le impronte già trovate nei file attuali: quelle non vengono ripetute.
 */
export async function checkHistory(root: string, known: Set<string>, warnings: ScanWarning[]): Promise<Finding[]> {
  const head = await runGit(root, ['rev-parse', 'HEAD', '--is-shallow-repository']);
  const [commit = '', shallow = ''] = (head?.code === 0 ? head.stdout : '').split(/\r?\n/);
  const scan = commit ? (readCache(root, commit) ?? (await readHistory(root))) : null;
  if (!scan) {
    warnings.push({
      code: 'history-unavailable',
      message: tr('Git history not scanned (no commits or git not available).', 'Cronologia git non analizzata (nessun commit o git non disponibile).'),
    });
    return [];
  }
  writeCache(root, commit, scan);
  if (shallow === 'true') {
    warnings.push({
      code: 'history-shallow',
      message: tr('Only part of the git history was downloaded here (shallow clone): older commits were not checked. In GitHub Actions use "fetch-depth: 0".', 'Qui c\'è solo una parte della cronologia git (clone parziale): i commit più vecchi non sono stati controllati. In GitHub Actions usa "fetch-depth: 0".'),
    });
  } else if (!scan.complete) {
    warnings.push({
      code: 'history-partial',
      message: tr('The git history is very long: only the most recent part was checked.', 'La cronologia git è molto lunga: è stata controllata solo la parte più recente.'),
    });
  }
  return scan.hits
    .filter((h) => !known.has(h.secret.fingerprint))
    .map((h) =>
      makeFinding('SEC020', {
        file: h.file,
        line: h.line,
        commit: h.commit,
        evidence: h.evidence,
        secret: h.secret,
        // Una chiave di prova nella cronologia non è più grave della stessa chiave nei file di oggi.
        severity: h.ruleId === 'SEC004' ? 'low' : undefined,
      }),
    );
}

async function readHistory(root: string): Promise<HistoryScan | null> {
  const hits: HistoryHit[] = [];
  const seen = new Set<string>();
  let commits = 0;
  let commit = '';
  let file: string | null = null;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  // Una riga aggiunta si controlla insieme alla successiva (serve alle chiavi private su più righe).
  let pending: { text: string; file: string; line: number } | null = null;

  const scanAdded = (text: string, nextLine: string, filePath: string, lineNo: number): void => {
    for (const hit of findSecretsInLine(text, nextLine)) {
      // Come nei file attuali: in un README un indirizzo di database con password è quasi sempre un esempio.
      if (seen.has(hit.fingerprint) || (hit.ruleId === 'SEC011' && DOC_FILE.test(filePath))) continue;
      seen.add(hit.fingerprint);
      hits.push({
        ruleId: hit.ruleId,
        file: filePath,
        line: lineNo,
        commit,
        evidence: evidenceFor(text, isEnvFileName(path.posix.basename(filePath))),
        secret: { type: hit.type, masked: hit.masked, fingerprint: hit.fingerprint },
      });
    }
  };
  const flush = (next = ''): void => {
    if (pending) scanAdded(pending.text, next, pending.file, pending.line);
    pending = null;
  };

  const result = await streamGitLines(
    root,
    [
      'log',
      '-p',
      `-n${LIMITS.historyCommits}`,
      '--format=%x00%h',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--no-prefix',
      '--no-renames',
      '--relative',
      '-U0',
      '--',
      '.',
      ...EXCLUDED.map((p) => `:(exclude,glob)**/${p}`),
    ],
    LIMITS.historyMaxBytes,
    LIMITS.historyTimeoutMs,
    (raw) => {
      if (oldLeft > 0 || newLeft > 0) {
        if (raw.startsWith('+')) {
          const text = raw.slice(1);
          flush(text);
          if (file) pending = { text, file, line: newLine };
          newLeft--;
          newLine++;
          return;
        }
        flush();
        if (raw.startsWith('-')) {
          oldLeft--;
          return;
        }
        if (raw.startsWith('\\')) return;
        oldLeft = 0;
        newLeft = 0;
      }
      flush();
      if (raw.startsWith('\0')) {
        commits++;
        commit = raw.slice(1).trim();
        file = null;
      } else if (raw.startsWith('+++ ')) {
        const p = unquotePath(raw.slice(4).trim());
        file = p === '/dev/null' || isSkippedPath(p) ? null : p;
      } else {
        const hunk = HUNK.exec(raw);
        if (hunk) {
          oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
          newLine = Number(hunk[2]);
          newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
        }
      }
    },
  );
  flush();
  return result === 'failed' ? null : { hits, complete: result === 'done' && commits < LIMITS.historyCommits };
}

/**
 * L'estensione analizza a ogni salvataggio: finché l'ultimo commit è lo stesso, la cronologia non cambia.
 * Solo con VIBEWARDEN_CACHE_DIR (lo imposta l'estensione). Il file contiene anteprime mascherate, mai i valori.
 */
function cacheFile(root: string): string | null {
  const dir = process.env.VIBEWARDEN_CACHE_DIR;
  return dir ? path.join(dir, `history-${createHash('sha256').update(`${root}\n${tr('en', 'it')}`).digest('hex').slice(0, 24)}.json`) : null;
}

function readCache(root: string, commit: string): HistoryScan | null {
  const file = cacheFile(root);
  if (!file) return null;
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as { version?: number; commit?: string; scan?: HistoryScan };
    return data.version === CACHE_VERSION && data.commit === commit && Array.isArray(data.scan?.hits) ? data.scan : null;
  } catch {
    return null;
  }
}

function writeCache(root: string, commit: string, scan: HistoryScan): void {
  const file = cacheFile(root);
  if (!file) return;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: CACHE_VERSION, commit, scan }), { mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    // la cache è un di più
  }
}

function isSkippedPath(p: string): boolean {
  return p.split('/').some((segment) => SKIP_DIRS.has(segment));
}

function unquotePath(p: string): string {
  if (p.length >= 2 && p.startsWith('"') && p.endsWith('"')) {
    return p.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  return p;
}
