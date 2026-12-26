import { afterEach, describe, expect, it, vi } from 'vitest';
import { cvss3BaseScore, severityFromScore } from '../src/rules/deps/cvss.ts';
import { compareVersions } from '../src/rules/deps/index.ts';
import { parseBunLock, parsePackageJson, parsePackageLock, parsePnpmLock, parseRequirements, parseYarnLock } from '../src/rules/deps/parsers.ts';
import { runScan } from '../src/scan.ts';
import { tempProject } from './helpers.ts';

const nv = (deps: Array<{ name: string; version: string }>) => deps.map((d) => `${d.name}@${d.version}`).sort();

describe('parser dei lockfile', () => {
  it('package-lock v3 (con alias, link e dipendenze di sviluppo)', () => {
    const lock = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'app' },
        'node_modules/lodash': { version: '4.17.15' },
        'node_modules/a/node_modules/@scope/b': { version: '1.0.0', dev: true },
        'node_modules/alias': { name: 'real-pkg', version: '2.0.0' },
        'node_modules/linked': { link: true },
      },
    });
    const deps = parsePackageLock('package-lock.json', lock);
    expect(nv(deps)).toEqual(['@scope/b@1.0.0', 'lodash@4.17.15', 'real-pkg@2.0.0']);
    expect(deps.find((d) => d.name === '@scope/b')?.dev).toBe(true);
  });
  it('package-lock v1 annidato, versioni non semver ignorate', () => {
    const lock = JSON.stringify({ dependencies: { a: { version: '1.0.0', dependencies: { b: { version: '2.0.0' } } }, c: { version: 'github:x/y' } } });
    expect(nv(parsePackageLock('package-lock.json', lock))).toEqual(['a@1.0.0', 'b@2.0.0']);
  });
  it('JSON non valido non rompe la scansione', () => expect(parsePackageLock('x', '{nope')).toEqual([]));
  it('pnpm-lock v5, v6 e v9', () => {
    const lock = ['lockfileVersion: 9.0', 'importers:', '  .:', '    dependencies: {}', 'packages:', '  /@babel/core/7.0.0:', '    resolution: {}', '  /lodash@4.17.21:', "  'react@18.2.0':", '  next@14.0.0(react@18.2.0):', 'snapshots:', '  ignored@1.0.0:'].join('\n');
    expect(nv(parsePnpmLock('pnpm-lock.yaml', lock))).toEqual(['@babel/core@7.0.0', 'lodash@4.17.21', 'next@14.0.0', 'react@18.2.0']);
  });
  it('yarn.lock v1 e berry', () => {
    const v1 = '"lodash@^4.17.0", lodash@^4.17.21:\n  version "4.17.21"\n\n"@babel/core@^7.0.0":\n  version "7.1.0"\n';
    const berry = '__metadata:\n  version: 6\n\n"lodash@npm:^4.17.21":\n  version: 4.17.21\n';
    expect(nv(parseYarnLock('yarn.lock', v1))).toEqual(['@babel/core@7.1.0', 'lodash@4.17.21']);
    expect(nv(parseYarnLock('yarn.lock', berry))).toEqual(['lodash@4.17.21']);
  });
  it('bun.lock testuale, con pacchetti annidati e senza git o workspace', () => {
    const lock = '{\n  "lockfileVersion": 1,\n  "workspaces": {\n    "": { "name": "app", "dependencies": { "lodash": "^4.17.15", }, },\n  },\n  "packages": {\n    "lodash": ["lodash@4.17.15", "", {}, "sha512-x"],\n    "@scope/b": ["@scope/b@1.0.0", "", {}, "sha512-x"],\n    "a/ms": ["ms@2.0.0", "", {}, "sha512-x"],\n    "g": ["g@github:x/y#abc", {}, "x"],\n    "w": ["w@workspace:packages/w"],\n  }\n}\n';
    expect(nv(parseBunLock('bun.lock', lock))).toEqual(['@scope/b@1.0.0', 'lodash@4.17.15', 'ms@2.0.0']);
  });
  it('package.json: versioni esatte e intervalli scritti da npm, il resto si ignora', () => {
    const deps = parsePackageJson('package.json', JSON.stringify({
      dependencies: { a: '1.2.3', b: '^1.2.3', c: '~1.2.3', d: '^0.2.3', e: '^0.0.3', f: 'latest', g: '*', h: '>=1.0.0', i: 'github:x/y', j: 'workspace:*', k: '1.x', l: 'npm:real@1.0.0' },
      devDependencies: { m: '2.0.0' },
      peerDependencies: { n: '1.0.0' },
    }));
    expect(deps.map((d) => [d.name, d.version, d.range?.below ?? null, d.dev])).toEqual([
      ['a', '1.2.3', null, false], ['b', '1.2.3', '2.0.0', false], ['c', '1.2.3', '1.3.0', false],
      ['d', '0.2.3', '0.3.0', false], ['e', '0.0.3', '0.0.4', false], ['m', '2.0.0', null, true],
    ]);
  });
  it('requirements.txt: solo == è una versione fissa', () => {
    const r = parseRequirements('requirements.txt', 'Django==3.2.0\nrequests\nflask>=2.0  # commento\n-r base.txt\ngit+https://x/y.git\nmy_pkg[extra]==1.0 ; python_version > "3.8"\n');
    expect(nv(r.deps)).toEqual(['django@3.2.0', 'my-pkg@1.0']);
    expect(r.unpinned).toEqual(['requests', 'flask']);
  });
});

