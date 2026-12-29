import { describe, expect, it } from 'vitest';
import type { ProjectContext } from '../src/core/types.ts';
import { checkFirebaseAdvanced } from '../src/pro/rules/firebase-advanced.ts';
import { checkApiRoutes, middlewareProtectsApi } from '../src/rules/api.ts';
import { checkCors } from '../src/rules/cors.ts';
import { checkDebugByName, checkDebugContent } from '../src/rules/debug.ts';
import { isEnvFileName } from '../src/rules/env.ts';
import { checkFirebaseRules } from '../src/rules/firebase.ts';
import { runScan } from '../src/scan.ts';
import { lines, scanFile, tempProject } from './helpers.ts';

const CTX: ProjectContext = { viteProject: false, usesSupabase: true, nextMiddlewareAuth: false };
const ids = (fs: Array<{ ruleId: string }>) => fs.map((f) => f.ruleId);

describe('CORS', () => {
  const cors = (code: string) => ids(checkCors(scanFile('server.js'), lines(code)));
  it('origine riflessa + credenziali = COR002', () => expect(cors('app.use(cors({ origin: true, credentials: true }))')).toEqual(['COR002']));
  it('"*" + credenziali = COR001', () => expect(cors("app.use(cors({\n origin: '*',\n credentials: true\n}))")).toEqual(['COR001']));
  it('cors() senza opzioni = COR003', () => expect(cors("app.use('/pub', cors())")).toEqual(['COR003']));
  it('header in vercel.json su due righe = COR003', () => {
    const json = '{ "key": "Access-Control-Allow-Origin",\n  "value": "*" }';
    expect(ids(checkCors(scanFile('vercel.json'), lines(json)))).toEqual(['COR003']);
  });
  it('codice commentato e origine esplicita: nessun problema', () => {
    expect(cors("// app.use(cors({ origin: '*' }))\napp.use(cors({ origin: 'https://miosito.it', credentials: true }))")).toEqual([]);
  });
  it('file non di codice e file di test ignorati', () => {
    expect(ids(checkCors(scanFile('README.md'), ["origin: '*'"]))).toEqual([]);
    expect(ids(checkCors(scanFile('test/server.test.ts'), ['app.use(cors())']))).toEqual([]);
  });
});

describe('debug e .env', () => {
  it('nomi dei file .env', () => {
    expect(['.env', '.env.local', '.env.production', 'prod.env'].every(isEnvFileName)).toBe(true);
    expect(['.env.example', '.env.sample', '.env.template', 'env.ts', '.envrc'].some(isEnvFileName)).toBe(false);
  });
  it('dump SQL con intestazione = DBG001, migrazioni no', () => {
    const dump = '-- PostgreSQL database dump\nINSERT INTO users VALUES (1);';
    expect(ids(checkDebugContent(scanFile('backup.sql'), dump))).toEqual(['DBG001']);
    expect(ids(checkDebugContent(scanFile('supabase/migrations/001.sql'), dump))).toEqual([]);
    expect(ids(checkDebugContent(scanFile('supabase/seed.sql'), 'INSERT INTO t VALUES (1);'))).toEqual([]);
  });
  it('log, database e source map pubbliche', () => {
    expect(ids(checkDebugByName(scanFile('npm-debug.log')))).toEqual(['DBG002']);
    expect(ids(checkDebugByName(scanFile('data/app.sqlite')))).toEqual(['DBG001']);
    expect(ids(checkDebugByName(scanFile('public/assets/app.js.map')))).toEqual(['DBG003']);
    expect(ids(checkDebugByName(scanFile('src/app.js.map')))).toEqual([]);
    expect(ids(checkDebugByName(scanFile('npm-debug.log', { exposed: false })))).toEqual([]);
  });
});

