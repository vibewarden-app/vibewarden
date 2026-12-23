import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findingKey, makeFinding } from '../src/core/finding.ts';
import { addedLinesSince, appendHistory, compare, entryFor, historyFile, introducedBy, loadHistory, parseAddedLines, renderComparison, renderHistory } from '../src/pro/history.ts';
import { renderPrComment } from '../src/pro/pr-comment.ts';
import type { ScanResult } from '../src/scan.ts';
import { tempProject } from './helpers.ts';

const config = mkdtempSync(path.join(os.tmpdir(), 'vibewarden-config-'));
afterAll(() => rmSync(config, { recursive: true, force: true }));
const env = { VIBEWARDEN_CONFIG_DIR: config };

const a = makeFinding('ENV002', { file: '.env', evidence: '.env non è in .gitignore' });
const b = makeFinding('DBG002', { file: 'debug.log', evidence: 'debug.log' });
const c = makeFinding('SEC015', { file: 'src/a.ts', line: 3, evidence: 'token: "…"', secret: { type: 'x', masked: '…', fingerprint: 'fp' } });

function result(findings: ScanResult['findings'], score: number): ScanResult {
  return { projectName: 'app', score, findings, warnings: [], filesScanned: 1, filesSkipped: 0, gitHistoryScanned: false, durationMs: 1 };
}

describe('storico', () => {
  it('sta fuori dal progetto, nella cartella delle impostazioni', () => {
    expect(historyFile('/progetti/app', env).startsWith(config)).toBe(true);
    expect(historyFile('/progetti/app', env)).not.toBe(historyFile('/progetti/altra', env));
  });

  it('confronta con la scansione precedente: punteggio, risolti, nuovi', () => {
    const root = '/progetti/confronto';
    appendHistory(root, { ...entryFor(result([a, b], 60), root, new Date('2026-12-20T09:00:00Z')), commit: undefined }, env);
    const prev = loadHistory(root, env).at(-1);
    const cmp = compare(prev, result([b, c], 75));
    expect(cmp?.fixed).toBe(1);
    expect(cmp?.newFindings.map((f) => f.ruleId)).toEqual(['SEC015']);
    const text = renderComparison(cmp!, 75).join('\n');
    expect(text).toContain('60 → 75');
    expect(text).toContain('2026-12-20');
  });

  it('non salva segreti: solo punteggi, conteggi e impronte', () => {
    const root = '/progetti/privacy';
    appendHistory(root, entryFor(result([c], 70), root), env);
    const saved = JSON.stringify(loadHistory(root, env));
    expect(saved).toContain(findingKey(c));
    expect(saved).not.toContain('token');
  });

  it('tiene al massimo 60 voci e le mostra in tabella', () => {
    const root = '/progetti/tante';
    for (let i = 0; i < 65; i++) appendHistory(root, { date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z`, score: i, counts: { critical: 0, high: 0, medium: 0, low: 0 }, keys: [] }, env);
    expect(loadHistory(root, env)).toHaveLength(60);
    expect(renderHistory(loadHistory(root, env))).toContain('50 → 64');
  });
});

describe('problemi aggiunti da una pull request', () => {
  it('legge le righe aggiunte da git diff -U0', () => {
    const diff = ['diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,0 +2,2 @@', '+x', '+y', '@@ -10 +12 @@', '-a', '+b', '--- /dev/null', '+++ b/.env', '@@ -0,0 +1 @@', '+A=1'].join('\n');
    const added = parseAddedLines(diff);
    expect([...(added.get('src/a.ts') ?? [])]).toEqual([2, 3, 12]);
    expect(introducedBy([a, c], added).map((f) => f.ruleId)).toEqual(['ENV002', 'SEC015']);
  });

  it('con un repository vero trova le righe aggiunte rispetto al branch di base', () => {
    const p = tempProject({ 'src/a.ts': 'const x = 1;\n' }, { git: true });
    try {
      p.git('add', '-A');
      p.git('commit', '-qm', 'base');
      p.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
      p.git('checkout', '-qb', 'feature');
      p.write('src/a.ts', 'const x = 1;\nconst token = "abc";\n');
      p.git('commit', '-qam', 'feature');
      expect([...(addedLinesSince(p.dir, 'main')?.get('src/a.ts') ?? [])]).toEqual([2]);
      expect(addedLinesSince(p.dir, 'main; rm -rf /')).toBeNull();
    } finally {
      p.cleanup();
    }
  });

  it('il commento separa i problemi della PR da quelli già presenti', () => {
    const body = renderPrComment(result([a, c], 50), '0.5.0', [c]);
    expect(body).toContain('Aggiunti da questa pull request: 1');
    expect(renderPrComment(result([a], 50), '0.5.0', [])).toContain('non aggiunge problemi nuovi');
    expect(renderPrComment(result([a], 50), '0.5.0')).not.toContain('pull request:');
  });
});
