import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tr } from '../core/i18n.ts';
import { findingKey } from '../core/finding.ts';
import type { Finding, Severity } from '../core/types.ts';
import { countBySeverity } from '../report/json.ts';
import type { ScanResult } from '../scan.ts';
import { licenseFile } from './license.ts';

/**
 * Storico delle scansioni di un progetto. Sta nella cartella delle impostazioni di VibeWarden, non nel
 * progetto: niente file nuovi da ignorare in git, niente segreti (solo punteggi, conteggi e impronte).
 */

const MAX_ENTRIES = 60;

export interface HistoryEntry {
  date: string;
  score: number;
  counts: Record<Severity, number>;
  keys: string[];
  commit?: string;
}

export function historyFile(root: string, env: NodeJS.ProcessEnv = process.env): string {
  const id = createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 16);
  return path.join(path.dirname(licenseFile(env)), 'history', `${id}.json`);
}

export function loadHistory(root: string, env: NodeJS.ProcessEnv = process.env): HistoryEntry[] {
  const file = historyFile(root, env);
  if (!existsSync(file)) return [];
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(data) ? (data as HistoryEntry[]).filter((e) => typeof e?.score === 'number' && Array.isArray(e.keys)) : [];
  } catch {
    return [];
  }
}

function currentCommit(root: string): string | undefined {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

export function entryFor(result: ScanResult, root: string, now = new Date()): HistoryEntry {
  return { date: now.toISOString(), score: result.score, counts: countBySeverity(result.findings), keys: [...new Set(result.findings.map(findingKey))], commit: currentCommit(root) };
}

export function appendHistory(root: string, entry: HistoryEntry, env: NodeJS.ProcessEnv = process.env): void {
  const file = historyFile(root, env);
  const entries = [...loadHistory(root, env), entry].slice(-MAX_ENTRIES);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(entries)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

export interface Comparison {
  previous: HistoryEntry;
  newFindings: Finding[];
  fixed: number;
}

export function compare(previous: HistoryEntry | undefined, result: ScanResult): Comparison | null {
  if (!previous) return null;
  const keys = result.findings.map(findingKey);
  const now = new Set(keys);
  return {
    previous,
    newFindings: result.findings.filter((_, i) => !previous.keys.includes(keys[i] ?? '')),
    fixed: previous.keys.filter((k) => !now.has(k)).length,
  };
}

function day(iso: string): string {
  return iso.slice(0, 10);
}

/** Righe per il terminale, dopo il riepilogo della scansione. */
export function renderComparison(c: Comparison, score: number): string[] {
  const delta = score - c.previous.score;
  const arrow = delta > 0 ? `▲ +${delta}` : delta < 0 ? `▼ ${delta}` : '=';
  const lines = [
    tr(
      `Since the last scan (${day(c.previous.date)}): score ${c.previous.score} → ${score} (${arrow}) · ${c.fixed} fixed · ${c.newFindings.length} new`,
      `Rispetto all'ultima scansione (${day(c.previous.date)}): punteggio ${c.previous.score} → ${score} (${arrow}) · ${c.fixed} risolti · ${c.newFindings.length} nuovi`,
    ),
  ];
  for (const f of c.newFindings.slice(0, 5)) lines.push(`  🆕 ${f.ruleId} ${f.title} · ${f.file}${f.line ? `:${f.line}` : ''}`);
  if (c.newFindings.length > 5) lines.push(tr(`  …and ${c.newFindings.length - 5} more`, `  …e altri ${c.newFindings.length - 5}`));
  return lines;
}

/** Tabella per `vibewarden history`. */
export function renderHistory(entries: HistoryEntry[], limit = 15): string {
  if (entries.length === 0) return tr('No scans recorded yet for this folder: run "vibewarden scan" first.\n', 'Nessuna scansione registrata per questa cartella: esegui prima "vibewarden scan".\n');
  const rows = entries.slice(-limit);
  const out = [tr('Date        Score  Crit. High  Med.  Low   Commit', 'Data        Punti  Crit. Alti  Medi  Bassi Commit')];
  for (const e of rows) {
    const bar = '█'.repeat(Math.round(e.score / 10)).padEnd(10, '·');
    out.push(
      `${day(e.date)}  ${String(e.score).padStart(3)}    ${String(e.counts.critical).padStart(3)}  ${String(e.counts.high).padStart(4)}  ${String(e.counts.medium).padStart(4)}  ${String(e.counts.low).padStart(4)}  ${(e.commit ?? '').padEnd(8)} ${bar}`,
    );
  }
  const first = rows[0];
  const last = rows.at(-1);
  if (first && last && rows.length > 1) {
    out.push('', tr(`From ${day(first.date)} to ${day(last.date)}: score ${first.score} → ${last.score}.`, `Dal ${day(first.date)} al ${day(last.date)}: punteggio ${first.score} → ${last.score}.`));
  }
  return `${out.join('\n')}\n`;
}

/** Righe aggiunte da una pull request: file → numeri di riga, da `git diff -U0 base...HEAD`. */
export function parseAddedLines(diff: string): Map<string, Set<number>> {
  const added = new Map<string, Set<number>>();
  let file: string | null = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).trim();
      file = target === '/dev/null' ? null : target.replace(/^b\//, '');
      if (file && !added.has(file)) added.set(file, new Set());
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && file) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      const set = added.get(file);
      for (let i = 0; i < count; i++) set?.add(start + i);
    }
  }
  return added;
}

export function addedLinesSince(root: string, base: string): Map<string, Set<number>> | null {
  if (!/^[\w./-]{1,200}$/.test(base)) return null;
  const run = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024 });
  try {
    try {
      run('rev-parse', '--verify', '--quiet', `origin/${base}`);
    } catch {
      run('fetch', '--quiet', '--no-tags', '--depth=100', 'origin', base);
    }
    // --relative: percorsi dalla cartella analizzata, come nei risultati. Senza, in una sottocartella nessun problema sembrerebbe nuovo.
    return parseAddedLines(run('-c', 'core.quotepath=off', 'diff', '--relative', '--unified=0', '--no-color', '--no-ext-diff', `origin/${base}...HEAD`));
  } catch {
    return null;
  }
}

/** Problemi che stanno su righe aggiunte dalla PR, più i file nuovi interi (.env aggiunto, dump…). */
export function introducedBy(findings: Finding[], added: Map<string, Set<number>>): Finding[] {
  return findings.filter((f) => {
    const lines = added.get(f.file);
    if (!lines) return false;
    return f.line === undefined ? lines.size > 0 : lines.has(f.line);
  });
}
