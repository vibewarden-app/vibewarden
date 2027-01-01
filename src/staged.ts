import { tr } from './core/i18n.ts';
import path from 'node:path';
import { makeFinding } from './core/finding.ts';
import { runGit, runGitRaw } from './core/git.ts';
import { LIMITS } from './core/limits.ts';
import { computeScore } from './core/score.ts';
import type { Finding, ScanFile, ScanWarning } from './core/types.ts';
import { decodeText, SKIP_DIRS } from './core/walker.ts';
import { isEnvFileName } from './rules/env.ts';
import { checkSecrets } from './rules/secrets/index.ts';
import { sortFindings, type ScanResult } from './scan.ts';

const MAX_STAGED_FILES = 5_000;
const BLOB_HEADER = /^[0-9a-f]+ (\w+) (\d+)$/;

/**
 * Analizza SOLO il contenuto in stage (ciò che sta per essere committato) con le regole su segreti e .env.
 * Pensato per l'hook pre-commit: niente rete, nessun file scritto, niente cronologia.
 */
export async function runStagedScan(cwd: string): Promise<ScanResult> {
  const started = Date.now();
  const top = await runGit(cwd, ['rev-parse', '--show-toplevel']);
  if (!top || top.code !== 0) throw new Error(tr('The folder is not a git repository.', 'La cartella non è un repository git.'));
  const root = top.stdout.trim();
  const list = await runGit(root, ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR']);
  if (!list || list.code !== 0) throw new Error(tr('Could not read the list of staged files.', 'Impossibile leggere l\'elenco dei file in stage.'));

  const warnings: ScanWarning[] = [];
  let paths = list.stdout
    .split('\0')
    .filter((p) => p.length > 0 && !p.includes('\n') && !p.split('/').some((s) => SKIP_DIRS.has(s)));
  if (paths.length > MAX_STAGED_FILES) {
    warnings.push({ code: 'staged-truncated', message: tr(`Only the first ${MAX_STAGED_FILES} staged files were checked.`, `Controllati solo i primi ${MAX_STAGED_FILES} file in stage.`) });
    paths = paths.slice(0, MAX_STAGED_FILES);
  }

  const findings: Finding[] = [];
  for (const p of paths) {
    if (isEnvFileName(path.posix.basename(p))) {
      findings.push(makeFinding('ENV001', { file: p, evidence: tr('The file is about to be committed to the repository.', 'Il file sta per essere salvato nel repository.') }));
    }
  }

  const { blobs, skipped } = await readStagedBlobs(root, paths);
  for (const [p, buf] of blobs) {
    const text = decodeText(buf);
    if (text === null) continue; // binario
    const file: ScanFile = {
      path: p,
      absPath: path.join(root, p),
      size: buf.length,
      isEnvFile: isEnvFileName(path.posix.basename(p)),
      tracked: true,
      exposed: true,
    };
    findings.push(...checkSecrets(file, text.split(/\r?\n/)));
  }
  if (skipped > 0) {
    warnings.push({ code: 'large-files', message: tr(`${skipped} staged files larger than 1 MB were not read.`, `${skipped} file in stage più grandi di 1 MB non sono stati letti.`) });
  }

  const sorted = sortFindings(findings);
  return {
    projectName: path.basename(root),
    score: computeScore(sorted),
    findings: sorted,
    warnings,
    filesScanned: paths.length,
    filesSkipped: skipped,
    gitHistoryScanned: false,
    durationMs: Date.now() - started,
  };
}

/**
 * Legge il contenuto dall'indice con due soli processi git: prima le dimensioni (--batch-check),
 * poi solo i file abbastanza piccoli (--batch). ":percorso" indica la versione in stage.
 */
async function readStagedBlobs(root: string, paths: string[]): Promise<{ blobs: Map<string, Buffer>; skipped: number }> {
  const blobs = new Map<string, Buffer>();
  if (paths.length === 0) return { blobs, skipped: 0 };
  const input = (list: string[]) => `${list.map((p) => `:${p}`).join('\n')}\n`;

  const check = await runGit(root, ['cat-file', '--batch-check'], input(paths));
  if (!check || check.code !== 0) throw new Error(tr('Could not read the staged files.', 'Impossibile leggere i file in stage.'));
  const small: string[] = [];
  let skipped = 0;
  check.stdout.split('\n').forEach((header, i) => {
    const m = BLOB_HEADER.exec(header);
    const p = paths[i];
    if (!m || !p || m[1] !== 'blob') return;
    if (Number(m[2]) > LIMITS.maxFileBytes) skipped++;
    else small.push(p);
  });
  if (small.length === 0) return { blobs, skipped };

  const res = await runGitRaw(root, ['cat-file', '--batch'], input(small), small.length * (LIMITS.maxFileBytes + 128));
  if (!res || res.code !== 0) throw new Error(tr('Could not read the content of the staged files.', 'Impossibile leggere il contenuto dei file in stage.'));
  const out = res.stdout;
  let pos = 0;
  for (const p of small) {
    const nl = out.indexOf(10, pos);
    if (nl === -1) break;
    const m = BLOB_HEADER.exec(out.subarray(pos, nl).toString('utf8'));
    pos = nl + 1;
    if (!m) continue; // "missing": nessun contenuto segue
    const size = Number(m[2]);
    if (m[1] === 'blob') blobs.set(p, out.subarray(pos, pos + size));
    pos += size + 1;
  }
  return { blobs, skipped };
}
