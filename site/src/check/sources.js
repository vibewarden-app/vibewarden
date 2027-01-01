// Da dove arrivano i file: cartella, file trascinati, ZIP o un repository pubblico di GitHub. Tutto gira nel worker del browser.
import { LIMITS } from '../../../src/core/limits.ts';
import { SKIP_DIRS } from '../../../src/core/skip-dirs.ts';

/** Errori da mostrare alla persona: il testo lo sceglie la pagina, dal codice. */
export class SourceError extends Error {
  constructor(code, detail = '') {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

const LOCKFILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|uv\.lock|poetry\.lock|Pipfile\.lock|requirements[\w.-]*\.txt|package\.json)$/i;
/** Di questi conta solo il nome: aprirli non serve. */
const BINARY = /\.(?:png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|psd|mp[34]|m4[av]|mov|webm|ogg|wav|flac|woff2?|ttf|otf|eot|pdf|zip|gz|tgz|br|7z|rar|exe|dll|so|dylib|wasm|sqlite3?|db|bin|docx?|xlsx?|pptx?|jar|class|pyc|lockb|glb|gltf|fbx|riv|parquet)$/i;
const MAX_TOTAL = 400 * 1024 * 1024;

const skipped = (path) => path.split('/').slice(0, -1).some((s) => SKIP_DIRS.has(s));
const wanted = (path, size) => !BINARY.test(path) && size <= (LOCKFILE.test(path) ? LIMITS.maxLockfileBytes : LIMITS.maxFileBytes);

/** Aggiunge un file se serve; oltre i limiti si tiene solo il nome, come fa lo scanner. */
async function add(out, path, size, read) {
  if (out.files.size >= LIMITS.maxFiles) return false;
  let data = null;
  if (wanted(path, size) && out.bytes + size <= MAX_TOTAL) {
    try {
      data = await read();
      out.bytes += data.length;
    } catch (err) {
      if (err instanceof SourceError) throw err;
    }
  }
  out.files.set(path, { size, data });
  return true;
}

async function pool(items, size, work) {
  let next = 0;
  const run = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
}

/** Una cartella aperta con showDirectoryPicker, oppure trascinata: si rilegge da sola a ogni controllo. */
export async function fromHandle(handle, progress) {
  const out = { name: handle.name, files: new Map(), bytes: 0, tracked: null };
  const found = [];
  let index = null;
  const walk = async (dir, prefix, depth) => {
    for await (const [name, entry] of dir.entries()) {
      if (found.length >= LIMITS.maxFiles) return;
      if (entry.kind === 'file') found.push([prefix + name, entry]);
      else if (name === '.git' && !prefix) index = entry;
      else if (!SKIP_DIRS.has(name) && depth < LIMITS.maxDepth) await walk(entry, `${prefix}${name}/`, depth + 1);
    }
  };
  try {
    await walk(handle, '', 0);
  } catch (err) {
    throw new SourceError(err?.name === 'NotAllowedError' ? 'permission' : 'folder');
  }
  let done = 0;
  await pool(found, 24, async ([path, entry]) => {
    try {
      const file = await entry.getFile();
      await add(out, path, file.size, async () => new Uint8Array(await file.arrayBuffer()));
    } catch {
      // file cancellato o bloccato da un altro programma nel frattempo
    }
    if (++done % 50 === 0) progress(done, found.length);
  });
  if (index) {
    try {
      const file = await (await index.getFileHandle('index')).getFile();
      out.tracked = parseGitIndex(new Uint8Array(await file.arrayBuffer()));
    } catch {
      out.tracked = new Set();
    }
  }
  return out;
}

/** File scelti con <input webkitdirectory> o trascinati dove showDirectoryPicker non c'è (Firefox, Safari). */
export async function fromFiles(name, list, progress) {
  const out = { name, files: new Map(), bytes: 0, tracked: null };
  const index = list.find((f) => f.path === '.git/index');
  const hasGit = list.some((f) => f.path.startsWith('.git/'));
  const kept = list.filter((f) => !skipped(f.path));
  let done = 0;
  await pool(kept, 24, async ({ path, file }) => {
    await add(out, path, file.size, async () => new Uint8Array(await file.arrayBuffer()));
    if (++done % 50 === 0) progress(done, kept.length);
  });
  if (index) out.tracked = parseGitIndex(new Uint8Array(await index.file.arrayBuffer()));
  else if (hasGit) out.tracked = new Set();
  return out;
}

/** L'indice di git (versioni 2 e 3): dice quali file sono nel repository. null se il formato non si conosce. */
export function parseGitIndex(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || view.getUint32(0) !== 0x44495243) return null;
  const version = view.getUint32(4);
  if (version !== 2 && version !== 3) return null;
  const count = view.getUint32(8);
  const out = new Set();
  const text = new TextDecoder();
  let at = 12;
  for (let i = 0; i < count && at + 62 < bytes.length; i++) {
    const start = at;
    const flags = view.getUint16(at + 60);
    at += 62 + (version === 3 && flags & 0x4000 ? 2 : 0);
    const end = bytes.indexOf(0, at);
    if (end === -1) break;
    out.add(text.decode(bytes.subarray(at, end)));
    at = start + Math.ceil((end - start + 1) / 8) * 8;
  }
  return out;
}