describe('CVSS e versioni', () => {
  it.each([
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 9.8],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N', 6.1],
    ['CVSS:3.0/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N', 5.5],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N', 0],
  ])('%s = %d', (vector, score) => expect(cvss3BaseScore(vector)).toBe(score));
  it('vettori non v3 o incompleti', () => {
    expect(cvss3BaseScore('CVSS:4.0/AV:N/AC:L')).toBeNull();
    expect(cvss3BaseScore('CVSS:3.1/AV:N')).toBeNull();
  });
  it('soglie di gravità', () => expect([9.8, 7.5, 5.0, 2.0].map(severityFromScore)).toEqual(['critical', 'high', 'medium', 'low']));
  it('confronto numerico delle versioni', () => {
    expect(compareVersions('1.10.0', '1.9.3')).toBeGreaterThan(0);
    expect(compareVersions('4.17.21', '4.17.21')).toBe(0);
    expect(compareVersions('2.0.0', '10.0.0')).toBeLessThan(0);
  });
});

describe('checkDependencies con OSV simulato', () => {
  afterEach(() => vi.unstubAllGlobals());

  const project = () =>
    tempProject({
      'package.json': '{"name":"x"}',
      'package-lock.json': JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': {},
          'node_modules/lodash': { version: '4.17.15' },
          'node_modules/minimist': { version: '1.2.5', dev: true },
          'node_modules/ms': { version: '2.1.3' },
        },
      }),
    });

  it('vulnerabilità, gravità, versione corretta e dipendenze di sviluppo', async () => {
    const vulns: Record<string, unknown> = {
      'GHSA-lodash': {
        aliases: ['CVE-2020-8203'],
        database_specific: { severity: 'HIGH' },
        affected: [{ package: { name: 'lodash', ecosystem: 'npm' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '4.17.19' }] }] }],
      },
      'GHSA-lodash-2': {
        severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }],
        affected: [{ package: { name: 'lodash', ecosystem: 'npm' }, ranges: [{ events: [{ fixed: '4.17.21' }] }] }],
      },
      'GHSA-minimist': {
        database_specific: { severity: 'CRITICAL' },
        affected: [{ package: { name: 'minimist', ecosystem: 'npm' }, ranges: [{ events: [{ fixed: '1.2.6' }] }] }],
      },
    };
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/querybatch')) {
        const body = JSON.parse(String(init?.body)) as { queries: Array<{ package: { name: string } }> };
        sent.push(String(init?.body));
        const map: Record<string, string[]> = { lodash: ['GHSA-lodash', 'GHSA-lodash-2'], minimist: ['GHSA-minimist'] };
        return Response.json({ results: body.queries.map((q) => ({ vulns: (map[q.package.name] ?? []).map((id) => ({ id })) })) });
      }
      const id = decodeURIComponent(url.split('/').pop() ?? '');
      return Response.json(vulns[id] ?? {});
    });
    const p = project();
    const r = await runScan({ root: p.dir, history: false, offline: false, userAgent: 't', pro: false });
    p.cleanup();
    const deps = r.findings.filter((f) => f.ruleId === 'DEP001');
    const lodash = deps.find((f) => f.details?.package === 'lodash');
    const minimist = deps.find((f) => f.details?.package === 'minimist');
    expect(lodash?.severity).toBe('critical'); // la più grave tra HIGH e CVSS 9.8
    expect(lodash?.details?.fixed).toBe('4.17.21'); // la minima che corregge TUTTE
    expect(lodash?.details?.ids).toContain('CVE-2020-8203');
    expect(minimist?.severity).toBe('high'); // CRITICAL, ma solo sviluppo: un livello in meno
    expect(deps).toHaveLength(2);
    // A OSV arrivano solo nomi e versioni.
    expect(Object.keys(JSON.parse(sent[0] ?? '{}').queries[0])).toEqual(['package', 'version']);
  });

  describe('senza un lockfile leggibile', () => {
    const osv = (fixed: Record<string, string[]>) =>
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (url.endsWith('/querybatch')) {
          const body = JSON.parse(String(init?.body)) as { queries: Array<{ package: { name: string } }> };
          return Response.json({ results: body.queries.map((q) => ({ vulns: fixed[q.package.name] ? [{ id: q.package.name }] : [] })) });
        }
        const name = decodeURIComponent(url.split('/').pop() ?? '');
        return Response.json({ affected: [{ package: { name, ecosystem: 'npm' }, ranges: [{ events: (fixed[name] ?? []).map((f) => ({ fixed: f })) }] }] });
      });
    const scan = async (files: Record<string, string>) => {
      const p = tempProject(files);
      const r = await runScan({ root: p.dir, history: false, offline: false, userAgent: 't', pro: false });
      p.cleanup();
      return r.findings.filter((f) => f.category === 'deps');
    };

    it('una versione esatta vulnerabile in package.json viene segnalata, con la riga', async () => {
      osv({ lodash: ['4.17.21'] });
      const found = await scan({ 'package.json': '{\n  "dependencies": {\n    "lodash": "4.17.15"\n  }\n}\n' });
      expect(found.map((f) => f.ruleId).sort()).toEqual(['DEP001', 'DEP003']);
      const dep = found.find((f) => f.ruleId === 'DEP001');
      expect(dep).toMatchObject({ file: 'package.json', line: 3, details: { version: '4.17.15', fixed: '4.17.21' } });
    });
    it('un intervallo si segnala solo se la correzione ne resta fuori', async () => {
      osv({ inside: ['1.2.9'], outside: ['2.0.0'], both: ['1.5.0', '2.1.0'], unknown: [] });
      const found = await scan({ 'package.json': JSON.stringify({ dependencies: { inside: '^1.2.3', outside: '^1.2.3', both: '^1.2.3', unknown: '^1.2.3' } }) });
      const deps = found.filter((f) => f.ruleId === 'DEP001');
      expect(deps.map((f) => f.details?.package)).toEqual(['outside']);
      expect(deps[0]?.details).toMatchObject({ version: '^1.2.3', fixed: '2.0.0' });
    });
    it('con bun.lockb, che è binario, si legge package.json; con bun.lock si leggono le versioni installate', async () => {
      osv({ lodash: ['4.17.21'] });
      const pkg = '{"dependencies":{"lodash":"4.17.15"}}';
      expect((await scan({ 'package.json': pkg, 'bun.lockb': 'x' })).map((f) => [f.ruleId, f.file])).toEqual([['DEP001', 'package.json']]);
      expect((await scan({ 'package.json': pkg, 'bun.lock': '{\n  "packages": {\n    "lodash": ["lodash@4.17.15", "", {}, "x"],\n  }\n}\n' })).map((f) => [f.ruleId, f.file])).toEqual([['DEP001', 'bun.lock']]);
    });
    it('un lockfile leggibile vale più di package.json', async () => {
      osv({ lodash: ['4.17.21'] });
      const found = await scan({ 'package.json': '{"dependencies":{"lodash":"4.17.15"}}', 'package-lock.json': '{"packages":{"node_modules/lodash":{"version":"4.17.15"}}}' });
      expect(found.map((f) => f.file)).toEqual(['package-lock.json']);
    });
  });

  it('OSV irraggiungibile: avviso, la scansione continua', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('getaddrinfo ENOTFOUND api.osv.dev');
    });
    const p = project();
    const r = await runScan({ root: p.dir, history: false, offline: false, userAgent: 't', pro: false });
    p.cleanup();
    expect(r.warnings.some((w) => w.code === 'osv-unavailable')).toBe(true);
  });

  it('--offline: nessuna chiamata di rete', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const p = project();
    const r = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't', pro: false });
    p.cleanup();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.warnings.some((w) => w.code === 'offline')).toBe(true);
  });

  it('DEP003 solo se nessun lockfile nelle cartelle superiori (monorepo)', async () => {
    const p = tempProject({
      'package.json': '{}',
      'package-lock.json': '{"lockfileVersion":3,"packages":{}}',
      'packages/web/package.json': '{}',
      'other/package.json': '{}',
    });
    const r = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't', pro: false });
    p.cleanup();
    expect(r.findings.filter((f) => f.ruleId === 'DEP003')).toEqual([]);
    const q = tempProject({ 'package.json': '{}' });
    const s = await runScan({ root: q.dir, history: false, offline: true, userAgent: 't', pro: false });
    q.cleanup();
    expect(s.findings.map((f) => f.ruleId)).toEqual(['DEP003']);
  });
});
