// Un disco in memoria: lo scanner legge da qui i file scelti dalla persona. Niente viene scritto da nessuna parte.
import { Buffer } from './buffer.js';
import templates from 'virtual:templates';

let root = '';
let files = new Map();
let dirs = new Map();

/** entries: Map percorso -> { size, data: Uint8Array | null } (null: troppo grande o binario, conta solo il nome). */
export function mount(name, entries) {
  root = `/${name}`;
  files = new Map();
  dirs = new Map([[root, new Map()]]);
  for (const [rel, entry] of entries) {
    const parts = rel.split('/');
    let dir = root;
    for (const part of parts.slice(0, -1)) {
      const next = `${dir}/${part}`;
      if (!dirs.has(next)) {
        dirs.set(next, new Map());
        dirs.get(dir).set(part, true);
      }
      dir = next;
    }
    dirs.get(dir).set(parts.at(-1), false);
    files.set(`${dir}/${parts.at(-1)}`, entry);
  }
  return root;
}

const missing = (p) => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });

export function readdirSync(dir) {
  const list = dirs.get(dir);
  if (!list) throw missing(dir);
  return [...list].map(([name, isDir]) => ({ name, isDirectory: () => isDir, isFile: () => !isDir, isSymbolicLink: () => false }));
}

export function readFileSync(file, encoding) {
  if (file instanceof URL || typeof file !== 'string') {
    const text = templates[/templates\/fix\/(.+)$/.exec(String(file))?.[1] ?? ''];
    if (text === undefined) throw missing(String(file));
    return text;
  }
  const entry = files.get(file);
  if (!entry?.data) throw missing(file);
  const buf = Buffer.from(entry.data);
  return encoding ? buf.toString('utf8') : buf;
}

export function statSync(file) {
  const entry = files.get(file);
  if (!entry) throw missing(file);
  return { size: entry.size, mtimeMs: 0, isDirectory: () => false };
}

export const existsSync = (p) => files.has(p) || dirs.has(p);
export const realpathSync = (p) => p;
const readOnly = () => {
  throw new Error('read-only');
};
export { readOnly as writeFileSync, readOnly as mkdirSync, readOnly as renameSync, readOnly as rmSync, readOnly as appendFileSync, readOnly as chmodSync, readOnly as copyFileSync };