describe('Firebase', () => {
  const rules = (text: string, p = 'firestore.rules') => {
    const content = `rules_version = '2';\nservice cloud.firestore {\n${text}\n}`;
    return { free: ids(checkFirebaseRules(scanFile(p), lines(content), content)), pro: ids(checkFirebaseAdvanced(scanFile(p), lines(content), content)) };
  };
  it('allow ... if true e allow senza condizione = FIR001', () => {
    expect(rules('allow read, write: if true;').free).toEqual(['FIR001']);
    expect(rules('allow read;').free).toEqual(['FIR001']);
  });
  it('condizioni reali, if false e commenti: nessun FIR001', () => {
    expect(rules('allow read: if request.auth.uid == userId;\nallow write: if false;\n// allow write: if true;').free).toEqual([]);
    expect(rules('allow read: if true && request.auth != null;').free).toEqual([]);
  });
  it('lettura pubblica: da verificare se il contenuto può essere pubblico, critica per dati privati, wildcard e scrittura', () => {
    const level = (text: string) => {
      const content = `rules_version = '2';\nservice cloud.firestore {\n match /databases/{database}/documents {\n${text}\n }\n}`;
      return checkFirebaseRules(scanFile('firestore.rules'), lines(content), content).map((f) => `${f.severity}${f.needsReview ? ' ?' : ''}`);
    };
    expect(level('match /posts/{id} {\n  allow read: if true;\n}')).toEqual(['high ?']);
    expect(level('match /posts/{id} {\n  allow read: if true;\n  match /comments/{c} {\n    allow read: if true;\n  }\n}')).toEqual(['high ?', 'high ?']);
    expect(level('match /posts/{id} {\n  allow read, write: if true;\n}')).toEqual(['critical']);
    expect(level('match /posts/{id} {\n  allow create: if true;\n}')).toEqual(['critical']);
    expect(level('match /users/{id} {\n  allow read: if true;\n}')).toEqual(['critical']);
    expect(level('match /posts/{id} {\n  allow write: if false;\n}\nmatch /orders/{id} { allow read: if true; }')).toEqual(['critical']);
    expect(level('match /{document=**} {\n  allow read: if true;\n}')).toEqual(['critical']);
    expect(level('allow read: if true;')).toEqual(['critical']);
  });
  it('Realtime Database aperto = FIR001', () => {
    const json = '{ "rules": { ".read": true, ".write": "auth != null" } }';
    expect(ids(checkFirebaseRules(scanFile('database.rules.json'), [json], json))).toEqual(['FIR001']);
  });
  it('Pro: modalità test, scrittura ricorsiva, solo auth != null', () => {
    const r = rules([
      'match /{document=**} {',
      '  allow read, write: if request.time < timestamp.date(2026, 1, 1);',
      '}',
      'match /users/{id} { allow read: if request.auth != null; }',
    ].join('\n'));
    expect(r.pro.sort()).toEqual(['FIR101', 'FIR102', 'FIR103']);
  });
  it('Pro: {document=**} con scrittura negata non è un problema', () => {
    expect(rules('match /{document=**} {\n  allow read, write: if false;\n}').pro).toEqual([]);
  });
  it('file .rules di altro tipo ignorati', () => {
    expect(ids(checkFirebaseRules(scanFile('lint.rules'), ['allow read;'], 'allow read;'))).toEqual([]);
  });
});

