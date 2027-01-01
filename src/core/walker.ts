import { readdirSync, readFileSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { LIMITS } from './limits.ts';

export const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.output',
  '.vercel',
  '.netlify',
  '.turbo',
  '.cache',
  '.parcel-cache',
  'coverage',
  'vendor',
  '__pycache__',
  '.venv',
  'venv',
  '.vibewarden',
]);

/** File che produciamo noi: non vanno rianalizzati. */
const GENERATED_FILES = new Set([
  'vibewarden-report.json',
  'vibewarden-report.html',
  'vibewarden.sarif',
  'fix-prompts.md',
  'vibewarden-url-report.json',
  'vibewarden-url-report.html',
  'fix-prompts-url.md',
]);

export interface WalkEntry {
  path: string;
  absPath: string;
  size: number;
}

export interface WalkResult {
  entries: WalkEntry[];
  truncated: boolean;
}

export function walk(root: string, deadline: number): WalkResult {
  const entries: WalkEntry[] = [];
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) break;
    let dirents: Dirent[];
    try {
      dirents = readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of dirents) {
      // Mai seguire symlink o junction: potrebbero puntare fuori dalla cartella analizzata.
      if (d.isSymbolicLink()) continue;
      const absPath = path.join(current.dir, d.name);
      if (d.isDirectory()) {
        if (!SKIP_DIRS.has(d.name) && current.depth < LIMITS.maxDepth) {
          stack.push({ dir: absPath, depth: current.depth + 1 });
        }
        continue;
      }
      if (!d.isFile() || GENERATED_FILES.has(d.name)) continue;
      if (entries.length >= LIMITS.maxFiles || Date.now() > deadline) {
        return { entries: sortEntries(entries), truncated: true };
      }
      let size: number;
      try {
        size = statSync(absPath).size;
      } catch {
        continue;
      }
      entries.push({ path: toPosix(path.relative(root, absPath)), absPath, size });
    }
  }
  return { entries: sortEntries(entries), truncated: false };
}

/** Restituisce il testo del file, oppure null se è troppo grande o binario. */
export function readText(absPath: string, size: number, maxBytes: number = LIMITS.maxFileBytes): string | null {
  if (size > maxBytes) return null;
  let buf: Buffer;
  try {
    buf = readFileSync(absPath);
  } catch {
    return null;
  }
  if (buf.length > maxBytes) return null;
  return decodeText(buf);
}

/** Il testo di un file, oppure null se è binario. PowerShell su Windows crea i .env in UTF-16: vanno letti anche quelli. */
export function decodeText(buf: Buffer): string | null {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2, buf.length - (buf.length % 2))).swap16().toString('utf16le');
  return buf.subarray(0, 8000).includes(0) ? null : buf.toString('utf8');
}

function sortEntries(entries: WalkEntry[]): WalkEntry[] {
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}
