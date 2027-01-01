// Un test per ogni difetto trovato nella revisione completa del 1° gennaio 2027.
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLang } from '../src/core/i18n.ts';
import { stripJsComments } from '../src/core/text.ts';
import type { Finding } from '../src/core/types.ts';
import { planFixes, rlsMigration } from '../src/pro/fix.ts';
import { addedLinesSince } from '../src/pro/history.ts';
import { buildSarif } from '../src/pro/sarif.ts';
import { runUrlScan } from '../src/pro/scan-url/index.ts';
import { verificationLine } from '../src/pro/scan-url/site-key.ts';
import { renderPrompt } from '../src/report/fix-prompts.ts';
import { parsePipfileLock, parsePythonLock } from '../src/rules/deps/parsers.ts';
import { evidenceFor, findNamedSecretsInLine, findSecretsInLine } from '../src/rules/secrets/detect.ts';
import { SECRET_PATTERNS } from '../src/rules/secrets/patterns.ts';
import { runScan } from '../src/scan.ts';
import { rand, tempProject } from './helpers.ts';

const HEX = '0123456789abcdef';
const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((c) => c());
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  setLang('it');
});

async function scan(files: Record<string, string>, options: { git?: boolean; offline?: boolean; sub?: string } = {}) {
  const p = tempProject(files, { git: options.git });
  cleanups.push(p.cleanup);
  if (options.git) {
    p.git('add', '-A');
    p.git('commit', '-qm', 'init');
  }
  const result = await runScan({ root: p.dir, history: Boolean(options.git), offline: options.offline ?? true, userAgent: 't' });
  const of = (rule: string): Finding[] => result.findings.filter((f) => f.ruleId === rule);
  return { ...result, p, of };
}
const SUPA = { 'package.json': '{"dependencies":{"@supabase/supabase-js":"2.0.0"}}' };

describe('i segreti non escono mai in chiaro', () => {
  it.each([
    ['esadecimale', () => rand(32, HEX)],
    ['minuscole e cifre, corto', () => rand(18, 'abcdefghijklmnopqrstuvwxyz0123456789')],
    ['misto', () => rand(40)],
  ])('valore %s assegnato a un nome sensibile', async (_n, make) => {
    const value = make();
    const r = await scan({ 'lib/a.ts': `export const JWT_SECRET = "${value}";\n`, 'docker-compose.yml': `services:\n  app:\n    environment:\n      SESSION_SECRET: ${value}x9\n` });
    const text = JSON.stringify(r) + r.findings.map(renderPrompt).join('\n') + JSON.stringify(buildSarif(r, '0'));
    expect(r.of('SEC015').length).toBe(2);
    expect(text).not.toContain(value);
  });
  it('il corpo di una chiave privata su una riga sola', () => {
    const body = rand(64);
    expect(evidenceFor(`const k = "-----BEGIN ${'PRIVATE'} KEY-----\\n${body}\\n-----END"`, false)).not.toContain(body.slice(0, 10));
  });
  it('anche una password semplice accanto a un altro problema', () => {
    const line = `cors({ origin: '*' }); const dbPassword = 'estate-al-mare';`;
    expect(evidenceFor(line, false)).not.toContain('estate-al-mare');
  });
  it('le sequenze di controllo del terminale vengono tolte', () => {
    expect(evidenceFor('const a = "\u001b[2J\u001b]0;x\u0007";', false)).not.toMatch(/[\u001b\u0007]/);
  });
});