/** Un archivio ZIP: quello di GitHub ("Download ZIP"), di Lovable, Bolt o fatto a mano. */
export async function fromZip(file, progress) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end === -1) throw new SourceError('zip');
  const total = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (total === 0xffff || at === 0xffffffff) throw new SourceError('zip-big');
  // GitHub scrive nel commento dello ZIP il numero del commit: lì dentro c'è solo ciò che è nel repository.
  const comment = new TextDecoder().decode(bytes.subarray(end + 22, end + 22 + view.getUint16(end + 20, true)));
  const entries = [];
  const text = new TextDecoder();
  for (let i = 0; i < total && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; i++) {
    const nameLength = view.getUint16(at + 28, true);
    const path = text.decode(bytes.subarray(at + 46, at + 46 + nameLength)).replace(/\\/g, '/');
    entries.push({
      path,
      encrypted: (view.getUint16(at + 8, true) & 1) === 1,
      method: view.getUint16(at + 10, true),
      packed: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      link: ((view.getUint32(at + 38, true) >>> 28) & 0xf) === 0xa,
      offset: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  const list = entries.filter((e) => !e.path.endsWith('/') && !e.link && !e.path.startsWith('/') && !e.path.split('/').includes('..') && !e.path.startsWith('__MACOSX/'));
  if (list.length && list.every((e) => e.encrypted)) throw new SourceError('zip-password');
  const top = list[0]?.path.split('/')[0];
  const strip = top && list.every((e) => e.path.startsWith(`${top}/`)) ? top.length + 1 : 0;
  const out = { name: strip ? top : file.name.replace(/\.zip$/i, ''), files: new Map(), bytes: 0, tracked: null };
  const kept = list.map((e) => ({ ...e, path: e.path.slice(strip) })).filter((e) => !skipped(e.path));
  let done = 0;
  await pool(kept, 8, async (e) => {
    await add(out, e.path, e.size, async () => {
      const from = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
      const packed = bytes.subarray(from, from + e.packed);
      if (e.method === 0) return packed.slice();
      if (e.method !== 8 || e.encrypted) throw new Error('formato');
      return inflate(packed, e.size);
    });
    if (++done % 50 === 0) progress(done, kept.length);
  });
  const fromGit = list.find((e) => e.path.slice(strip) === '.git/index');
  if (/^[0-9a-f]{40}$/.test(comment)) out.tracked = new Set(out.files.keys());
  else if (fromGit) {
    const from = fromGit.offset + 30 + view.getUint16(fromGit.offset + 26, true) + view.getUint16(fromGit.offset + 28, true);
    const packed = bytes.subarray(from, from + fromGit.packed);
    out.tracked = parseGitIndex(fromGit.method === 0 ? packed.slice() : await inflate(packed, fromGit.size));
  }
  return out;
}

/** Si ferma se il contenuto supera la dimensione dichiarata: uno ZIP costruito male non deve riempire la memoria. */
async function inflate(packed, size) {
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const out = new Uint8Array(size);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > size) {
      await reader.cancel();
      throw new Error('dimensione');
    }
    out.set(value, at);
    at += value.length;
  }
  return at === size ? out : out.slice(0, at);
}

