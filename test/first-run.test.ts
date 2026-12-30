import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderPrComment } from '../src/pro/pr-comment.ts';
import { runScan } from '../src/scan.ts';
import { fake } from './helpers.ts';

// Cosa vede chi usa VibeWarden per la prima volta, anche se lo lancia nel posto sbagliato.

const CLI = path.resolve('src/cli.ts');
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'vw-first-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[] = [], env: Record<string, string> = {}): string {
  try {
    return execFileSync(process.execPath, [CLI, 'scan', dir, '--offline', '--no-color', ...args], {
      encoding: 'utf8',
      env: { ...process.env, CI: '', VIBEWARDEN_HOME: path.join(dir, '..', `${path.basename(dir)}-home`), VIBEWARDEN_LANG: 'en', LANG: 'en_US.UTF-8', ...env },
    });
  } catch (err) {
    return (err as { stdout: string }).stdout;
  }
}
const scan = () => runScan({ root: dir, history: false, offline: true, userAgent: 'test' });

describe('cartella senza codice', () => {
  it('una cartella vuota non prende un punteggio', () => {
    const out = run();
    expect(out).toContain('No score');
    expect(out).toContain('cd my-app');
    expect(out).not.toMatch(/\/100|No problems found/);
    expect(existsSync(path.join(dir, 'fix-prompts.md'))).toBe(false);
  });

  it('nemmeno una cartella di documenti e foto', async () => {
    writeFileSync(path.join(dir, 'notes.txt'), 'hello');
    writeFileSync(path.join(dir, 'README.md'), '# hi');
    writeFileSync(path.join(dir, 'photo.jpg'), 'x');
    const result = await scan();
    expect(result.noCode).toBe(true);
    expect(result.warnings.map((w) => w.code)).toContain('no-code');
    expect(renderPrComment(result, '0.0.0')).not.toMatch(/\/100|✅/);
  });

  it('nel JSON il punteggio è null, e badge e report HTML non si creano', () => {
    const json = JSON.parse(run(['--json', '--badge', '--html'])) as { score: number | null };
    expect(json.score).toBeNull();
    expect(existsSync(path.join(dir, 'vibewarden-badge.svg'))).toBe(false);
    expect(existsSync(path.join(dir, 'vibewarden-report.html'))).toBe(false);
  });

  it.each(['index.html', 'src/app.tsx', 'main.py', 'supabase/migrations/1.sql', 'firestore.rules', 'package.json', '.env', 'Dockerfile', 'requirements.txt'])(
    'un progetto con %s ha il suo punteggio',
    async (file) => {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), file === 'package.json' ? '{}' : '\n');
      expect((await scan()).noCode).toBeUndefined();
    },
  );

  it('un segreto in un file di testo si segnala lo stesso, con il punteggio', async () => {
    writeFileSync(path.join(dir, 'notes.txt'), `OPENAI_API_KEY=${fake.openai()}\n`);
    const result = await scan();
    expect(result.findings.length).toBeGreaterThan(0);
    expect(result.noCode).toBeUndefined();
  });
});

describe('cosa fare dopo', () => {
  it('con dei problemi spiega i tre passi e ripete il punteggio in fondo', () => {
    mkdirSync(path.join(dir, 'supabase/migrations'), { recursive: true });
    writeFileSync(path.join(dir, 'supabase/migrations/1_init.sql'), 'create table public.bookings (id uuid);\n');
    const out = run();
    expect(out).toContain('What to do now');
    expect(out).toContain('fix-prompts.md');
    expect(out).toMatch(/Summary: .*score \d+\/100/);
    expect(readFileSync(path.join(dir, 'fix-prompts.md'), 'utf8')).toContain('SUP001');
    // In CI nessuno incolla prompt: resta la riga breve.
    expect(run([], { CI: 'true' })).not.toContain('What to do now');
  });
});