describe('API senza autenticazione (euristica)', () => {
  const api = (p: string, code: string, ctx: Partial<ProjectContext> = {}) =>
    checkApiRoutes(scanFile(p), lines(code), code, { ...CTX, ...ctx });

  it('route Next.js senza controlli: API001 per POST, API002 per GET, "da verificare"', () => {
    const f = api('app/api/notes/route.ts', 'export async function POST() {}\nexport async function GET() {}');
    expect(ids(f)).toEqual(['API001', 'API002']);
    expect(f.every((x) => x.needsReview)).toBe(true);
    expect(f[0]?.details).toEqual({ method: 'POST', route: '/api/notes' });
  });
  it('gruppi di route tra parentesi tolti dal percorso', () => {
    expect(api('src/app/(admin)/api/users/[id]/route.ts', 'export const DELETE = async () => {}')[0]?.details?.route).toBe('/api/users/[id]');
  });
  it('nessun finding con auth nel file, middleware o percorsi pubblici', () => {
    expect(api('app/api/me/route.ts', "import { auth } from '@/auth';\nexport async function GET() { await auth(); }")).toEqual([]);
    expect(api('app/api/notes/route.ts', 'export async function POST() {}', { nextMiddlewareAuth: true })).toEqual([]);
    expect(api('app/api/webhooks/stripe/route.ts', 'export async function POST() {}')).toEqual([]);
    expect(api('app/api/auth/[...nextauth]/route.ts', 'export async function GET() {}')).toEqual([]);
  });
  it('pages router: POST se usa req.body', () => {
    expect(ids(api('pages/api/save.ts', 'export default function h(req, res) { db.save(req.body) }'))).toEqual(['API001']);
  });
  it('Express: middleware nella route o controllo nell\'handler', () => {
    const code = [
      "app.get('/api/admin', requireAuth, (req, res) => res.json({}));",
      "app.post('/api/items', (req, res) => {",
      '  db.insert(req.body);',
      '});',
      "app.get('/api/me', (req, res) => {",
      '  if (!req.user) return res.sendStatus(401);',
      '});',
      "app.get('/health', (req, res) => res.send('ok'));",
    ].join('\n');
    expect(api('server.js', code).map((f) => `${f.ruleId} ${f.details?.route}`)).toEqual(['API001 /api/items']);
  });
  it('il controllo auth della route SUCCESSIVA non protegge quella precedente', () => {
    const code = "app.post('/api/a', (req, res) => {});\napp.post('/api/b', requireAuth, (req, res) => {});";
    expect(api('server.js', code).map((f) => f.details?.route)).toEqual(['/api/a']);
  });
  it('controlli con il nome scelto dall\'app: middleware nella route o router.use senza percorso', () => {
    expect(api('routes/books.js', "router.post('/', requireAdmin, async (req, res) => {});\nrouter.delete('/:id', authenticateToken, (req, res) => {});\nrouter.put('/:id', isAdmin, (req, res) => {});")).toEqual([]);
    expect(api('routes/admins.js', "router.use(requireAdmin);\nrouter.post('/', async (req, res) => {});")).toEqual([]);
    expect(api('app/api/orders/route.ts', "import { requireAdmin } from '@/lib/guard';\nexport async function POST() { await requireAdmin(); }")).toEqual([]);
  });
  it('proxy.ts di Next.js che copre tutto il sito protegge anche le route, se non esclude api e se respinge', () => {
    const proxy = (matcher: string, end = "return NextResponse.redirect(new URL('/login', request.url));") => `const { data } = await supabase.auth.getClaims();\n${end}\nexport const config = { matcher: ["${matcher}"] };`;
    expect(middlewareProtectsApi(proxy('/((?!_next/static|favicon.ico).*)'))).toBe(true);
    expect(middlewareProtectsApi(proxy('/((?!api|_next/static).*)'))).toBe(false);
    expect(middlewareProtectsApi(proxy('/((?!_next/static).*)', 'return response;'))).toBe(false);
    expect(middlewareProtectsApi(proxy('/dashboard/:path*'))).toBe(false);
  });
  it('restano segnalate: route prima di router.use, router.use con percorso, funzioni che non controllano chi è', () => {
    expect(ids(api('a.js', "router.post('/open', (req, res) => {});\nrouter.use(requireAdmin);\nrouter.post('/closed', (req, res) => {});"))).toEqual(['API001']);
    expect(ids(api('a.js', "router.use('/admin', requireAdmin);\nrouter.post('/items', (req, res) => {});"))).toEqual(['API001']);
    expect(ids(api('a.js', "router.post('/users', (req, res) => {\n  validateUserInput(req.body);\n  db.insert({ isAdmin: false });\n});"))).toEqual(['API001']);
    expect(ids(api('app/api/orders/route.ts', "import { requireAdmin } from '@/lib/guard';\nexport async function POST() {}"))).toEqual(['API001']);
  });
  it('file di test ignorati', () => expect(api('test/api.test.ts', "app.post('/x', (req, res) => {})")).toEqual([]));
});

