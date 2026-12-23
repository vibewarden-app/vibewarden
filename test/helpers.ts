import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ScanFile } from '../src/core/types.ts';
import { isEnvFileName } from '../src/rules/env.ts';

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const UPPER_DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function rand(n: number, alphabet = ALNUM): string {
  const draw = () => [...randomBytes(n)].map((b) => alphabet[b % alphabet.length]).join('');
  if (n < 12) return draw();
  // Un valore "casuale" nei test deve contenere ogni tipo di carattere che il suo alfabeto offre (cifre,
  // minuscole, maiuscole): senza, i rilevatori lo scartano (giustamente) e il test fallirebbe a caso
  // circa una volta su qualche centinaio.
  const classes = [/\d/, /[a-z]/, /[A-Z]/].filter((re) => re.test(alphabet));
  // Soglia di entropia solo dove è raggiungibile (alfabeti di almeno 16 simboli); al massimo 1.000 tentativi.
  const wantsEntropy = n >= 16 && new Set(alphabet).size >= 16;
  let value = draw();
  for (let i = 0; i < 1000; i++, value = draw()) {
    if (classes.every((re) => re.test(value)) && (!wantsEntropy || entropy(value) >= 3.6)) return value;
  }
  return value;
}

function b64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function jwt(role: string): string {
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ iss: 'supabase', role })}.${rand(43)}`;
}

/** Intestazione PEM composta a pezzi, così nessun file del repository sembra una chiave privata. */
export const PEM_HEADER = ['-----BEGIN', 'RSA', 'PRIVATE', 'KEY-----'].join(' ');

/**
 * Segreti FINTI generati a ogni esecuzione. Nel repository non c'è nessuna stringa che li riproduca:
 * GitHub push protection e gli scanner dei provider non li vedono.
 */
export const fake = {
  anthropic: () => ['sk', 'ant', 'api03', rand(93)].join('-'),
  openai: () => ['sk', 'proj', rand(60)].join('-'),
  openaiLegacy: () => `sk-${rand(20)}${'T3Blbk' + 'FJ'}${rand(20)}`,
  stripeLive: () => ['sk', 'live', rand(24)].join('_'),
  stripeTest: () => ['sk', 'test', rand(24)].join('_'),
  supabaseSecret: () => ['sb', 'secret', rand(32)].join('_'),
  serviceRole: () => jwt('service_role'),
  anon: () => jwt('anon'),
  awsId: () => `${'AK'}${'IA'}${rand(16, UPPER_DIGITS)}`,
  awsSecret: () => rand(40, `${ALNUM}/+`),
  github: () => [`gh${'p'}`, rand(36)].join('_'),
  githubPat: () => ['github', 'pat', rand(82, `${ALNUM}_`)].join('_'),
  pemBody: () => Array.from({ length: 3 }, () => rand(64, `${ALNUM}+/`)).join('\n'),
  // Dalla 0.2.0: altri servizi molto usati nelle app fatte con l'AI. Prefissi spezzati, valori casuali.
  gemini: () => `${'AI'}${'za'}${rand(35, `${ALNUM}_-`).replace(/[-_]$/, 'x')}`,
  groq: () => ['g' + 'sk', rand(52)].join('_'),
  openrouter: () => ['sk', 'or', 'v1', rand(64, HEX)].join('-'),
  xai: () => ['x' + 'ai', rand(80)].join('-'),
  huggingface: () => ['h' + 'f', rand(34, LETTERS)].join('_'),
  replicate: () => ['r' + '8', rand(37)].join('_'),
  slackBot: () => ['xo' + 'xb', rand(12, DIGITS), rand(13, DIGITS), rand(24)].join('-'),
  slackWebhook: () => `https://hooks.${'sla' + 'ck'}.com/services/T${rand(10, UPPER_DIGITS)}/B${rand(10, UPPER_DIGITS)}/${rand(24)}`,
  discordBot: () => `${'M'}${rand(25)}.${rand(6)}.${rand(38)}`,
  discordWebhook: () => `https://${'disc' + 'ord'}.com/api/webhooks/${rand(18, DIGITS)}/${rand(68, `${ALNUM}_-`).replace(/[-_]$/, 'x')}`,
  telegram: () => `${rand(10, DIGITS)}:${'A' + 'A'}${rand(33)}`,
  sendgrid: () => ['S' + 'G', rand(22), rand(43)].join('.'),
  resend: () => ['r' + 'e', rand(8), rand(24)].join('_'),
  mailgun: () => ['k' + 'ey', rand(32, HEX)].join('-'),
  twilioKey: () => `${'S' + 'K'}${rand(32, HEX)}`,
  stripeWebhook: () => ['wh' + 'sec', rand(32)].join('_'),
  clerkSecret: () => ['sk', 'live', rand(40)].join('_'),
  supabaseAccess: () => ['s' + 'bp', rand(40, HEX)].join('_'),
  npm: () => ['n' + 'pm', rand(36)].join('_'),
  shopify: () => ['shp' + 'at', rand(32, HEX)].join('_'),
  mapboxSecret: () => `${'s' + 'k'}.${'ey' + 'J'}${rand(60)}.${rand(22)}`,
  digitalocean: () => ['d' + 'op', 'v1', rand(64, HEX)].join('_'),
  linear: () => ['l' + 'in', 'api', rand(40)].join('_'),
  notion: () => ['n' + 'tn', rand(46)].join('_'),
  dbPassword: () => rand(24),
};

const HEX = '0123456789abcdef';
const DIGITS = '0123456789';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export function scanFile(p: string, extra: Partial<ScanFile> = {}): ScanFile {
  return {
    path: p,
    absPath: p,
    size: 0,
    isEnvFile: isEnvFileName(path.posix.basename(p)),
    tracked: true,
    exposed: true,
    ...extra,
  };
}

export function lines(text: string): string[] {
  return text.split(/\r?\n/);
}

export interface TempProject {
  dir: string;
  write: (rel: string, content: string) => void;
  git: (...args: string[]) => string;
  cleanup: () => void;
}

export function tempProject(files: Record<string, string> = {}, options: { git?: boolean } = {}): TempProject {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'vibewarden-test-'));
  const write = (rel: string, content: string) => {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  };
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=test', '-c', 'core.autocrlf=false', ...args], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  for (const [rel, content] of Object.entries(files)) write(rel, content);
  if (options.git) git('init', '-q', '-b', 'main');
  return { dir, write, git, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Entropia di Shannon in bit per carattere (stessa misura dei rilevatori). */
function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) {
    const p = c / value.length;
    h -= p * Math.log2(p);
  }
  return h;
}
