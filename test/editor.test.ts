import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryOsv } from '../src/rules/deps/osv.ts';
import { fake } from './helpers.ts';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/cli.ts');
const FAKE_KEY = fake.stripeLive();

let dir: string;
let config: string;

const cli = (...args: string[]) =>
  spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, VIBEWARDEN_CONFIG_DIR: config, VIBEWARDEN_LANG: 'en', CI: '' } });
const editorScan = () => {
  const r = cli('scan', dir, '--editor', '--offline');
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
  return JSON.parse(r.stdout);
};
/** Licenza valida in cache: basta per provare le funzioni Pro senza rete. */
const makePro = () =>
  writeFileSync(
    path.join(config, 'license.json'),
    JSON.stringify({ key: '38b1460a-5104-4067-a91d-77b872934d51', instanceId: '1', instanceName: 'test', productName: 'VibeWarden Pro', validatedAt: new Date().toISOString(), expiresAt: null }),
  );

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'vw-editor-'));
  config = mkdtempSync(path.join(os.tmpdir(), 'vw-config-'));
  writeFileSync(path.join(dir, 'pay.js'), `const stripe = "${FAKE_KEY}";\n`);
  writeFileSync(path.join(dir, '.env'), 'NAME=demo\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(config, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('scan --editor', () => {
  it('dà un prompt per ogni problema, senza mai il segreto intero e senza file nel progetto', () => {
    const before = readdirSync(dir);
    const r = cli('scan', dir, '--editor', '--offline');
    expect(r.stdout).not.toContain(FAKE_KEY);
    const report = JSON.parse(r.stdout);
    const stripe = report.findings.find((f: { ruleId: string }) => f.ruleId === 'SEC003');
    expect(stripe).toMatchObject({ file: 'pay.js', line: 1, severity: 'critical' });
    expect(stripe.key).toMatch(/^[0-9a-f]{12}$/);
    expect(report.findings.every((f: { fixPrompt: string }) => f.fixPrompt.length > 100)).toBe(true);
    expect(readdirSync(dir)).toEqual(before);
  });

  it('nella versione gratuita dice quante scansioni ci sono, i punteggi solo con Pro', () => {
    expect(editorScan()).toMatchObject({ pro: { active: false }, history: { count: 1, points: [] } });
    makePro();
    const report = editorScan();
    expect(report.pro).toEqual({ active: true, product: 'VibeWarden Pro' });
    expect(report.history.points).toEqual([{ date: expect.any(String), score: report.score }]);
  });

  it('due scansioni uguali fanno una sola voce di storico', () => {
    editorScan();
    expect(editorScan().history.count).toBe(1);
    writeFileSync(path.join(dir, 'pay.js'), 'const stripe = process.env.STRIPE;\n');
    expect(editorScan().history.count).toBe(2);
  });
});

describe('fix --only', () => {
  it('applica solo la correzione scelta, e solo con Pro', () => {
    const fixes = editorScan().autoFixes as { id: string; ruleIds: string[] }[];
    const secret = fixes.find((f) => f.ruleIds.includes('SEC003'));
    expect(secret).toBeDefined();
    const id = secret?.id ?? '';

    expect(cli('fix', dir, '--yes', '--only', id).stdout).toContain('Pro feature');
    expect(readFileSync(path.join(dir, 'pay.js'), 'utf8')).toContain(FAKE_KEY);

    makePro();
    cli('fix', dir, '--yes', '--only', 'nessuna');
    expect(readFileSync(path.join(dir, 'pay.js'), 'utf8')).toContain(FAKE_KEY);

    expect(cli('fix', dir, '--yes', '--only', id).stdout).toContain('Applied 1 of 1');
    expect(readFileSync(path.join(dir, 'pay.js'), 'utf8')).toBe('const stripe = process.env.STRIPE;\n');
  });
});

describe('cache di OSV per l\'editor', () => {
  const dep = { ecosystem: 'npm', name: 'left-pad', version: '1.0.0' } as Parameters<typeof queryOsv>[0][number];
  it('con VIBEWARDEN_CACHE_DIR la seconda scansione non usa la rete; senza, sì', async () => {
    const fetcher = vi.fn(async () => new Response('{"results":[{}]}'));
    vi.stubGlobal('fetch', fetcher);
    await queryOsv([dep], 'test');
    await queryOsv([dep], 'test');
    expect(fetcher).toHaveBeenCalledTimes(2);
    vi.stubEnv('VIBEWARDEN_CACHE_DIR', path.join(config, 'osv'));
    await queryOsv([dep], 'test');
    await queryOsv([dep], 'test');
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(existsSync(path.join(config, 'osv'))).toBe(true);
    await queryOsv([{ ...dep, version: '1.0.1' }], 'test');
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
});