/** "owner/repo", "https://github.com/owner/repo/tree/branch", "git@github.com:owner/repo.git"; null se non è un repository. */
export function parseRepo(input) {
  const text = input.trim().replace(/^git@github\.com:/i, '').replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '');
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/tree\/([^?#]{1,200}?))?\/?(?:[?#].*)?$/.exec(text);
  return m && !/^\.+$/.test(m[2]) ? { owner: m[1], repo: m[2], ref: m[3] ?? 'HEAD' } : null;
}

const MAX_GITHUB_FILES = 3000;

/** Il browser chiede i file direttamente a GitHub: a VibeWarden non arriva nemmeno il nome del repository. */
export async function fromGitHub({ owner, repo, ref }, progress) {
  const api = async (path, accept) => {
    let res;
    try {
      res = await fetch(`https://api.github.com/repos/${owner}/${repo}/${path}`, { headers: { accept } });
    } catch {
      throw new SourceError('network');
    }
    if (res.status === 404 || res.status === 422) throw new SourceError('repo-not-found');
    if (res.status === 409) throw new SourceError('repo-empty');
    if (res.status === 403 || res.status === 429) throw new SourceError('repo-limit');
    if (!res.ok) throw new SourceError('network');
    return res;
  };
  const sha = (await (await api(`commits/${encodeURIComponent(ref)}`, 'application/vnd.github.sha')).text()).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new SourceError('repo-not-found');
  const tree = await (await api(`git/trees/${sha}?recursive=1`, 'application/vnd.github+json')).json();
  const blobs = tree.tree.filter((e) => e.type === 'blob' && e.mode !== '120000');
  const kept = blobs.filter((e) => !skipped(e.path));
  const out = { name: repo, files: new Map(), bytes: 0, tracked: new Set(blobs.map((e) => e.path)), partial: Boolean(tree.truncated) };
  // Nei repository enormi si leggono prima i file che contano di più.
  const toRead = kept.filter((e) => wanted(e.path, e.size ?? 0)).sort((a, b) => rank(a.path) - rank(b.path));
  const reading = new Set(toRead.slice(0, MAX_GITHUB_FILES).map((e) => e.path));
  if (toRead.length > reading.size) out.partial = true;
  let done = 0;
  let failed = 0;
  await pool(kept, 20, async (e) => {
    await add(out, e.path, e.size ?? 0, async () => {
      if (!reading.has(e.path)) throw new Error('limite');
      const url = `https://raw.githubusercontent.com/${owner}/${repo}/${sha}/${e.path.split('/').map(encodeURIComponent).join('/')}`;
      for (let attempt = 0; ; attempt++) {
        try {
          const res = await fetch(url);
          if (res.ok) return new Uint8Array(await res.arrayBuffer());
          if (attempt >= 2 || (res.status < 500 && res.status !== 429)) throw new Error(String(res.status));
        } catch (err) {
          if (attempt >= 2) {
            failed++;
            throw err;
          }
        }
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    });
    if (reading.has(e.path) && ++done % 10 === 0) progress(done, reading.size);
  });
  if (reading.size > 0 && failed === reading.size) throw new SourceError('network');
  if (failed > 0) out.partial = true;
  return out;
}

const rank = (p) =>
  /(?:^|\/)\.env|\.(?:sql|rules)$|(?:^|\/)(?:package\.json|config\.toml)$/.test(p) ? 0 : LOCKFILE.test(p) ? 1 : /(?:^|\/)(?:tests?|docs?|examples?|e2e|__tests__)\//.test(p) ? 4 : /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|ya?ml|json|toml|env)$/.test(p) ? 2 : 3;
