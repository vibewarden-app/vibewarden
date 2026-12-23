import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findingKey, makeFinding } from '../src/core/finding.ts';
import { monitorWorkflow, readKeys, renderIssueBody, syncMonitorIssue, writeMonitorWorkflow } from '../src/pro/monitor.ts';
import type { ScanResult } from '../src/scan.ts';

const secret = makeFinding('SEC001', {
  file: 'src/a.ts',
  line: 2,
  evidence: 'apiKey: "sk-ant-…a3F9"',
  secret: { type: 'Anthropic API key', masked: 'sk-ant-…a3F9', fingerprint: 'f1' },
});
const env = makeFinding('ENV002', { file: '.env', evidence: '.env non è in .gitignore' });

function result(findings = [secret, env]): ScanResult {
  return { projectName: 'app', score: 40, filesScanned: 3, filesSkipped: 0, gitHistoryScanned: false, durationMs: 1, warnings: [], findings };
}

const ghEnv = { GITHUB_ACTIONS: 'true', GITHUB_TOKEN: 'ghs_token_di_test', GITHUB_REPOSITORY: 'me/app' };

function github(openIssues: Array<{ number: number; body: string }>) {
  const calls: Array<{ call: string; body?: unknown }> = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    calls.push({ call: `${init?.method ?? 'GET'} ${url.replace('https://api.github.com', '')}`, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (!init?.method) return Response.json(openIssues);
    return Response.json({ number: 9 }, { status: init.method === 'POST' ? 201 : 200 });
  }) as typeof fetch;
  return { calls, fetcher };
}

describe('issue di sorveglianza', () => {
  it('la stessa regola nello stesso file ha la stessa identità anche se la riga cambia', () => {
    expect(findingKey({ ...secret, line: 40 })).toBe(findingKey(secret));
    expect(findingKey(env)).not.toBe(findingKey(secret));
  });

  it('segna come nuovi solo i problemi che non c\'erano, senza estratti dei segreti', () => {
    const { body, newOnes } = renderIssueBody(result(), '0.5.0', new Set([findingKey(env)]));
    expect(newOnes.map((f) => f.ruleId)).toEqual(['SEC001']);
    expect(body).not.toContain('a3F9');
    expect(readKeys(body)).toEqual(new Set([findingKey(secret), findingKey(env)]));
  });

  it('la prima volta apre una issue con l\'etichetta vibewarden', async () => {
    const gh = github([]);
    expect(await syncMonitorIssue(result(), '0.5.0', { env: ghEnv, fetcher: gh.fetcher })).toContain('#9');
    expect(gh.calls.at(-1)?.call).toBe('POST /repos/me/app/issues');
    expect(gh.calls.at(-1)?.body).toMatchObject({ labels: ['vibewarden'] });
  });

  it('se ci sono problemi nuovi aggiorna la issue e scrive un commento (che fa arrivare la notifica)', async () => {
    const old = renderIssueBody(result([env]), '0.5.0', new Set()).body;
    const gh = github([{ number: 5, body: old }]);
    await syncMonitorIssue(result(), '0.5.0', { env: ghEnv, fetcher: gh.fetcher });
    expect(gh.calls.map((c) => c.call)).toEqual(['GET /repos/me/app/issues?state=open&labels=vibewarden&per_page=50', 'PATCH /repos/me/app/issues/5', 'POST /repos/me/app/issues/5/comments']);
  });

  it('se non c\'è niente di nuovo aggiorna senza commentare', async () => {
    const old = renderIssueBody(result(), '0.5.0', new Set()).body;
    const gh = github([{ number: 5, body: old }]);
    await syncMonitorIssue(result(), '0.5.0', { env: ghEnv, fetcher: gh.fetcher });
    expect(gh.calls.map((c) => c.call).at(-1)).toBe('PATCH /repos/me/app/issues/5');
    expect(gh.calls).toHaveLength(2);
  });

  it('quando è tutto risolto commenta e chiude la issue', async () => {
    const old = renderIssueBody(result(), '0.5.0', new Set()).body;
    const gh = github([{ number: 5, body: old }]);
    expect(await syncMonitorIssue(result([]), '0.5.0', { env: ghEnv, fetcher: gh.fetcher })).toContain('#5');
    expect(gh.calls.at(-1)).toMatchObject({ call: 'PATCH /repos/me/app/issues/5', body: { state: 'closed' } });
  });

  it('fuori da GitHub Actions non fa nessuna chiamata', async () => {
    const gh = github([]);
    await syncMonitorIssue(result(), '0.5.0', { env: {}, fetcher: gh.fetcher });
    expect(gh.calls).toHaveLength(0);
  });
});

describe('monitor-setup', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'vibewarden-monitor-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('scrive un workflow settimanale con permesso sulle issue e la chiave da un secret', () => {
    const file = writeMonitorWorkflow(dir, '0.5.0', 'it', false);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain("cron: '17 6 * * 1'");
    expect(text).toContain('issues: write');
    expect(text).toContain('vibewarden-app/vibewarden@v0.5.0');
    expect(text).toContain('${{ secrets.VIBEWARDEN_LICENSE }}');
    expect(text).toContain('lang: it');
    expect(() => writeMonitorWorkflow(dir, '0.5.0', 'it', false)).toThrow();
    expect(() => writeMonitorWorkflow(dir, '0.5.0', 'en', true)).not.toThrow();
    expect(monitorWorkflow('0.5.0', 'en')).toContain('lang: en');
  });
});