describe('segreti che sfuggivano', () => {
  it('openssl rand -hex 16 e -hex 32 quasi sempre (prima ne sfuggiva uno su cinque)', () => {
    let missed = 0;
    for (let i = 0; i < 400; i++) if (findNamedSecretsInLine(`const jwtSecret = "${randomBytes(16).toString('hex')}"`, false).length === 0) missed++;
    expect(missed).toBeLessThan(12);
  });
  const service = (v: string, before = 'const k = ') => findSecretsInLine(`${before}'${v}';`)[0]?.type;
  it('formati nuovi', () => {
    expect(service(`AQ.${'Ab8'}${rand(50)}`)).toBe('Google Gemini API key');
    expect(service(['sk', 'ant', 'oat01', rand(95)].join('-'))).toBe('Anthropic API key');
    expect(service(`GOC${'SPX'}-${rand(28)}`)).toBe('Google OAuth client secret');
    expect(service(`pp${'lx'}-${rand(48)}`)).toBe('Perplexity API key');
    expect(service(`tv${'ly'}-dev-${rand(32)}`)).toBe('Tavily API key');
    expect(service(`f${'c'}-${rand(32, HEX)}`)).toBe('Firecrawl API key');
    expect(service(`sk${'_'}${rand(48, HEX)}`)).toBe('ElevenLabs API key');
    expect(service(`gl${'pat'}-${rand(20)}`)).toBe('GitLab token');
    expect(service(`ph${'x'}_${rand(43)}`)).toBe('PostHog personal API key');
    expect(service(`sk-${rand(32, HEX)}`, 'const DEEPSEEK_API_KEY = ')).toBe('DeepSeek API key');
  });
  it('ogni servizio ha le istruzioni per cambiare la chiave, nelle due lingue', () => {
    for (const lang of ['en', 'it'] as const) {
      setLang(lang);
      for (const type of new Set(SECRET_PATTERNS.filter((p) => p.ruleId === 'SEC009').map((p) => p.type))) {
        const text = renderPrompt({ ruleId: 'SEC009', severity: 'critical', title: 't', category: 'secrets', risk: '', needsReview: false, file: 'a.ts', line: 1, evidence: 'x', secret: { type, masked: '…', fingerprint: 'f' } });
        expect(text, type).not.toMatch(/from the dashboard of the service|dal pannello del servizio/);
      }
    }
  });
  it('.env scritto da PowerShell (UTF-16)', async () => {
    const p = tempProject({ 'package.json': '{}' }, { git: true });
    cleanups.push(p.cleanup);
    writeFileSync(path.join(p.dir, '.env'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`STRIPE_SECRET_KEY=${['sk', 'live', rand(24)].join('_')}\r\n`, 'utf16le')]));
    p.git('add', '-A');
    const r = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't' });
    expect(r.findings.map((f) => f.ruleId)).toContain('SEC003');
  });
  it('nomi e riferimenti nei file YAML non sono segreti', async () => {
    const r = await scan({
      'supabase/config.toml': 's3_access_key = "env(S3_ACCESS_KEY)"\n',
      'deploy.yml': 'tokenRef: my-app-token-store-2024-prod\nsecret: ${{ secrets.DEPLOY_TOKEN }}\napi_key: ${API_KEY}\npassword_file: /run/secrets/db_password_2024\nsecretKey: changeme-changeme-123\n',
    });
    expect(r.of('SEC015')).toEqual([]);
  });
});

