import { tr } from '../../core/i18n.ts';
import path from 'node:path';
import { makeFinding } from '../../core/finding.ts';
import { LIMITS } from '../../core/limits.ts';
import { escapeRegExp, makeLineLocator } from '../../core/text.ts';
import { lowerSeverity, maxSeverity, type Finding, type ScanFile, type ScanWarning } from '../../core/types.ts';
import { readText } from '../../core/walker.ts';
import { depKey, normalizeName, queryOsv, type Vulnerability } from './osv.ts';
import {
  parseBunLock,
  parsePackageJson,
  parsePackageLock,
  parsePipfileLock,
  parsePnpmLock,
  parsePythonLock,
  parseRequirements,
  parseYarnLock,
  type Dependency,
} from './parsers.ts';

const LOCKFILE_PARSERS = new Map<string, (file: string, content: string) => Dependency[]>([
  ['package-lock.json', parsePackageLock],
  ['npm-shrinkwrap.json', parsePackageLock],
  ['pnpm-lock.yaml', parsePnpmLock],
  ['yarn.lock', parseYarnLock],
  ['bun.lock', parseBunLock],
]);
const READABLE_LOCKFILES = [...LOCKFILE_PARSERS.keys()];
for (const name of ['uv.lock', 'poetry.lock']) LOCKFILE_PARSERS.set(name, parsePythonLock);
LOCKFILE_PARSERS.set('Pipfile.lock', parsePipfileLock);
const NODE_LOCKFILES = [...READABLE_LOCKFILES, 'bun.lockb'];
const REQUIREMENTS = /^requirements[\w.-]*\.txt$/i;
const MAX_IDS_SHOWN = 5;

export interface DepsOptions {
  offline: boolean;
  userAgent: string;
}

