import { tr } from '../core/i18n.ts';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { makeFinding } from '../core/finding.ts';
import type { Finding, ScanFile } from '../core/types.ts';
import { readText } from '../core/walker.ts';
import { looksLikePlaceholder } from './secrets/patterns.ts';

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
    const content = envContent(file);
    if (content === 'encrypted') continue;
    // Lovable e altri salvano apposta un .env con i soli valori pubblici: non è una fuga di segreti, ma lo diventa alla prima chiave vera.
    const softer = content === 'public' ? publicOnly() : {};
    if (hasGit) {
      if (file.tracked) {
        findings.push(makeFinding('ENV001', { file: file.path, evidence: tr('The file is committed to the git repository.', 'Il file è salvato nel repository git.'), ...softer }));
      } else if (file.exposed) {
        findings.push(makeFinding('ENV002', { file: file.path, evidence: tr('The file is not excluded by .gitignore.', 'Il file non è escluso da .gitignore.'), ...softer }));
      }
    } else if (file.exposed && !protectedByGitignore(path.posix.basename(file.path), ignoreRules)) {
      findings.push(
        makeFinding('ENV002', { file: file.path, evidence: tr('No rule in .gitignore excludes this file.', 'Nessuna regola in .gitignore esclude questo file.'), ...softer }),
      );
    }
  }
  return findings;
}

const PUBLIC_VARIABLE =
  /^(?:(?:NEXT_PUBLIC|NUXT_PUBLIC|EXPO_PUBLIC|VITE|REACT_APP|PUBLIC)_\w+|SUPABASE_(?:URL|ANON_KEY|PUBLISHABLE_KEY|PROJECT_ID)|NODE_ENV|PORT|HOST|TZ|LOG_LEVEL)$/;
const SENSITIVE = /SECRET|SERVICE_ROLE|PRIVATE|PASSW|TOKEN|OPENAI|ANTHROPIC|DATABASE_URL/;

/** 'public' se ci sono solo variabili destinate al browser, 'encrypted' se è cifrato con dotenvx, altrimenti null. */
function envContent(file: ScanFile): 'public' | 'encrypted' | null {
  const text = readText(file.absPath, file.size);
  if (!text) return null;
  const pairs = text.split(/\r?\n/).flatMap((l) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/.exec(l);
    return m?.[1] && m[2]?.replace(/^(['"])(.*)\1$/, '$2') ? [{ name: m[1], value: m[2].replace(/^(['"])(.*)\1$/, '$2') }] : [];
  });
  if (pairs.length === 0) return null;
  const secret = pairs.filter((p) => !p.name.startsWith('DOTENV_PUBLIC_KEY'));
  if (secret.length < pairs.length && secret.every((p) => p.value.startsWith('encrypted:'))) return 'encrypted';
  return pairs.every((p) => (PUBLIC_VARIABLE.test(p.name) && !SENSITIVE.test(p.name)) || looksLikePlaceholder(p.value)) ? 'public' : null;
}

function publicOnly() {
  return {
    severity: 'low' as const,
    risk: tr(
      'Today this .env only holds values meant for the browser, such as the address and the public key of your project: nobody can do harm with those alone. But the day someone adds a real key here, it ends up in the repository. Better to keep .env out of git now.',
      'Oggi questo .env contiene solo valori destinati al browser, come l\'indirizzo e la chiave pubblica del progetto: da soli non fanno danni. Ma il giorno in cui qualcuno ci aggiunge una chiave vera, finisce nel repository. Meglio tenere .env fuori da git già adesso.',
    ),
  };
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