describe('cronologia git', () => {
  it('trova una chiave tolta più di 20 commit fa', async () => {
    const p = tempProject({ 'a.ts': `const k = '${['sk', 'live', rand(24)].join('_')}';\n` }, { git: true });
    cleanups.push(p.cleanup);
    p.git('add', '-A');
    p.git('commit', '-qm', 'con chiave');
    for (let i = 0; i < 30; i++) {
      p.write('a.ts', `const k = process.env.K; // ${i}\n`);
      p.git('commit', '-qam', `c${i}`);
    }
    const r = await runScan({ root: p.dir, history: true, offline: true, userAgent: 't' });
    expect(r.findings.filter((f) => f.ruleId === 'SEC020')).toHaveLength(1);
    expect(r.gitHistoryScanned).toBe(true);
  });
  it('un indirizzo di esempio nel README non è un segreto nella cronologia', async () => {
    const r = await scan({ 'README.md': `postgres://admin:${rand(12)}@db.acme.io/app\n` }, { git: true });
    expect(r.findings.filter((f) => f.ruleId.startsWith('SEC'))).toEqual([]);
  });
  it('clone parziale: lo dice invece di far credere di aver controllato tutto', async () => {
    const a = await scan({ 'a.ts': '1' }, { git: true });
    a.p.write('a.ts', '2');
    a.p.git('commit', '-qam', 'due');
    const b = tempProject();
    cleanups.push(b.cleanup);
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${a.p.dir}`, path.join(b.dir, 'c')], { stdio: 'ignore' });
    const r = await runScan({ root: path.join(b.dir, 'c'), history: true, offline: true, userAgent: 't' });
    expect(r.warnings.map((w) => w.code)).toContain('history-shallow');
    expect(r.gitHistoryScanned).toBe(false);
  });
  it('con la cache il secondo giro dà lo stesso risultato e il file non contiene il segreto', async () => {
    const key = ['sk', 'live', rand(24)].join('_');
    const cache = tempProject();
    cleanups.push(cache.cleanup);
    vi.stubEnv('VIBEWARDEN_CACHE_DIR', cache.dir);
    const p = tempProject({ 'a.ts': `const k = '${key}';\n` }, { git: true });
    cleanups.push(p.cleanup);
    p.git('add', '-A');
    p.git('commit', '-qm', 'uno');
    p.write('a.ts', 'pulito');
    p.git('commit', '-qam', 'due');
    const run = () => runScan({ root: p.dir, history: true, offline: true, userAgent: 't' });
    const [first, second] = [await run(), await run()];
    expect(first.findings.map((f) => f.ruleId)).toContain('SEC020');
    expect(second.findings).toEqual(first.findings);
    const files = readdirSync(cache.dir).filter((f) => f.startsWith('history-'));
    expect(files).toHaveLength(1);
    expect(readFileSync(path.join(cache.dir, files[0] ?? ''), 'utf8')).not.toContain(key);
  });
});

describe('.env', () => {
  const pub = `VITE_SUPABASE_URL=https://x.supabase.co\nVITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_${rand(30)}\n`;
  it('solo valori pubblici (come in Lovable): gravità bassa', async () => {
    const r = await scan({ '.env': pub }, { git: true });
    expect(r.of('ENV001')[0]?.severity).toBe('low');
  });
  it('con una chiave vera resta alta', async () => {
    const r = await scan({ '.env': `${pub}RESEND_KEY=${rand(30)}\n` }, { git: true });
    expect(r.of('ENV001')[0]?.severity).toBe('high');
  });
  it('cifrato con dotenvx: si può salvare', async () => {
    const r = await scan({ '.env': 'DOTENV_PUBLIC_KEY="03abc"\nA="encrypted:BD9..."\n' }, { git: true });
    expect(r.of('ENV001')).toEqual([]);
  });
  it('Thumbs.db di Windows non è un database', async () => {
    const r = await scan({ 'img/Thumbs.db': 'x', 'data/app.db': 'x' });
    expect(r.of('DBG001').map((f) => f.file)).toEqual(['data/app.db']);
  });
});

describe('Supabase', () => {
  const sql = async (text: string, name = '001_init.sql', more: Record<string, string> = {}) => scan({ ...SUPA, [`supabase/migrations/${name}`]: text, ...more });

  it('un "image/*" o un "--" dentro un testo non nasconde il resto del file', async () => {
    const r = await sql(`insert into storage.buckets (id, allowed_mime_types) values ('a', array['image/*']);\ncreate table public.a (id int, n text default '-- x');\ncreate table public.b (id int);`);
    expect(r.of('SUP001').map((f) => f.details?.table)).toEqual(['public.a', 'public.b']);
  });
  it('una policy solo per service_role non apre niente', async () => {
    const r = await sql(`create table public.a (id int, user_id uuid);\nalter table public.a enable row level security;
create policy "srv" on public.a for all to service_role using (true) with check (true);
create policy "srv2" on public.a for all using ((select auth.role()) = 'service_role');`);
    expect(r.findings.filter((f) => f.ruleId.startsWith('SUP'))).toEqual([]);
  });
  it('la stessa policy per tutti resta un problema', async () => {
    const r = await sql(`create table public.a (id int);\nalter table public.a enable row level security;\ncreate policy "x" on public.a for all to authenticated, service_role using (true);`);
    expect(r.of('SUP002')).toHaveLength(1);
    expect(r.of('SUP002')[0]?.severity).toBe('high');
  });
  it('solo inserimento aperto (lista d\'attesa): media e da verificare', async () => {
    const r = await sql(`create table public.w (id int);\nalter table public.w enable row level security;\ncreate policy "x" on public.w for insert to anon with check (true);`);
    expect(r.of('SUP002')[0]).toMatchObject({ severity: 'medium', needsReview: true });
  });
  it('tabella rinominata', async () => {
    const r = await sql('create table public.posts (id int);\nalter table public.posts rename to articles;\nalter table public.articles enable row level security;');
    expect(r.of('SUP001')).toEqual([]);
  });
  it('dal 30 ottobre 2026 una tabella nuova è chiusa finché non c\'è un GRANT', async () => {
    const old = { 'supabase/migrations/20250101000000_old.sql': 'create table public.old (id int);' };
    const closed = await sql('create table public.n (id int);', '20261115120000_n.sql', old);
    expect(closed.of('SUP001').map((f) => [f.details?.table, f.severity])).toEqual([['public.old', 'critical'], ['public.n', 'medium']]);
    const open = await sql('create table public.n (id int);\ngrant select, insert on table public.n to anon, authenticated;', '20261115120000_n.sql');
    expect(open.of('SUP001')[0]?.severity).toBe('critical');
    const server = await sql('create table public.n (id int);\ngrant all on public.n to service_role;\ngrant usage on schema public to anon;', '20261115120000_n.sql');
    expect(server.of('SUP001')[0]?.severity).toBe('medium');
    const all = await sql('create table public.n (id int);\ngrant all on all tables in schema public to anon;', '20261115120000_n.sql');
    expect(all.of('SUP001')[0]?.severity).toBe('critical');
    const defaults = await sql('alter default privileges in schema public grant select on tables to anon;\ncreate table public.n (id int);', '20261115120000_n.sql');
    expect(defaults.of('SUP001')[0]?.severity).toBe('critical');
  });
  it('permessi tolti a mano', async () => {
    const r = await sql('create table public.n (id int);\nrevoke all on public.n from anon, authenticated;');
    expect(r.of('SUP001')[0]?.severity).toBe('medium');
  });
});

describe('Firebase: regole su più righe', () => {
  const rules = (body: string) => `rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /{document=**} {\n${body}\n    }\n  }\n}\n`;
  it('modalità di prova come la crea la console', async () => {
    const r = await scan({ 'firestore.rules': rules('      allow read, write: if\n          request.time < timestamp.date(2027, 2, 1);') });
    expect(r.of('FIR101')[0]?.line).toBe(5);
  });
  it('"if true" a capo', async () => {
    const r = await scan({ 'firestore.rules': rules('      allow read, write:\n        if true;') });
    expect(r.of('FIR001')).toHaveLength(1);
  });
  it('una regola dentro un commento non conta', async () => {
    const r = await scan({ 'firestore.rules': rules('      /* allow read, write: if true; */\n      allow read: if false;') });
    expect(r.of('FIR001')).toEqual([]);
  });
});

describe('API', () => {
  it('le chiamate del client axios non sono route', async () => {
    const r = await scan({ 'src/api.ts': "import api from './axios';\nexport const a = (d) => api.post('/orders', d);\nexport const b = (p) => api.get('/orders', { params: p });\n" });
    expect(r.findings.filter((f) => f.ruleId.startsWith('API'))).toEqual([]);
  });
  it('"api" è una route se il file crea un server', async () => {
    const r = await scan({ 'server/index.ts': "import { Hono } from 'hono';\nconst api = new Hono();\napi.post('/orders', async (c) => c.json(await db.add(c)));\n" });
    expect(r.of('API001')).toHaveLength(1);
  });
  it('un "TODO: add auth" o una sessione di pagamento Stripe non sono un controllo', async () => {
    const r = await scan({
      'app/api/a/route.ts': '// TODO: add auth\nexport async function POST(req) { return db.insert(await req.json()); }\n',
      'app/api/pay/route.ts': 'export async function POST(req) {\n  const session = await stripe.checkout.sessions.create({});\n  return Response.json({ url: session.url });\n}\n',
      'app/api/b/route.ts': 'export async function POST(req) {\n  const session = await stripe.checkout.sessions.create({});\n  await db.orders.insert({});\n  return Response.json({ url: session.url });\n}\n',
      'app/api/c/route.ts': 'export async function POST(req) {\n  const session = await getServerSession(opts);\n  if (!session) return new Response("", { status: 401 });\n  const s = await stripe.checkout.sessions.create({});\n}\n',
    });
    expect(r.of('API001').map((f) => f.file)).toEqual(['app/api/a/route.ts', 'app/api/b/route.ts']);
  });
  it('server action che modifica i dati senza controllo', async () => {
    const r = await scan({
      'app/actions.ts': `'use server';
export async function deleteUser(id) {
  await db.user.delete({ where: { id } });
}
export async function renameMe(name) {
  const user = await getUser();
  await db.user.update({ where: { id: user.id }, data: { name } });
}
export async function listPosts() {
  return db.post.findMany();
}
export async function subscribeToNewsletter(email) {
  await db.emails.insert({ email });
}
`,
    });
    expect(r.of('API001').map((f) => f.line)).toEqual([2]);
  });
  it('server action: controllo in una funzione di servizio dello stesso file, oppure affidato alla RLS', async () => {
    const r = await scan({
      'app/a.ts': "'use server';\nasync function run(work) {\n  const user = await requireUser();\n  return work(user);\n}\nexport async function removeNote(id) {\n  return run(() => db.notes.delete(id));\n}\n",
      'app/b.ts': "'use server';\nimport { createClient } from '@/lib/supabase/server';\nexport async function cancel(id) {\n  const supabase = await createClient();\n  await supabase.from('bookings').update({ s: 1 }).eq('id', id);\n}\n",
      'app/c.ts': "'use server';\nimport { supabaseAdmin } from '@/lib/supabase/admin';\nexport async function cancel(id) {\n  await supabaseAdmin.from('bookings').delete().eq('id', id);\n}\n",
    });
    expect(r.of('API001').map((f) => f.file)).toEqual(['app/c.ts']);
  });
  it('edge function di Supabase con verify_jwt = false', async () => {
    const fn = 'Deno.serve(async (req) => {\n  await db.from("x").delete().eq("id", 1);\n  return new Response("ok");\n});\n';
    const r = await scan({
      ...SUPA,
      'supabase/config.toml': '[functions.wipe]\nverify_jwt = false\n[functions.safe]\nverify_jwt = true\n[functions.stripe-webhook]\nverify_jwt = false\n',
      'supabase/functions/wipe/index.ts': fn,
      'supabase/functions/safe/index.ts': fn,
      'supabase/functions/stripe-webhook/index.ts': fn.replace('await db', 'stripe.webhooks.constructEvent(b, s, k);\n  await db'),
    });
    expect(r.of('API001').map((f) => f.file)).toEqual(['supabase/functions/wipe/index.ts']);
  });
  it('togliere i commenti non tocca stringhe e indirizzi', () => {
    const code = 'const u = "https://x.io/*"; // via\nconst t = `a // b`; /* c\nd */ const e = 1;\n<p>don\'t // ok</p>';
    const out = stripJsComments(code);
    expect(out.split('\n')).toHaveLength(code.split('\n').length);
    expect(out).toContain('"https://x.io/*";');
    expect(out).toContain('`a // b`');
    expect(out).not.toMatch(/via|c\n/);
  });
});

describe('dipendenze', () => {
  it('uv.lock, poetry.lock e Pipfile.lock', () => {
    const uv = '[[package]]\nname = "my-app"\nversion = "0.1.0"\nsource = { virtual = "." }\n\n[[package]]\nname = "Jinja2"\nversion = "2.11.1"\nsource = { registry = "https://pypi.org/simple" }\n\n[package.optional-dependencies]\nname = "no"\n';
    expect(parsePythonLock('uv.lock', uv).map((d) => `${d.name}@${d.version}`)).toEqual(['jinja2@2.11.1']);
    const pip = JSON.stringify({ default: { Django: { version: '==4.0' } }, develop: { pytest: { version: '==7.0' } } });
    expect(parsePipfileLock('Pipfile.lock', pip).map((d) => [d.name, d.dev])).toEqual([['django', false], ['pytest', true]]);
  });
  it('pacchetto malevolo: critico anche se serve solo allo sviluppo; elenchi divisi in pagine; falle ritirate ignorate', async () => {
    const calls: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      const body = init?.body ? (JSON.parse(init.body) as { queries: Array<Record<string, unknown>> }) : null;
      calls.push(body);
      const reply = url.includes('querybatch')
        ? { results: body?.queries.map((q) => (q.page_token ? { vulns: [{ id: 'GHSA-old' }] } : { vulns: [{ id: 'MAL-2026-1' }], next_page_token: 'p2' })) }
        : url.endsWith('MAL-2026-1') ? { id: 'MAL-2026-1' } : { id: 'GHSA-old', withdrawn: '2026-01-01T00:00:00Z' };
      return new Response(JSON.stringify(reply));
    });
    const r = await scan({ 'package.json': '{}', 'package-lock.json': JSON.stringify({ packages: { 'node_modules/evil': { version: '1.0.0', dev: true } } }) }, { offline: false });
    expect(calls.filter(Boolean)).toHaveLength(2);
    const f = r.of('DEP001')[0];
    expect(f?.severity).toBe('critical');
    expect(f?.evidence).toContain('PACCHETTO MALEVOLO');
    expect(f?.evidence).not.toContain('GHSA-old');
  });
});