describe('Supabase (migrazioni)', () => {
  const scan = async (sql: string, pro = false, extra: Record<string, string> = {}) => {
    const p = tempProject({ 'supabase/migrations/001.sql': sql, ...extra });
    try {
      const r = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't', pro });
      return r.findings.map((f) => `${f.ruleId}${f.details?.table ? ` ${f.details.table}` : ''}`);
    } finally {
      p.cleanup();
    }
  };

  it('tabella senza RLS = SUP001; con RLS (anche in migrazione successiva) no', async () => {
    expect(await scan('create table public.notes (id int);')).toEqual(['SUP001 public.notes']);
    const later = tempProject({
      'supabase/migrations/001.sql': 'create table notes (id int);',
      'supabase/migrations/002.sql': 'alter table public.notes enable row level security;',
    });
    const r = await runScan({ root: later.dir, history: false, offline: true, userAgent: 't', pro: false });
    later.cleanup();
    expect(r.findings).toEqual([]);
  });
  it('RLS e policy attivate con un ciclo (foreach, execute format, concatenazione, pg_tables)', async () => {
    const T = 'create table public.a (id int, owner_id uuid);\ncreate table public.b (id int, owner_id uuid);\n';
    const loop = (list: string, body: string) => `${T}do $$ declare t text; begin\nforeach t in array ${list} loop\n${body}\nend loop; end $$;`;
    const policy = "execute format('create policy \"own\" on public.%I for all to authenticated using (auth.uid() = owner_id)', t);";
    expect(await scan(loop("array['a', 'b']", `execute format('alter table public.%I enable row level security', t);\n${policy}`), true)).toEqual([]);
    expect(await scan(loop("'{a,b}'::text[]", "execute 'alter table public.' || quote_ident(t) || ' enable row level security';"))).toEqual([]);
    expect(await scan(`${T}do $$ declare r record; begin\nfor r in select tablename from pg_tables where schemaname = 'public' loop\nexecute format('alter table public.%I enable row level security', r.tablename);\nend loop; end $$;`)).toEqual([]);
  });
  it('ciclo che non protegge tutto: le tabelle escluse e le policy aperte restano segnalate', async () => {
    const T = 'create table public.a (id int);\ncreate table public.b (id int);\n';
    const rls = "execute format('alter table public.%I enable row level security', t);";
    expect(await scan(`${T}do $$ declare t text; begin foreach t in array array['a'] loop ${rls} end loop; end $$;`)).toEqual(['SUP001 public.b']);
    expect(await scan(`${T}do $$ declare t text; begin foreach t in array array['a','b'] loop execute format('grant all on public.%I to anon', t); end loop; end $$;`)).toEqual(['SUP001 public.a', 'SUP001 public.b']);
    expect(await scan(`${T}do $$ declare t text; begin foreach t in array array['a','b'] loop ${rls} execute format('create policy p on public.%I for all using (true)', t); end loop; end $$;`)).toEqual(['SUP002 public.a']); // stessa riga di codice: una segnalazione sola
    expect(await scan(`${T}do $$ declare r record; begin for r in select tablename from pg_tables where schemaname = 'public' and tablename like 'x%' loop execute format('alter table public.%I enable row level security', r.tablename); end loop; end $$;`)).toEqual(['SUP001 public.a', 'SUP001 public.b']);
  });
  it('RLS disattivata dopo essere stata attivata = SUP001', async () => {
    expect(await scan('create table t (id int);\nalter table t enable row level security;\nalter table t disable row level security;')).toEqual(['SUP001 public.t']);
  });
  it('schemi non pubblici e SQL commentato ignorati', async () => {
    expect(await scan('create table private.audit (id int);\n-- create table public.x (id int);\n/* create table public.y (id int); */')).toEqual([]);
  });
  it('policy using (true) su scrittura = SUP002, su lettura no', async () => {
    const sql = 'create table t (id int);\nalter table t enable row level security;\ncreate policy "r" on t for select using (true);\ncreate policy "w" on t for update using (true);';
    expect(await scan(sql)).toEqual(['SUP002 public.t']);
  });
  it('progetto che non usa Supabase (es. Prisma): nessun controllo', async () => {
    const p = tempProject({ 'prisma/migrations/001/migration.sql': 'create table public.x (id int);' });
    const r = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't', pro: false });
    p.cleanup();
    expect(r.findings).toEqual([]);
  });
  it('Pro: proprietario non controllato, bucket pubblico, security definer, vista', async () => {
    const sql = [
      'create table public.todos (id uuid, user_id uuid);',
      'alter table todos enable row level security;',
      'create policy "tutti" on todos for select using (true);',
      'create table public.posts (id uuid, author_id uuid);',
      'alter table posts enable row level security;',
      'create policy "autore" on posts for all using (auth.uid() = author_id);',
      "insert into storage.buckets (id, name, public) values ('docs', 'docs', true);",
      'create function public.f() returns int language sql security definer as $$ select 1 $$;',
      "create function public.g() returns int language sql security definer set search_path = '' as $$ select 1 $$;",
      'create view public.v as select * from todos;',
      'create view public.w with (security_invoker = on) as select 1;',
    ].join('\n');
    const found = await scan(sql, true, { 'supabase/config.toml': '[storage.buckets.avatars]\npublic = true\n[auth]\npublic = true' });
    expect(found.sort()).toEqual(['SUP101 public.todos', 'SUP102', 'SUP102', 'SUP103', 'SUP104'].sort());
  });
});

