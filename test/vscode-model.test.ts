import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { affectsScan, canIgnore, cleanError, cursorPromptLink, escapeMarkdown, groupBySeverity, ignoreComment, newlyIntroduced, normalizeUrl, parseReport, type Finding } from '../vscode/src/model.ts';

const finding = (over: Partial<Finding> = {}): Finding => ({
  key: 'a', ruleId: 'SEC001', severity: 'critical', title: 't', risk: 'r', needsReview: false, file: 'src/a.ts', line: 3, evidence: 'e', fixPrompt: 'p', ...over,
});
const json = (name: string) => JSON.parse(readFileSync(new URL(`../vscode/${name}`, import.meta.url), 'utf8'));

describe('estensione: logica', () => {
  it('avvisa solo per i problemi gravi, nuovi e certi, mai alla prima scansione', () => {
    const old = finding();
    const fresh = finding({ key: 'b' });
    expect(newlyIntroduced(undefined, [fresh])).toEqual([]);
    expect(newlyIntroduced([old], [old, fresh])).toEqual([fresh]);
    expect(newlyIntroduced([old], [finding({ key: 'c', severity: 'medium' }), finding({ key: 'd', needsReview: true }), finding({ key: 'e', commit: 'abc' })])).toEqual([]);
  });

  it('il commento per ignorare è quello giusto per ogni file, e non rompe i JSON', () => {
    expect(ignoreComment('src/a.tsx', 'SEC001')).toBeNull(); // dentro il JSX "//" diventerebbe testo della pagina
    expect(ignoreComment('src/a.ts', 'SEC001')).toBe('// vibewarden-ignore SEC001');
    expect(ignoreComment('.env.production', 'ENV001')).toBe('# vibewarden-ignore ENV001');
    expect(ignoreComment('supabase/migrations/1.sql', 'SUP001')).toBe('-- vibewarden-ignore SUP001');
    expect(ignoreComment('firebase.json', 'FIR001')).toBeNull();
    expect(canIgnore(finding({ line: undefined }))).toBe(false);
    expect(canIgnore(finding({ commit: 'abc' }))).toBe(false);
    expect(canIgnore(finding())).toBe(true);
  });

  it('i file generati e i nostri report non fanno ripartire la scansione', () => {
    expect(affectsScan('src/app.ts')).toBe(true);
    expect(affectsScan('node_modules/x/index.js')).toBe(false);
    expect(affectsScan('vibewarden-report.html')).toBe(false);
  });

  it('il link per Cursor conserva il prompt intero e rispetta il limite', () => {
    const prompt = 'Fix `a=1&b=2` # now\nè 100%';
    expect(new URL(cursorPromptLink(prompt) ?? '').searchParams.get('text')).toBe(prompt);
    expect(cursorPromptLink('è'.repeat(9000))).toBeNull();
    // Cursor rifiuta questi testi nei link e aprirebbe una chat vuota.
    for (const refused of ['Aggiungi `.env` a .gitignore', 'usa process.env.STRIPE_KEY', 'a leaked secret']) expect(cursorPromptLink(refused)).toBeNull();
  });

  it('accetta solo indirizzi https', () => {
    expect(normalizeUrl('my-app.com')).toBe('https://my-app.com/');
    for (const bad of ['http://my-app.com', 'file:///etc/passwd', 'ciao', '']) expect(normalizeUrl(bad)).toBeNull();
  });

  it('ordina per gravità, rifiuta un output inatteso, non lascia passare markdown', () => {
    expect(groupBySeverity([finding({ severity: 'low' }), finding()]).map(([s]) => s)).toEqual(['critical', 'low']);
    expect(() => parseReport('{}')).toThrow();
    expect(cleanError('Error: no key.\nRun "vibewarden help" to see the options.\n')).toBe('no key.');
    expect(escapeMarkdown('[x](command:evil)')).toBe('\\[x\\]\\(command:evil\\)');
  });
});

describe('estensione: pacchetto', () => {
  const pkg = json('package.json');
  it('ogni testo esiste nelle due lingue e viene usato', () => {
    const used = [...new Set([...JSON.stringify(pkg).matchAll(/%([\w.]+)%/g)].map((m) => m[1]))].sort();
    expect(Object.keys(json('package.nls.json')).sort()).toEqual(used);
    expect(Object.keys(json('package.nls.it.json')).sort()).toEqual(used);
  });
  it('ha la stessa versione dello scanner che contiene', () => {
    expect(pkg.version).toBe(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  });
});