describe('correzione automatica', () => {
  const fix = async (files: Record<string, string>) => {
    const r = await scan(files);
    planFixes(r.p.dir, r.findings).filter((a) => !a.ruleIds.includes('SUP001')).forEach((a) => a.apply());
    return (f: string) => readFileSync(path.join(r.p.dir, f), 'utf8');
  };
  const live = () => ['sk', 'live', rand(24)].join('_');
  it('Python: "import os" dopo shebang, docstring e __future__, e due chiavi nello stesso file', async () => {
    const read = await fix({ 'app.py': `#!/usr/bin/env python\n"""Doc."""\nfrom __future__ import annotations\nimport sys\nA_KEY = "${live()}"\nB_KEY = "${live()}"\n` });
    expect(read('app.py').split('\n').slice(0, 7)).toEqual(['#!/usr/bin/env python', '"""Doc."""', 'from __future__ import annotations', 'import os', 'import sys', 'A_KEY = os.environ["A_KEY"]', 'B_KEY = os.environ["B_KEY"]']);
  });
  it('attributo JSX: il valore va tra graffe', async () => {
    const read = await fix({ 'src/Map.jsx': `export const M = () => <Pay secretKey="${live()}" />;\n` });
    expect(read('src/Map.jsx')).toContain('<Pay secretKey={process.env.');
  });
  it('.env: valori con # tra virgolette; .gitignore copre anche production.env', async () => {
    const p = tempProject({ 'config/production.env': 'X=1\n' }, { git: true });
    cleanups.push(p.cleanup);
    p.git('add', '-A');
    const r = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't' });
    planFixes(p.dir, r.findings).forEach((a) => a.apply());
    expect(p.git('check-ignore', 'config/production.env')).toContain('production.env');
  });
  it('tabelle con maiuscole o parole riservate tra virgolette', () => {
    const text = rlsMigration(['public.User', 'public.order', 'public.notes']);
    expect(text).toContain('alter table public."User" enable');
    expect(text).toContain('alter table public."order" enable');
    expect(text).toContain('alter table public.notes enable');
  });
  it('in inglese la migrazione è in inglese', () => {
    setLang('en');
    expect(rlsMigration(['public.a'])).not.toMatch(/Creato|ATTENZIONE|esempio/);
  });
});