describe('Supabase: conta lo stato finale delle migrazioni', () => {
  const scan = async (...migrations: string[]) => {
    const p = tempProject(Object.fromEntries(migrations.map((sql, i) => [`supabase/migrations/00${i + 1}.sql`, sql])));
    const r = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't', pro: true });
    p.cleanup();
    return r.findings.map((f) => `${f.ruleId} ${f.file.slice(-7)}`);
  };
  const T = 'create table t (id int, note text);\nalter table t enable row level security;\n';

  it('una policy sbagliata, poi eliminata o corretta, non si segnala più', async () => {
    const bad = `${T}create policy "Tutti Scrivono" on public.t for update using (true);`;
    expect(await scan(bad)).toEqual(['SUP002 001.sql']);
    expect(await scan(bad, 'drop policy if exists "Tutti Scrivono" on t;')).toEqual([]);
    expect(await scan(bad, 'drop policy "Altra" on t;')).toEqual(['SUP002 001.sql']);
    expect(await scan(bad, 'alter policy "Tutti Scrivono" on t using (auth.uid() = owner) with check (auth.uid() = owner);')).toEqual([]);
    expect(await scan(bad, 'alter policy "Tutti Scrivono" on t to authenticated;')).toEqual(['SUP002 002.sql']);
    expect(await scan(bad, 'drop policy "Tutti Scrivono" on t;\ncreate policy "Tutti Scrivono" on t for delete using (true);')).toEqual(['SUP002 002.sql']);
  });
  it('tabella eliminata: non conta; eliminata e ricreata senza RLS: conta', async () => {
    expect(await scan('create table a (id int);\ncreate table b (id int);', 'drop table if exists a, public.b cascade;')).toEqual([]);
    expect(await scan(`${T}`, 'drop table t;\ncreate table t (id int);')).toEqual(['SUP001 002.sql']);
  });
  it('vista e funzione corrette dopo', async () => {
    const view = 'create view v as select 1;';
    expect(await scan(view)).toEqual(['SUP104 001.sql']);
    expect(await scan(view, 'alter view public.v set (security_invoker = on);')).toEqual([]);
    expect(await scan(view, 'alter view v owner to postgres;')).toEqual(['SUP104 001.sql']);
    expect(await scan(view, 'create or replace view v with (security_invoker = true) as select 1;')).toEqual([]);
    const fn = 'create function f(a int) returns int language sql security definer as $$ select 1 $$;';
    expect(await scan(`${view.replace('v as', 'v with (security_invoker = on) as')}${fn}`)).toEqual(['SUP103 001.sql']);
    expect(await scan(`${T}${fn}`, "alter function public.f(int) set search_path = '';")).toEqual([]);
    expect(await scan(`${T}${fn}`, "create or replace function f(a int) returns int language sql security definer set search_path = '' as $$ select 1 $$;")).toEqual([]);
  });
  it('SUP105: user_metadata nelle policy sì, app_metadata no', async () => {
    expect(await scan(`${T}create policy p on t for select using ((auth.jwt() -> 'user_metadata' ->> 'role') = 'admin');`)).toEqual(['SUP105 001.sql']);
    expect(await scan(`${T}create policy p on t for select using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');`)).toEqual([]);
  });
  it('SUP106: basta aver fatto l\'accesso per modificare le righe di tutti', async () => {
    for (const expr of ['auth.uid() is not null', '(select auth.uid()) IS NOT NULL', "auth.role() = 'authenticated'", "((auth.role() = 'authenticated'::text))", '( SELECT auth.uid() AS uid) is not null']) {
      expect(await scan(`${T}create policy p on t for update using (${expr});`), expr).toEqual(['SUP106 001.sql']);
    }
    // Lettura e inserimento da utenti registrati sono normali; con un controllo in più la policy non è "solo accesso".
    expect(await scan(`${T}create policy p on t for select using (auth.uid() is not null);\ncreate policy q on t for insert with check (auth.uid() is not null);`)).toEqual([]);
    expect(await scan(`${T}create policy p on t for update using (auth.uid() is not null and auth.uid() = owner);`)).toEqual([]);
    expect(await scan(`${T}create policy p on t for all using (auth.uid() = owner);`)).toEqual([]);
  });
  it('colonna proprietario e sola verifica dell\'accesso: una segnalazione, non due', async () => {
    const owner = 'create table t (id int, user_id uuid);\nalter table t enable row level security;\n';
    expect(await scan(`${owner}create policy p on t for all using (auth.uid() is not null);`)).toEqual(['SUP106 001.sql']);
    expect(await scan(`${owner}create policy p on t for select using (auth.uid() is not null);`)).toEqual(['SUP101 001.sql']);
  });
});

