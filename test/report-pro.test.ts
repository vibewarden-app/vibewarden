import { describe, expect, it } from 'vitest';
import { allRules } from '../src/core/catalog.ts';
import { makeFinding } from '../src/core/finding.ts';
import { OWASP_CATEGORIES, owaspFor } from '../src/core/owasp.ts';
import { renderHtmlReport } from '../src/pro/html-report.ts';
import { renderBadge } from '../src/report/badge.ts';
import type { ScanResult } from '../src/scan.ts';

const result: ScanResult = {
  projectName: 'app',
  score: 62,
  filesScanned: 4,
  filesSkipped: 0,
  gitHistoryScanned: false,
  durationMs: 1,
  warnings: [],
  findings: [
    makeFinding('SUP001', { file: 'supabase/migrations/1.sql', line: 1, evidence: 'create table notes', details: { table: 'notes' } }),
    makeFinding('DEP001', { file: 'package-lock.json', evidence: 'lodash 4.17.0', details: { package: 'lodash' } }),
  ],
};

describe('OWASP Top 10', () => {
  it('ogni regola del catalogo cade in una categoria OWASP', () => {
    for (const r of allRules()) expect(owaspFor(r.id), r.id).not.toBeNull();
  });

  it('il report Pro mostra la tabella delle categorie e l\'etichetta su ogni problema', () => {
    const html = renderHtmlReport(result, '0.5.0', undefined, { owasp: true });
    expect(html).toContain('OWASP Top 10 (2021)');
    for (const c of OWASP_CATEGORIES) expect(html).toContain(`<strong>${c.code}</strong>`);
    expect(html).toContain('OWASP A01');
    expect(html).toContain('OWASP A06');
  });

  it('se i pacchetti non sono stati controllati la categoria A06 non risulta a posto', () => {
    const offline = { ...result, findings: [], warnings: [{ code: 'offline' as const, message: 'offline' }] };
    const row = (r: typeof result) => /<tr><td><strong>A06.*<\/tr>/.exec(renderHtmlReport(r, '0.5.0', undefined, { owasp: true }))?.[0];
    expect(row(offline)).toContain('non controllata in questa scansione');
    expect(row({ ...offline, warnings: [] })).toContain('nessun problema trovato');
  });

  it('il report gratuito non ha la tabella', () => {
    expect(renderHtmlReport(result, '0.5.0')).not.toContain('<table class="owasp-map"');
  });
});

describe('badge', () => {
  it('mostra punteggio e data, con il colore della fascia', () => {
    const svg = renderBadge(62, new Date('2026-12-23T10:00:00Z'));
    expect(svg).toContain('62/100 · 2026-12-23');
    expect(svg).toContain('#C98A06');
    expect(renderBadge(95, new Date())).toContain('#0F8A5C');
    expect(renderBadge(20, new Date())).toContain('#D93A44');
    expect(svg.startsWith('<svg')).toBe(true);
  });
});
