import { isObject } from '../../core/util.ts';

export type Ecosystem = 'npm' | 'PyPI';

export interface Dependency {
  name: string;
  version: string;
  ecosystem: Ecosystem;
  /** Solo dipendenza di sviluppo (non finisce in produzione). */
  dev: boolean;
  file: string;
  /** Solo da package.json: l'intervallo scritto (es. "^4.17.15") e la prima versione che non ammette più. */
  range?: { spec: string; below: string };
}

const SEMVER_START = /^\d+\.\d+/;

/** package-lock.json / npm-shrinkwrap.json, formati v1, v2 e v3. */
export function parsePackageLock(file: string, content: string): Dependency[] {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return [];
  }
  if (!isObject(data)) return [];
  const out: Dependency[] = [];

  if (isObject(data.packages)) {
    for (const [key, value] of Object.entries(data.packages)) {
      if (!isObject(value) || value.link === true || typeof value.version !== 'string') continue;
      const idx = key.lastIndexOf('node_modules/');
      if (idx === -1) continue;
      // Con gli alias npm la chiave è l'alias, il campo name è il pacchetto reale.
      const name = typeof value.name === 'string' ? value.name : key.slice(idx + 'node_modules/'.length);
      if (SEMVER_START.test(value.version)) {
        out.push({ name, version: value.version, ecosystem: 'npm', dev: value.dev === true, file });
      }
    }
    return out;
  }

  const visit = (deps: unknown): void => {
    if (!isObject(deps)) return;
    for (const [name, value] of Object.entries(deps)) {
      if (!isObject(value)) continue;
      if (typeof value.version === 'string' && SEMVER_START.test(value.version)) {
        out.push({ name, version: value.version, ecosystem: 'npm', dev: value.dev === true, file });
      }
      visit(value.dependencies);
    }
  };
  visit(data.dependencies);
  return out;
}

