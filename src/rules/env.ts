import { tr } from '../core/i18n.ts';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { makeFinding } from '../core/finding.ts';
import type { Finding, ScanFile } from '../core/types.ts';

const ENV_NAME = /^(?:\.env(?:\.[\w.-]+)?|[\w.-]+\.env)$/;
const ENV_TEMPLATE = /\.(?:example|sample|template|dist|defaults?|emulator)$/i;

/** .env, .env.local, production.env… ma non .env.example e simili (modelli da committare) né .env.emulator (valori finti per l'emulatore Firebase). */
export function isEnvFileName(basename: string): boolean {
  return ENV_NAME.test(basename) && !ENV_TEMPLATE.test(basename);
}

export function checkEnvFiles(root: string, files: ScanFile[], hasGit: boolean): Finding[] {
  const findings: Finding[] = [];
  const ignoreRules = hasGit ? [] : readRootGitignore(root);
  for (const file of files) {
    if (!file.isEnvFile) continue;
    if (hasGit) {
      if (file.tracked) {
        findings.push(makeFinding('ENV001', { file: file.path, evidence: tr('The file is committed to the git repository.', 'Il file è salvato nel repository git.') }));
      } else if (file.exposed) {
        findings.push(makeFinding('ENV002', { file: file.path, evidence: tr('The file is not excluded by .gitignore.', 'Il file non è escluso da .gitignore.') }));
      }
    } else if (!protectedByGitignore(path.posix.basename(file.path), ignoreRules)) {
      findings.push(
        makeFinding('ENV002', { file: file.path, evidence: tr('No rule in .gitignore excludes this file.', 'Nessuna regola in .gitignore esclude questo file.') }),
      );
    }
  }
  return findings;
}

function readRootGitignore(root: string): string[] {
  const file = path.join(root, '.gitignore');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
}

/** Approssimazione volutamente semplice, usata solo quando git non è disponibile. */
function protectedByGitignore(basename: string, rules: string[]): boolean {
  let isProtected = false;
  for (const rule of rules) {
    const negated = rule.startsWith('!');
    const pattern = (negated ? rule.slice(1) : rule).replace(/^\//, '').replace(/^\*\*\//, '');
    if (!pattern.includes('/') && matchesGlob(basename, pattern)) isProtected = !negated;
  }
  return isProtected;
}

function matchesGlob(name: string, pattern: string): boolean {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${source}$`).test(name);
}