describe('commenti vibewarden-ignore', () => {
  it('stessa riga, riga sopra, solo le regole indicate; il conteggio resta visibile', async () => {
    const p = tempProject({
      'a.js': [
        "app.use(cors()); // vibewarden-ignore",
        '// vibewarden-ignore COR003',
        "app.use('/x', cors());",
        '// vibewarden-ignore SEC001',
        "app.use('/y', cors());",
        "app.use('/z', cors()); // vibewarden-ignore",
        "app.use('/w', cors());",
      ].join('\n'),
    });
    const r = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't', pro: false });
    p.cleanup();
    // riga 5: il commento sopra riguarda un'altra regola; riga 7: il commento in fondo alla 6 non la copre
    expect(r.findings.map((f) => `${f.ruleId}:${f.line}`)).toEqual(['COR003:5', 'COR003:7']);
    expect(r.ignored).toBe(3);
  });
});

describe('.env in cartelle ignorate', () => {
  it('.env.local ignorato alla radice: controllato; .env in una cartella ignorata per intero: saltato', async () => {
    const p = tempProject(
      {
        '.gitignore': '.env.local\ncopia/\n',
        '.env.local': 'NEXT_PUBLIC_STRIPE_SECRET=abc123456789\n',
        'copia/.env.local': 'NEXT_PUBLIC_STRIPE_SECRET=abc123456789\n',
      },
      { git: true },
    );
    const r = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't', pro: false });
    p.cleanup();
    expect(r.findings.map((f) => `${f.ruleId} ${f.file}`)).toEqual(['SEC010 .env.local']);
  });
});

describe('client Supabase con service_role', () => {
  it('"use client" o progetto Vite = SUP003; codice server no', async () => {
    const p = tempProject({
      'package.json': '{"dependencies":{"@supabase/supabase-js":"2.0.0"}}',
      'package-lock.json': '{"lockfileVersion":3,"packages":{}}',
      'vite.config.ts': 'export default {}',
      'src/admin.ts': 'createClient(url, import.meta.env.SUPABASE_SERVICE_ROLE_KEY)',
      'src/server/admin.ts': 'createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY)',
      'app/panel.tsx': "'use client';\nconst k = process.env.SUPABASE_SERVICE_ROLE_KEY;",
    });
    const r = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't', pro: false });
    p.cleanup();
    expect(r.findings.filter((f) => f.ruleId === 'SUP003').map((f) => f.file).sort()).toEqual(['app/panel.tsx', 'src/admin.ts']);
  });
});
