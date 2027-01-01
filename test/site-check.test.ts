// La pagina di controllo del sito usa lo stesso motore del programma: deve trovare le stesse cose.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { gitignoreMatcher } from '../src/core/gitignore.ts';
import { walk } from '../src/core/walker.ts';
import { setLang } from '../src/core/i18n.ts';
import { runScan } from '../src/scan.ts';
import { rand, tempProject, type TempProject } from './helpers.ts';
// @ts-expect-error script senza tipi
import { buildCheck } from '../scripts/build-check.mjs';

interface Source { name: string; files: Map<string, { size: number; data: Uint8Array | null }>; tracked: Set<string> | null }
let out: string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let engine: any, sources: any, cryptoShim: any, savedApps: any;
const projects: TempProject[] = [];

beforeAll(async () => {
  out = mkdtempSync(path.join(os.tmpdir(), 'vw-check-'));
  await buildCheck(out, ['engine.js', 'sources.js', 'shims/crypto.js', 'projects.js'], false);
  [engine, sources, cryptoShim, savedApps] = await Promise.all(['engine.js', 'sources.js', 'shims/crypto.js', 'projects.js'].map((f) => import(pathToFileURL(path.join(out, f)).href)));
}, 60_000);
afterAll(() => {
  rmSync(out, { recursive: true, force: true });
  projects.forEach((p) => p.cleanup());
});

const live = () => ['sk', 'live', rand(24)].join('_');
function project(git: boolean): TempProject {
  const p = tempProject(
    {
      'package.json': '{"dependencies":{"@supabase/supabase-js":"2.0.0"}}',
      '.gitignore': 'node_modules\n/local/\n.env.local\n',
      '.env': `RESEND_KEY=${rand(30)}\n`,
      '.env.local': `STRIPE_SECRET_KEY=${live()}\n`,
      'local/notes.ts': `const k = '${live()}';\n`,
      'src/però città.ts': `export const stripe = new Stripe('${live()}');\n`,
      'src/app/api/orders/route.ts': 'export async function POST(r) { return db.insert(await r.json()); }\n',
      'supabase/migrations/1_a.sql': 'create table public.a (id int);\n',
      'firestore.rules': 'service cloud.firestore {\n  match /{document=**} {\n    allow read, write: if true;\n  }\n}\n',
      'node_modules/x/index.js': `const k = '${live()}';\n`,
      'data/app.db': 'x',
    },
    { git },
  );
  projects.push(p);
  if (git) {
    p.git('add', '-A');
    p.git('commit', '-qm', 'a');
    p.write('src/new.ts', `const k = '${live()}';\n`);
  }
  return p;
}
const load = (dir: string, tracked: Set<string> | null): Source => ({
  name: path.basename(dir),
  files: new Map(walk(dir, Infinity).entries.map((e) => [e.path, { size: e.size, data: new Uint8Array(readFileSync(e.absPath)) }])),
  tracked,
});
const short = (findings: Array<{ ruleId: string; file: string; line?: number; severity: string; evidence: string }>) => findings.map((f) => `${f.severity} ${f.ruleId} ${f.file}:${f.line ?? ''} ${f.evidence}`);

describe('stesso risultato del programma', () => {
  it.each([true, false])('git: %s', async (git) => {
    const p = project(git);
    setLang('en');
    const cli = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't' });
    const index = git ? sources.parseGitIndex(new Uint8Array(readFileSync(path.join(p.dir, '.git/index')))) : null;
    const web = await engine.check(load(p.dir, index), { lang: 'en', offline: true });
    setLang('it');
    expect(short(web.findings)).toEqual(short(cli.findings));
    expect(web.score).toBe(cli.score);
    expect(short(cli.findings).join('\n')).not.toMatch(/local\/notes|\.env\.local|node_modules/);
    expect(cli.findings.length).toBeGreaterThan(5);
  });
});