// `    "lodash": ["lodash@4.17.21", "", {}, "sha512-..."],` (bun.lock testuale; le dipendenze annidate hanno chiavi "a/b")
const BUN_PACKAGE = /^\s*"[^"]+":\s*\["((?:@[^/"]+\/)?[^@"]+)@(\d+\.\d+[^"]*)"/;

export function parseBunLock(file: string, content: string): Dependency[] {
  const out: Dependency[] = [];
  for (const line of content.split(/\r?\n/)) {
    const m = BUN_PACKAGE.exec(line);
    if (m?.[1] && m[2]) out.push({ name: m[1], version: m[2], ecosystem: 'npm', dev: false, file });
  }
  return out;
}

const NPM_VERSION = /^=?\s*v?(\d+)\.(\d+)\.(\d+)((?:-[\w.-]+)?(?:\+[\w.-]+)?)$/;
const NPM_RANGE = /^([\^~])\s*v?(\d+)\.(\d+)\.(\d+)((?:-[\w.-]+)?)$/;

/**
 * Le dipendenze dirette di package.json, usate quando non c'è un lockfile leggibile. Bastano le forme che npm scrive da
 * solo (1.2.3, ^1.2.3, ~1.2.3): di "latest", "*", ">=1" o di un indirizzo git non si può sapere la versione.
 */
export function parsePackageJson(file: string, content: string): Dependency[] {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return [];
  }
  if (!isObject(data)) return [];
  const out: Dependency[] = [];
  for (const [key, dev] of [['dependencies', false], ['optionalDependencies', false], ['devDependencies', true]] as const) {
    const group = data[key];
    if (!isObject(group)) continue;
    for (const [name, value] of Object.entries(group)) {
      if (typeof value !== 'string') continue;
      const spec = value.trim();
      const exact = NPM_VERSION.exec(spec);
      if (exact) {
        out.push({ name, version: `${exact[1]}.${exact[2]}.${exact[3]}${exact[4]}`, ecosystem: 'npm', dev, file });
        continue;
      }
      const m = NPM_RANGE.exec(spec);
      if (!m) continue;
      const [major, minor, patch] = [Number(m[2]), Number(m[3]), Number(m[4])];
      const below =
        m[1] === '~' ? `${major}.${minor + 1}.0`
        : major > 0 ? `${major + 1}.0.0`
        : minor > 0 ? `0.${minor + 1}.0`
        : `0.0.${patch + 1}`;
      out.push({ name, version: `${major}.${minor}.${patch}${m[5]}`, ecosystem: 'npm', dev, file, range: { spec, below } });
    }
  }
  return out;
}

// "  /@babel/core@7.24.0:", "  lodash@4.17.21:", "  /lodash/4.17.21:" (formati pnpm v5-v9)
const PNPM_PACKAGE = /^ {2}['"]?\/?((?:@[^/\s'"]+\/)?[^@/\s'"(]+)[@/](\d[^\s:'"(_]*)/;
const TOP_LEVEL_KEY = /^([A-Za-z][\w-]*):/;

export function parsePnpmLock(file: string, content: string): Dependency[] {
  const out: Dependency[] = [];
  let section = '';
  for (const line of content.split(/\r?\n/)) {
    const top = TOP_LEVEL_KEY.exec(line);
    if (top) {
      section = top[1] ?? '';
      continue;
    }
    if (section !== 'packages') continue;
    const m = PNPM_PACKAGE.exec(line);
    if (m?.[1] && m[2]) out.push({ name: m[1], version: m[2], ecosystem: 'npm', dev: false, file });
  }
  return out;
}

/** yarn.lock v1 ("version \"1.2.3\"") e berry ("version: 1.2.3"). */
export function parseYarnLock(file: string, content: string): Dependency[] {
  const out: Dependency[] = [];
  let current: string | null = null;
  for (const line of content.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    if (!line.startsWith(' ') && line.endsWith(':')) {
      current = yarnPackageName(line.slice(0, -1));
      continue;
    }
    if (!current) continue;
    const m = /^ {2}version:?\s+"?([^"\s]+)"?/.exec(line);
    if (m?.[1]) {
      if (SEMVER_START.test(m[1])) out.push({ name: current, version: m[1], ecosystem: 'npm', dev: false, file });
      current = null;
    }
  }
  return out;
}

function yarnPackageName(header: string): string | null {
  const first = (header.split(',')[0] ?? '').trim().replace(/^"|"$/g, '');
  const at = first.lastIndexOf('@');
  if (at <= 0) return null;
  const name = first.slice(0, at).replace(/@npm$/, '');
  return name.includes(':') ? null : name;
}

/** uv.lock e poetry.lock: blocchi [[package]] con name e version. Il pacchetto del progetto stesso (source virtual/editable) non conta. */
export function parsePythonLock(file: string, content: string): Dependency[] {
  return content
    .split(/^\[\[package\]\]\s*$/m)
    .slice(1)
    .flatMap((block) => {
      const head = block.split(/^\[/m)[0] ?? '';
      const name = /^name\s*=\s*"([^"]{1,100})"/m.exec(head)?.[1];
      const version = /^version\s*=\s*"([^"]{1,60})"/m.exec(head)?.[1];
      if (!name || !version || /^source\s*=\s*\{\s*(?:virtual|editable|directory|path)\b/m.test(head)) return [];
      return [{ name: normalizePythonName(name), version, ecosystem: 'PyPI' as const, dev: false, file }];
    });
}

/** Pipfile.lock (pipenv): JSON con "default" e "develop". */
export function parsePipfileLock(file: string, content: string): Dependency[] {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return [];
  }
  if (!isObject(data)) return [];
  const out: Dependency[] = [];
  for (const [key, dev] of [['default', false], ['develop', true]] as const) {
    const group = data[key];
    if (!isObject(group)) continue;
    for (const [name, value] of Object.entries(group)) {
      const version = isObject(value) && typeof value.version === 'string' ? value.version.replace(/^==/, '') : '';
      if (/^\d/.test(version)) out.push({ name: normalizePythonName(name), version, ecosystem: 'PyPI', dev, file });
    }
  }
  return out;
}

const REQUIREMENT = /^([A-Za-z0-9][A-Za-z0-9._-]{0,100})(?:\[[^\]]{0,100}\])?\s*(===|==|~=|>=|<=|!=|>|<)?\s*([^\s;,#]{0,60})/;

export interface RequirementsResult {
  deps: Dependency[];
  /** Pacchetti senza versione esatta (==). */
  unpinned: string[];
}

export function parseRequirements(file: string, content: string): RequirementsResult {
  const deps: Dependency[] = [];
  const unpinned: string[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#') || line.startsWith('-') || line.includes('://')) continue;
    const m = REQUIREMENT.exec(line);
    if (!m?.[1]) continue;
    const name = normalizePythonName(m[1]);
    const op = m[2];
    const version = m[3] ?? '';
    if ((op === '==' || op === '===') && version && !version.includes('*')) {
      deps.push({ name, version, ecosystem: 'PyPI', dev: false, file });
    } else {
      unpinned.push(name);
    }
  }
  return { deps, unpinned };
}

export function normalizePythonName(name: string): string {
  return name.toLowerCase().replace(/[._-]+/g, '-');
}
