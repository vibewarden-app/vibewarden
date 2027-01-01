import type { ScanFile } from './types.ts';

interface Rule {
  regex: RegExp;
  negated: boolean;
  dirOnly: boolean;
}

const MAX_PATTERN = 300;

/**
 * Lettura di .gitignore senza git: per le cartelle scaricate (ZIP, browser), dove git non c'è.
 * Con git si usa sempre `git check-ignore`, che è esatto.
 */
export function gitignoreMatcher(files: Array<Pick<ScanFile, 'path'>>, read: (path: string) => string | null): (path: string) => boolean {
  const byDir = new Map<string, Rule[]>();
  for (const f of files) {
    if (f.path !== '.gitignore' && !f.path.endsWith('/.gitignore')) continue;
    const rules = (read(f.path) ?? '').split(/\r?\n/).flatMap((l) => parseRule(l) ?? []);
    if (rules.length > 0) byDir.set(f.path.slice(0, -'.gitignore'.length), rules);
  }
  if (byDir.size === 0) return () => false;
  const cache = new Map<string, boolean>();

  const decide = (path: string, isDir: boolean): boolean => {
    let ignored = false;
    // Dal .gitignore più in alto al più vicino: vince l'ultima regola che corrisponde.
    for (let at = 0; at !== -1; at = nextSlash(path, at)) {
      const dir = path.slice(0, at);
      for (const r of byDir.get(dir) ?? []) {
        if ((!r.dirOnly || isDir) && r.regex.test(path.slice(at))) ignored = !r.negated;
      }
    }
    return ignored;
  };
  const dirIgnored = (dir: string): boolean => {
    const known = cache.get(dir);
    if (known !== undefined) return known;
    const parent = dir.lastIndexOf('/');
    const value = (parent !== -1 && dirIgnored(dir.slice(0, parent))) || decide(dir, true);
    cache.set(dir, value);
    return value;
  };
  return (path) => {
    const slash = path.lastIndexOf('/');
    // Un file dentro una cartella esclusa resta escluso anche se una regola "!" lo nomina: è così anche in git.
    return (slash !== -1 && dirIgnored(path.slice(0, slash))) || decide(path, false);
  };
}

function nextSlash(path: string, from: number): number {
  const i = path.indexOf('/', from);
  return i === -1 ? -1 : i + 1;
}

function parseRule(raw: string): Rule | null {
  let p = raw.replace(/(?<!\\)\s+$/, '');
  if (!p || p.startsWith('#') || p.length > MAX_PATTERN) return null;
  const negated = p.startsWith('!');
  if (negated) p = p.slice(1);
  p = p.replace(/^\\(?=[#!])/, '');
  const dirOnly = p.endsWith('/');
  if (dirOnly) p = p.slice(0, -1);
  // Una barra all'inizio o in mezzo lega la regola alla cartella del .gitignore.
  const anchored = p.includes('/');
  p = p.replace(/^\//, '').replace(/\*{3,}/g, '**');
  if (!p) return null;
  let source = '';
  let stars = 0;
  for (let i = 0; i < p.length; i++) {
    const ch = p[i] ?? '';
    if (p.startsWith('**/', i) && (i === 0 || p[i - 1] === '/')) {
      source += '(?:[^/]+/)*';
      i += 2;
      stars++;
    } else if (ch === '*') {
      if (p[i + 1] === '*') {
        source += '.*';
        i++;
      } else source += '[^/]*';
      stars++;
    } else if (ch === '?') source += '[^/]';
    else if (ch === '[') {
      const end = p.indexOf(']', i + 2);
      if (end === -1) source += '\\[';
      else {
        source += `[${p.slice(i + 1, end).replace(/^!/, '^').replace(/[\\[]/g, '\\$&')}]`;
        i = end;
      }
    } else if (ch === '\\' && i + 1 < p.length) source += escape(p[++i] ?? '');
    else source += escape(ch);
  }
  // Molti asterischi in una sola regola renderebbero lento il confronto: nei progetti veri non succede.
  if (stars > 6) return null;
  try {
    return { regex: new RegExp(`^${anchored ? '' : '(?:.*/)?'}${source}$`), negated, dirOnly };
  } catch {
    return null;
  }
}

function escape(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}