describe('pagina di controllo', () => {
  it('falso allarme: il punteggio si ricalcola e il prompt non ne parla più', async () => {
    const web = await engine.check(load(project(true).dir, new Set()), { lang: 'en', offline: true });
    const target = web.findings.find((f: { ruleId: string }) => f.ruleId === 'FIR001');
    const after = engine.view(new Set([target.key]));
    expect(after.counts.critical).toBe(web.counts.critical - 1);
    expect(web.all).toContain(target.title);
    expect(after.all).not.toContain(target.title);
  });
  it('il prompt unico raggruppa i problemi uguali e non contiene segreti', async () => {
    const keys = [live(), live(), live()];
    const files = new Map(keys.map((k, i) => [`src/${i}.ts`, `const s = '${k}';`]).map(([p, t]) => [p as string, { size: 1, data: new TextEncoder().encode(t) }]));
    const web = await engine.check({ name: 'a', files, tracked: null }, { lang: 'en', offline: true });
    expect(web.all.match(/^## /gm)).toHaveLength(1);
    expect(web.all).toContain('src/2.ts:1');
    expect(web.all).not.toMatch(/undefined|\{\{/);
    for (const k of keys) expect(JSON.stringify(web) + JSON.stringify(engine.files(new Set()))).not.toContain(k);
  });
  it('riconosce gli indirizzi dei repository', () => {
    const ok = (s: string) => sources.parseRepo(s);
    expect(ok('https://github.com/acme/my.app')).toEqual({ owner: 'acme', repo: 'my.app', ref: 'HEAD' });
    expect(ok(' github.com/acme/app.git ')).toEqual({ owner: 'acme', repo: 'app', ref: 'HEAD' });
    expect(ok('https://github.com/acme/app/tree/feat/x?tab=readme')).toEqual({ owner: 'acme', repo: 'app', ref: 'feat/x' });
    expect(ok('git@github.com:acme/app.git')).toMatchObject({ owner: 'acme', repo: 'app' });
    expect(ok('acme/app')).toMatchObject({ owner: 'acme' });
    for (const bad of ['', 'acme', 'https://gitlab.com/a/b', 'a/..', 'https://evil.example/acme/app', 'a/b/c']) expect(ok(bad), bad).toBeNull();
  });
  it('ZIP: cartella iniziale tolta, .git letto, file compressi e percorsi pericolosi', async () => {
    const zip = makeZip({ 'app-main/package.json': '{}', 'app-main/src/a.ts': 'x'.repeat(5000), 'app-main/node_modules/x/i.js': 'no' }, 'a'.repeat(40));
    const src: Source = await sources.fromZip(new Blob([zip]), () => {});
    expect([...src.files.keys()]).toEqual(['package.json', 'src/a.ts']);
    expect(src.files.get('src/a.ts')?.data?.length).toBe(5000);
    expect(src.name).toBe('app-main');
    expect(src.tracked?.has('src/a.ts')).toBe(true);
    const bad: Source = await sources.fromZip(Object.assign(new Blob([makeZip({ '../x': '1', 'ok.ts': '2' })]), { name: 'p.zip' }), () => {});
    expect([...bad.files.keys()]).toEqual(['ok.ts']);
    await expect(sources.fromZip(new Blob(['non è uno zip']), () => {})).rejects.toMatchObject({ code: 'zip' });
  });
  it('GitHub: legge i file del commit, salta il resto, spiega gli errori', async () => {
    const sha = 'b'.repeat(40);
    const asked: string[] = [];
    const answers: Record<string, () => Response> = {
      [`https://api.github.com/repos/a/b/commits/HEAD`]: () => new Response(sha),
      [`https://api.github.com/repos/a/b/git/trees/${sha}?recursive=1`]: () => Response.json({ tree: [{ path: 'src/a b.ts', type: 'blob', mode: '100644', size: 3 }, { path: 'logo.png', type: 'blob', mode: '100644', size: 9 }, { path: 'node_modules/x.js', type: 'blob', mode: '100644', size: 9 }, { path: 'link', type: 'blob', mode: '120000', size: 9 }] }),
      [`https://raw.githubusercontent.com/a/b/${sha}/src/a%20b.ts`]: () => new Response('abc'),
    };
    vi.stubGlobal('fetch', async (u: string) => (asked.push(u), answers[u]?.() ?? new Response('', { status: 404 })));
    const src: Source = await sources.fromGitHub({ owner: 'a', repo: 'b', ref: 'HEAD' }, () => {});
    expect(src.files.size).toBe(2);
    expect(src.files.get('src/a b.ts')?.data?.length).toBe(3);
    expect(src.files.get('logo.png')).toEqual({ size: 9, data: null });
    expect(asked).toHaveLength(3);
    await expect(sources.fromGitHub({ owner: 'a', repo: 'c', ref: 'HEAD' }, () => {})).rejects.toMatchObject({ code: 'repo-not-found' });
    vi.unstubAllGlobals();
  });
  it('SHA-256 uguale a quello di Node', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 1000]) {
      const text = 'è'.repeat(n);
      expect(cryptoShim.createHash().update(text).digest('hex')).toBe(createHash('sha256').update(text).digest('hex'));
    }
  });
});

describe('le mie app', () => {
  const finding = (key: string, over = {}) => ({ key, severity: 'critical', needsReview: false, dismissed: false, ...over });
  const result = (score: number, ...findings: ReturnType<typeof finding>[]) => ({ score, findings });
  const repo = { kind: 'github', repo: { owner: 'Acme', repo: 'Shop', ref: 'HEAD' } };

  it('conta i problemi e non salva codice, chiavi o nomi di file', async () => {
    const files = new Map([['src/pay.ts', { size: 1, data: new TextEncoder().encode(`const s = '${live()}';`) }]]);
    const web = await engine.check({ name: 'shop', files, tracked: null }, { lang: 'en', offline: true });
    const saved = savedApps.addCheck(await savedApps.match([], repo, 'shop'), web, 5);
    expect(saved.checks).toEqual([{ at: 5, score: web.score, urgent: 1, unsure: 0, total: web.findings.length }]);
    expect(Object.keys(saved).sort()).toEqual(['checks', 'dismissed', 'id', 'keys', 'kind', 'name', 'repo']);
    expect(JSON.stringify(saved)).not.toMatch(/pay\.ts|sk_live|const/);
  });
  it('"non è un problema" corregge l\'ultimo controllo senza aggiungerne uno', () => {
    let p = savedApps.addCheck({ id: 'x', checks: [] }, result(40, finding('a'), finding('b', { needsReview: true })), 1);
    expect(p.checks[0]).toMatchObject({ urgent: 1, unsure: 1, total: 2 });
    p = savedApps.amendLast(p, result(90, finding('a', { dismissed: true }), finding('b', { needsReview: true })));
    expect(p.checks).toEqual([{ at: 1, score: 90, urgent: 0, unsure: 1, total: 1 }]);
    expect(savedApps.lastResult(p)).toEqual({ at: 1, score: 90, findings: [{ key: 'a', dismissed: true }, { key: 'b', dismissed: false }] });
  });
  it('tiene gli ultimi 24 controlli', () => {
    let p = { id: 'x', checks: [] as Array<{ at: number }> };
    for (let i = 0; i < 30; i++) p = savedApps.addCheck(p, result(i), i);
    expect(p.checks).toHaveLength(24);
    expect(p.checks.at(-1)?.at).toBe(29);
  });
  it('riconosce la stessa app: repository, cartella, file e scelta a mano', async () => {
    const handle = (id: number) => ({ id, isSameEntry: async (o: { id: number }) => o.id === id });
    const a = await savedApps.match([], repo, 'shop');
    const b = await savedApps.match([a], { kind: 'handle', handle: handle(1) }, 'shop');
    const c = await savedApps.match([a, b], { kind: 'zip' }, 'shop');
    const list = [a, b, c];
    expect(new Set(list.map((p) => p.id)).size).toBe(3);
    expect(await savedApps.match(list, { kind: 'github', repo: { owner: 'acme', repo: 'shop', ref: 'HEAD' } }, 'altro')).toBe(a);
    expect(await savedApps.match(list, { kind: 'handle', handle: handle(1) }, 'shop')).toBe(b);
    expect((await savedApps.match(list, { kind: 'handle', handle: handle(2) }, 'shop')).checks).toEqual([]);
    expect(await savedApps.match(list, { kind: 'files' }, 'shop')).toBe(c);
    expect(await savedApps.match(list, { kind: 'zip' }, 'shop-main (1)', c.id)).toBe(c);
  });
  it('mette prima chi ha qualcosa di grave', () => {
    const app = (id: string, at: number, urgent: number) => ({ id, checks: [{ at, urgent }] });
    expect(savedApps.sorted([app('ok-vecchia', 1, 0), app('grave', 2, 1), app('ok', 3, 0)]).map((p: { id: string }) => p.id)).toEqual(['grave', 'ok', 'ok-vecchia']);
  });
});

describe('.gitignore senza git', () => {
  it('decide come git check-ignore', () => {
    const files = {
      '.gitignore': '# commento\n*.log\n!keep.log\n/root.txt\nbuild/\ndocs/**/*.pdf\n**/tmp\na?c.ts\n[xy].js\n\\#hash\nsub/dir\n!sub/dir/no.txt\nspazio\\ \n.env*\n!.env.example\n',
      'x.log': '', 'keep.log': '', 'root.txt': '', 'p/root.txt': '', 'build/a': '', 'p/build/b': '', 'docs/a.pdf': '', 'docs/q/w/a.pdf': '', 'p/tmp/z': '', 'abc.ts': '', 'abbc.ts': '',
      'x.js': '', 'z.js': '', '#hash': '', 'sub/dir/no.txt': '', 'p/sub/dir/si.txt': '', '.env': '', '.env.local': '', '.env.example': '', 'p/.gitignore': '!x.log\nlocal\n', 'p/x.log': '', 'p/local': '', 'local': '',
    };
    const p = tempProject(files, { git: true });
    projects.push(p);
    const all = Object.keys(files);
    const git = new Set(execFileSync('git', ['check-ignore', '--no-index', '-z', '--stdin'], { cwd: p.dir, input: all.join('\0') }).toString().split('\0').filter(Boolean));
    const match = gitignoreMatcher(all.map((f) => ({ path: f })), (f) => (files as Record<string, string>)[f] ?? null);
    expect(all.filter(match).sort()).toEqual([...git].sort());
  });
});

function makeZip(files: Record<string, string>, comment = ''): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const packed = deflateRawSync(data);
    const n = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(n.length, 26);
    local.push(head, n, packed);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(packed.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + packed.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...local, dir, end, Buffer.from(comment)]);
}