export async function checkDependencies(
  files: ScanFile[],
  options: DepsOptions,
  warnings: ScanWarning[],
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const paths = new Set(files.map((f) => f.path));
  const deps: Dependency[] = [];
  const contents = new Map<string, string>();

  for (const file of files) {
    if (!file.exposed) continue;
    const base = path.posix.basename(file.path);
    if (base === 'package.json') {
      if (!hasLockfile(file.path, paths, NODE_LOCKFILES)) {
        findings.push(
          makeFinding('DEP003', { file: file.path, evidence: tr('No lockfile in this folder or in the ones above it.', 'Nessun lockfile in questa cartella o in quelle superiori.') }),
        );
      }
      // Senza un lockfile leggibile (bun.lockb è binario) restano le versioni scritte in package.json.
      if (!hasLockfile(file.path, paths, READABLE_LOCKFILES)) {
        const content = readText(file.absPath, file.size, LIMITS.maxLockfileBytes);
        if (content !== null) {
          contents.set(file.path, content);
          deps.push(...parsePackageJson(file.path, content));
        }
      }
      continue;
    }
    const parser = LOCKFILE_PARSERS.get(base);
    const isRequirements = REQUIREMENTS.test(base);
    if (!parser && !isRequirements) continue;
    const content = readText(file.absPath, file.size, LIMITS.maxLockfileBytes);
    if (content === null) {
      warnings.push({ code: 'lockfile-unreadable', message: tr(`${file.path} was not read (too large or unreadable).`, `${file.path} non è stato letto (troppo grande o illeggibile).`) });
      continue;
    }
    contents.set(file.path, content);
    if (parser) {
      deps.push(...parser(file.path, content));
      continue;
    }
    const parsed = parseRequirements(file.path, content);
    deps.push(...parsed.deps);
    if (parsed.unpinned.length > 0) {
      const shown = parsed.unpinned.slice(0, 8).join(', ');
      const more = parsed.unpinned.length > 8 ? tr(` and ${parsed.unpinned.length - 8} more`, ` e altri ${parsed.unpinned.length - 8}`) : '';
      findings.push(
        makeFinding('DEP002', {
          file: file.path,
          evidence: tr(`${parsed.unpinned.length} packages without an exact version: ${shown}${more}.`, `${parsed.unpinned.length} pacchetti senza versione esatta: ${shown}${more}.`),
          details: { packages: `${shown}${more}` },
        }),
      );
    }
  }

  if (deps.length === 0) return findings;
  if (options.offline) {
    warnings.push({ code: 'offline', message: tr('Offline mode: dependency vulnerabilities not checked.', 'Modalità offline: vulnerabilità delle dipendenze non controllate.') });
    return findings;
  }

  let results: Map<string, Vulnerability[]>;
  try {
    results = await queryOsv(deps, options.userAgent);
  } catch (err) {
    const reason = err instanceof Error ? err.message : tr('unknown error', 'errore sconosciuto');
    warnings.push({
      code: 'osv-unavailable',
      message: tr(`Could not reach OSV.dev (${reason}): dependency vulnerabilities not checked.`, `Impossibile contattare OSV.dev (${reason}): vulnerabilità delle dipendenze non controllate.`),
    });
    return findings;
  }

  const seen = new Set<string>();
  for (const dep of deps) {
    const key = depKey(dep);
    const id = `${dep.file}|${key}|${dep.range?.spec ?? ''}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const vulns = (results.get(key) ?? []).filter((v) => v.malicious || !fixedInRange(dep, v));
    if (vulns.length === 0) continue;

    let severity = maxSeverity(vulns.map((v) => v.severity));
    // Un pacchetto malevolo agisce già durante l'installazione: fa gli stessi danni anche se serve solo allo sviluppo.
    const malicious = vulns.some((v) => v.malicious);
    if (dep.dev && !malicious) severity = lowerSeverity(severity);
    const ids = [...new Set(vulns.map((v) => v.aliases.find((a) => a.startsWith('CVE-')) ?? v.id))];
    const idsText =
      ids.slice(0, MAX_IDS_SHOWN).join(', ') + (ids.length > MAX_IDS_SHOWN ? tr(` and ${ids.length - MAX_IDS_SHOWN} more`, ` e altre ${ids.length - MAX_IDS_SHOWN}`) : '');
    const fixed = targetVersion(dep, vulns);
    const content = contents.get(dep.file) ?? '';

    const details: Record<string, string> = {
      package: dep.name,
      version: dep.range?.spec ?? dep.version,
      ecosystem: dep.ecosystem,
      ids: idsText,
    };
    if (fixed) details.fixed = fixed;
    findings.push(
      makeFinding('DEP001', {
        file: dep.file,
        line: findDependencyLine(content, dep),
        evidence:
          `${dep.name}@${dep.range?.spec ?? dep.version}: ` +
          (malicious ? tr('MALICIOUS PACKAGE, remove it now · ', 'PACCHETTO MALEVOLO, toglilo subito · ') : '') +
          idsText +
          (fixed ? tr(` · fixed in ${fixed}`, ` · corretta in ${fixed}`) : '') +
          (dep.dev ? tr(' · development only', ' · solo sviluppo') : ''),
        severity,
        details,
        ...(malicious
          ? {
              risk: tr(
                'This package was made, or taken over, to do harm: it can steal your passwords and keys as soon as it is installed. Remove it, then replace every key that was on a computer or server where it was installed.',
                'Questo pacchetto è stato creato, o preso in mano da qualcuno, per fare danni: può rubare password e chiavi già durante l\'installazione. Toglilo, poi sostituisci tutte le chiavi presenti sui computer e sui server dove è stato installato.',
              ),
            }
          : {}),
      }),
    );
  }
  return findings;
}

/**
 * Con un intervallo (^4.17.15) npm installa la versione più recente ammessa: la falla conta solo se la correzione sta
 * fuori dall'intervallo. Se OSV non indica una correzione successiva non si può dire, quindi non si segnala.
 */
function fixedInRange(dep: Dependency, vuln: Vulnerability): boolean {
  const range = dep.range;
  if (!range) return false;
  const later = (vuln.fixed.get(normalizeName(dep.name, dep.ecosystem)) ?? []).filter((f) => compareVersions(f, dep.version) > 0);
  return later.length === 0 || later.some((f) => compareVersions(f, range.below) < 0);
}

/** Un package.json è coperto se c'è un lockfile nella sua cartella o in una superiore (monorepo). */
function hasLockfile(packageJsonPath: string, paths: Set<string>, names: string[]): boolean {
  let dir = path.posix.dirname(packageJsonPath);
  for (;;) {
    if (names.some((lock) => paths.has(dir === '.' ? lock : `${dir}/${lock}`))) return true;
    if (dir === '.') return false;
    dir = path.posix.dirname(dir);
  }
}

/** La versione minima che corregge TUTTE le vulnerabilità note, se OSV la indica. */
function targetVersion(dep: Dependency, vulns: Vulnerability[]): string | null {
  const name = normalizeName(dep.name, dep.ecosystem);
  let target: string | null = null;
  for (const v of vulns) {
    const candidates = (v.fixed.get(name) ?? []).filter((f) => compareVersions(f, dep.version) > 0);
    const lowest = candidates.sort(compareVersions)[0];
    if (!lowest) return null; // almeno una vulnerabilità senza correzione nota
    if (!target || compareVersions(lowest, target) > 0) target = lowest;
  }
  return target;
}

/** Confronto numerico semplice (1.10.0 > 1.9.3); i suffissi pre-release vengono ignorati. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number);
  const pb = b.split(/[^0-9]+/).filter(Boolean).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function findDependencyLine(content: string, dep: Dependency): number | undefined {
  if (!content) return undefined;
  const name = escapeRegExp(dep.name);
  if (path.posix.basename(dep.file) === 'package.json') {
    const direct = new RegExp(`"${name}"\\s*:\\s*"${escapeRegExp(dep.range?.spec ?? '')}`).exec(content);
    return direct ? makeLineLocator(content)(direct.index) : undefined;
  }
  const pattern =
    dep.ecosystem === 'PyPI'
      ? new RegExp(`^\\s*(?:name\\s*=\\s*"|")?${dep.name.split('-').map(escapeRegExp).join('[-_.]')}\\b`, 'im')
      : new RegExp(`node_modules/${name}"|["/\\s]${name}[@/]${escapeRegExp(dep.version)}|^"?${name}@`, 'm');
  const match = pattern.exec(content);
  return match ? makeLineLocator(content)(match.index) : undefined;
}