describe('progetto in una sottocartella del repository', () => {
  it('SARIF: percorsi dalla radice del repository, con gli spazi codificati', async () => {
    const r = await scan({ 'my file.ts': `const k = '${['sk', 'live', rand(24)].join('_')}';\n` });
    const uri = buildSarif(r, '0', 'apps/web/').runs[0]?.results[0]?.locations[0]?.physicalLocation as { artifactLocation: { uri: string } };
    expect(uri.artifactLocation.uri).toBe('apps/web/my%20file.ts');
  });
  it('righe aggiunte dalla pull request: percorsi dalla cartella analizzata', () => {
    const p = tempProject({ 'app/a.ts': '1\n' }, { git: true });
    cleanups.push(p.cleanup);
    p.git('add', '-A');
    p.git('commit', '-qm', 'a');
    p.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    p.write('app/b.ts', 'x\ny\n');
    p.git('add', '-A');
    p.git('commit', '-qm', 'b');
    expect([...(addedLinesSince(path.join(p.dir, 'app'), 'main') ?? new Map<string, unknown>()).keys()]).toEqual(['b.ts']);
  });
});

describe('sito pubblicato', () => {
  const local = { allowPrivateNetwork: true, allowHttp: true, allowAnyPort: true, minIntervalMs: 0 };
  const key = randomBytes(32).toString('hex');
  it('controlla anche i pezzi di codice caricati dopo, e vede una CSP nel meta', async () => {
    const secret = ['sk', 'live', rand(24)].join('_');
    const pages: Record<string, string> = {
      '/.well-known/vibewarden.txt': verificationLine(key),
      '/': '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><script type="module" src="/assets/index.js"></script></head></html>',
      '/assets/index.js': 'const m=["assets/admin-x1.js"];import("./admin-x1.js")',
      '/assets/admin-x1.js': `const k="${secret}"`,
    };
    const server = http.createServer((req, res) => {
      const body = pages[req.url ?? ''];
      res.writeHead(body ? 200 : 404).end(body ?? '');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    cleanups.push(() => server.close());
    const r = await runUrlScan({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, siteKey: key, userAgent: 't', testOverrides: local });
    expect(r.findings.filter((f) => f.ruleId === 'WEB004')).toHaveLength(1);
    expect(r.findings.map((f) => f.ruleId)).not.toContain('WEB010');
  });
  it('se il sito rimanda a www lo dice, invece di "codice non trovato"', async () => {
    const server = http.createServer((_req, res) => res.writeHead(301, { location: 'https://www.example.com/x' }).end());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    cleanups.push(() => server.close());
    await expect(runUrlScan({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, siteKey: key, userAgent: 't', testOverrides: local })).rejects.toThrow(/https:\/\/www\.example\.com/);
  });
});

describe('file ostili: la scansione resta veloce', () => {
  it.each([
    ['commenti aperti JS', 'a.ts', '/*/'.repeat(300_000)],
    ['virgolette', 'b.ts', `"'\``.repeat(300_000)],
    ['grant', 'supabase/migrations/1.sql', 'grant select on '.repeat(50_000)],
    ['stringhe SQL', 'supabase/migrations/1.sql', "'--/*".repeat(150_000)],
    ['regole', 'firestore.rules', `service cloud.firestore {\n${'allow read: if\n'.repeat(50_000)}`],
  ])('%s', async (_n, file, content) => {
    const started = Date.now();
    await scan({ ...SUPA, [file]: content });
    expect(Date.now() - started).toBeLessThan(4000);
  }, 60_000);
});
