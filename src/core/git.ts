import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { LIMITS } from './limits.ts';

export interface GitResult {
  code: number;
  stdout: string;
}

export interface GitInfo {
  tracked: Set<string>;
  /** Solo tra i percorsi candidati non tracciati. */
  ignored: Set<string>;
}

/**
 * Esegue git senza shell, con argomenti come array: nessuna injection possibile dai nomi dei file.
 * Restituisce null se git manca, va in timeout o produce troppo output.
 */
export async function runGit(
  cwd: string,
  args: string[],
  input?: string,
  maxBytes = 8 * 1024 * 1024,
): Promise<GitResult | null> {
  const res = await runGitRaw(cwd, args, input, maxBytes);
  return res ? { code: res.code, stdout: res.stdout.toString('utf8') } : null;
}

/** Come runGit, ma restituisce i byte grezzi (serve per `cat-file --batch`, dove le dimensioni sono in byte). */
export function runGitRaw(
  cwd: string,
  args: string[],
  input?: string,
  maxBytes = 8 * 1024 * 1024,
): Promise<{ code: number; stdout: Buffer } | null> {
  return new Promise((resolve) => {
    const child = spawn('git', ['-c', 'core.quotepath=off', ...args], {
      cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    const fail = () => {
      failed = true;
      child.kill();
      resolve(null);
    };
    const timer = setTimeout(fail, LIMITS.gitTimeoutMs);
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.stdout.on('data', (chunk: Buffer) => {
      if (failed) return;
      size += chunk.length;
      if (size > maxBytes) {
        clearTimeout(timer);
        fail();
        return;
      }
      chunks.push(chunk);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (!failed) resolve({ code: code ?? 1, stdout: Buffer.concat(chunks) });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

/**
 * Legge l'output di git riga per riga mentre arriva, senza tenerlo in memoria. Se supera il limite di byte o di tempo
 * si ferma e vale ciò che ha già letto ("partial").
 */
export function streamGitLines(
  cwd: string,
  args: string[],
  maxBytes: number,
  timeoutMs: number,
  onLine: (line: string) => void,
): Promise<'done' | 'partial' | 'failed'> {
  return new Promise((resolve) => {
    const child = spawn('git', ['-c', 'core.quotepath=off', ...args], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const decoder = new StringDecoder('utf8');
    let rest = '';
    let size = 0;
    let stopped = false;
    const stop = (result: 'partial' | 'failed') => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      child.kill();
      resolve(result);
    };
    const timer = setTimeout(() => stop('partial'), timeoutMs);
    child.on('error', () => stop('failed'));
    child.stdout.on('data', (chunk: Buffer) => {
      if (stopped) return;
      size += chunk.length;
      const lines = (rest + decoder.write(chunk)).split('\n');
      rest = lines.pop() ?? '';
      // Una riga sola di molti MB (file minificato): non serve e farebbe crescere la memoria.
      if (rest.length > MAX_LINE) rest = rest.slice(0, MAX_LINE);
      for (const line of lines) onLine(line);
      if (size > maxBytes) stop('partial');
    });
    child.on('close', (code) => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      if (rest) onLine(rest);
      resolve(code === 0 ? 'done' : 'failed');
    });
  });
}

const MAX_LINE = 1024 * 1024;

export async function getGitInfo(root: string, candidates: string[]): Promise<GitInfo | null> {
  const inside = await runGit(root, ['rev-parse', '--is-inside-work-tree']);
  if (!inside || inside.code !== 0 || inside.stdout.trim() !== 'true') return null;

  const ls = await runGit(root, ['ls-files', '-z', '--cached'], undefined, 64 * 1024 * 1024);
  if (!ls || ls.code !== 0) return null;
  const tracked = new Set(splitNul(ls.stdout));

  const untracked = candidates.filter((p) => !tracked.has(p));
  const ignored = new Set<string>();
  if (untracked.length > 0) {
    // check-ignore esce con 1 quando nessun file è ignorato: non è un errore.
    const res = await runGit(root, ['check-ignore', '-z', '--stdin'], `${untracked.join('\0')}\0`);
    for (const p of splitNul(res?.stdout ?? '')) ignored.add(p);
  }
  return { tracked, ignored };
}

/** Quali tra le cartelle indicate sono escluse da .gitignore (per intero). */
export async function ignoredDirectories(root: string, dirs: string[]): Promise<Set<string>> {
  if (dirs.length === 0) return new Set();
  const res = await runGit(root, ['check-ignore', '-z', '--stdin'], `${dirs.map((d) => `${d}/`).join('\0')}\0`);
  return new Set(splitNul(res?.stdout ?? '').map((d) => d.replace(/\/$/, '')));
}

function splitNul(text: string): string[] {
  return text.split('\0').filter((p) => p.length > 0);
}
