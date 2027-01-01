import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { envNameFor, planFixes, rlsMigration } from '../src/pro/fix.ts';
import { runScan } from '../src/scan.ts';
import { fake, tempProject, type TempProject } from './helpers.ts';

const projects: TempProject[] = [];
afterEach(() => {
  while (projects.length) projects.pop()?.cleanup();
});

function project(files: Record<string, string>, git = true): TempProject {
  const p = tempProject(files, { git });
  projects.push(p);
  return p;
}

async function plan(p: TempProject) {
  const result = await runScan({ root: p.dir, history: false, offline: true, userAgent: 't' });
  return { result, actions: planFixes(p.dir, result.findings, new Date('2026-12-23T10:00:00Z')) };
}

describe('nome della variabile d\'ambiente', () => {
  it('nasce dal nome a cui il valore è assegnato, senza prefissi pubblici', () => {
    expect(envNameFor('SEC001', 'const anthropicApiKey = ')).toBe('ANTHROPIC_API_KEY');
    expect(envNameFor('SEC002', '  NEXT_PUBLIC_OPENAI_KEY: ')).toBe('OPENAI_KEY');
    expect(envNameFor('SEC003', 'new Stripe(')).toBe('STRIPE_SECRET_KEY');
  });
});

describe('fix', () => {
  it('sposta una chiave da un file TypeScript in .env e protegge .env', async () => {
    const key = fake.anthropic();
    const p = project({ 'src/ai.ts': `import Anthropic from '@anthropic-ai/sdk';\nconst anthropicApiKey = "${key}";\nexport const client = new Anthropic({ apiKey: anthropicApiKey });\n` });
    const { actions } = await plan(p);
    expect(actions).toHaveLength(1);
    actions[0]?.apply();
    const code = readFileSync(path.join(p.dir, 'src/ai.ts'), 'utf8');
    expect(code).toContain('const anthropicApiKey = process.env.ANTHROPIC_API_KEY!;');
    expect(code).not.toContain(key);
    expect(readFileSync(path.join(p.dir, '.env'), 'utf8')).toBe(`ANTHROPIC_API_KEY=${key}\n`);
    expect(readFileSync(path.join(p.dir, '.gitignore'), 'utf8')).toContain('.env\n');
    expect(actions[0]?.afterwards).toMatch(/ruota|rotate/i);

    const after = await plan(p);
    expect(after.result.findings.filter((f) => f.ruleId === 'SEC001')).toEqual([]);
  });

  it('in Python usa os.environ e aggiunge import os', async () => {
    const key = fake.openai();
    const p = project({ 'app/main.py': `from openai import OpenAI\nclient = OpenAI(api_key="${key}")\n` });
    const { actions } = await plan(p);
    actions.find((a) => a.ruleIds.includes('SEC002'))?.apply();
    const code = readFileSync(path.join(p.dir, 'app/main.py'), 'utf8');
    expect(code.startsWith('import os\n')).toBe(true);
    expect(code).toContain('OpenAI(api_key=os.environ["OPENAI_API_KEY"])');
  });

  it('non tocca un segreto dentro una stringa più lunga (serve il giudizio umano)', async () => {
    const p = project({ 'src/db.ts': `const url = "https://api.example.com/?key=${fake.stripeLive()}&x=1";\n` });
    const { actions } = await plan(p);
    expect(actions.filter((a) => a.files.includes('src/db.ts'))).toEqual([]);
  });

  it('toglie .env da git lasciandolo sul disco', async () => {
    const p = project({ '.env': 'APP_NAME=demo\n', 'index.js': 'console.log(1)\n' });
    p.git('add', '-A');
    p.git('commit', '-qm', 'init');
    const { actions } = await plan(p);
    const env = actions.find((a) => a.ruleIds.includes('ENV001'));
    expect(env).toBeDefined();
    env?.apply();
    expect(p.git('ls-files')).not.toContain('.env');
    expect(existsSync(path.join(p.dir, '.env'))).toBe(true);
    expect(readFileSync(path.join(p.dir, '.gitignore'), 'utf8')).toContain('!.env.example');
  });

  it('crea una migrazione nuova per la RLS, senza toccare quelle esistenti', async () => {
    const original = 'create table public.notes (id int, user_id uuid);\n';
    const p = project({ 'supabase/migrations/001_init.sql': original });
    const { actions } = await plan(p);
    const rls = actions.find((a) => a.ruleIds.includes('SUP001'));
    expect(rls?.files).toEqual(['supabase/migrations/20261223100000_vibewarden_enable_rls.sql']);
    rls?.apply();
    expect(readdirSync(path.join(p.dir, 'supabase/migrations')).sort()).toEqual(['001_init.sql', '20261223100000_vibewarden_enable_rls.sql']);
    expect(readFileSync(path.join(p.dir, 'supabase/migrations/001_init.sql'), 'utf8')).toBe(original);
    const after = await plan(p);
    expect(after.result.findings.filter((f) => f.ruleId === 'SUP001')).toEqual([]);
  });

  it('la migrazione spiega che senza policy l\'app non legge più la tabella', () => {
    const sql = rlsMigration(['public.notes']);
    expect(sql).toContain('alter table public.notes enable row level security;');
    expect(sql).toMatch(/senza policy/i);
    expect(sql).toContain('-- create policy');
  });

  it('su un progetto pulito non propone niente', async () => {
    const p = project({ 'index.js': 'console.log("ciao")\n', '.gitignore': '.env\n' });
    expect((await plan(p)).actions).toEqual([]);
  });
});
