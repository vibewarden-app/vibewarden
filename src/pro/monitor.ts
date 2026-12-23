import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tr } from '../core/i18n.ts';
import { findingKey } from '../core/finding.ts';
import { severityLabel, type Finding, type Severity } from '../core/types.ts';
import { asArray, isObject } from '../core/util.ts';
import { countBySeverity } from '../report/json.ts';
import type { ScanResult } from '../scan.ts';

/**
 * Sorveglianza (Pro): in una GitHub Action programmata, tiene UNA issue aperta con i problemi trovati.
 * La crea quando compaiono problemi, la aggiorna (con un commento solo se ce ne sono di nuovi, così
 * arriva la notifica) e la chiude quando sono tutti risolti. Come il commento sulla PR: niente estratti
 * dei segreti, solo titoli e posizioni.
 */

export const ISSUE_LABEL = 'vibewarden';
const MARKER = '<!-- vibewarden-monitor -->';
const KEYS = /<!-- vibewarden-keys: ([0-9a-f,]*) -->/;
const MAX_ROWS = 30;
const TIMEOUT_MS = 15_000;
const REPO = /^[\w.-]+\/[\w.-]+$/;
const ICON: Record<Severity, string> = { critical: '🔴', high: '🟠', medium: '🟡', low: '🔵' };

function cell(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|').replace(/`/g, "'");
}

export function readKeys(body: string): Set<string> {
  const m = KEYS.exec(body);
  return new Set(m?.[1] ? m[1].split(',').filter(Boolean) : []);
}

export function renderIssueBody(result: ScanResult, version: string, previous: Set<string>, date = new Date()): { body: string; newOnes: Finding[] } {
  const keys = result.findings.map(findingKey);
  const newOnes = result.findings.filter((_, i) => !previous.has(keys[i] ?? ''));
  const counts = countBySeverity(result.findings);
  const lines = [
    MARKER,
    `<!-- vibewarden-keys: ${[...new Set(keys)].join(',')} -->`,
    tr(
      `VibeWarden checks this repository on a schedule and keeps this issue up to date. Last check: **${date.toISOString().slice(0, 10)}**, score **${result.score}/100**.`,
      `VibeWarden controlla questo repository a intervalli regolari e tiene aggiornata questa issue. Ultimo controllo: **${date.toISOString().slice(0, 10)}**, punteggio **${result.score}/100**.`,
    ),
    '',
    `**${(Object.keys(counts) as Severity[]).map((s) => `${counts[s]} ${severityLabel(s)}`).join(' · ')}**`,
    '',
    tr('| | Severity | Problem | Where |', '| | Gravità | Problema | Dove |'),
    '|---|---|---|---|',
  ];
  result.findings.slice(0, MAX_ROWS).forEach((f, i) => {
    const isNew = !previous.has(keys[i] ?? '');
    const where = `${f.file}${f.line ? `:${f.line}` : ''}`;
    lines.push(`| ${isNew ? tr('🆕 new', '🆕 nuovo') : ''} | ${ICON[f.severity]} ${severityLabel(f.severity)} | ${cell(f.title)} (\`${f.ruleId}\`) | \`${cell(where)}\` |`);
  });
  if (result.findings.length > MAX_ROWS) lines.push('', tr(`…and ${result.findings.length - MAX_ROWS} more.`, `…e altri ${result.findings.length - MAX_ROWS}.`));
  lines.push(
    '',
    tr(
      '> To fix them run `npx github:vibewarden-app/vibewarden scan` on your computer: `fix-prompts.md` has a prompt ready for Claude Code or Cursor. This issue closes by itself when every problem is gone.',
      '> Per correggerli esegui `npx github:vibewarden-app/vibewarden scan` sul tuo computer: `fix-prompts.md` contiene un prompt pronto per Claude Code o Cursor. Questa issue si chiude da sola quando tutti i problemi sono risolti.',
    ),
    '',
    `<sub>VibeWarden ${version}</sub>`,
  );
  return { body: lines.join('\n'), newOnes };
}

export interface MonitorDeps {
  env?: NodeJS.ProcessEnv;
  fetcher?: typeof fetch;
  now?: Date;
}

/** Crea, aggiorna o chiude l'issue di sorveglianza. Restituisce un messaggio per l'utente. */
export async function syncMonitorIssue(result: ScanResult, version: string, deps: MonitorDeps = {}): Promise<string> {
  const env = deps.env ?? process.env;
  const fetcher = deps.fetcher ?? fetch;
  if (env.GITHUB_ACTIONS !== 'true') return tr('Monitoring issue skipped: it only works inside GitHub Actions.', 'Issue di sorveglianza saltata: funziona solo dentro GitHub Actions.');
  const token = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPOSITORY ?? '';
  if (!token) throw new Error(tr('GITHUB_TOKEN missing', 'GITHUB_TOKEN mancante'));
  if (!REPO.test(repo)) throw new Error(tr('invalid GITHUB_REPOSITORY', 'GITHUB_REPOSITORY non valido'));
  const api = (env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/+$/, '');
  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'content-type': 'application/json',
    'user-agent': 'vibewarden',
  };
  const request = async (url: string, init: RequestInit = {}): Promise<unknown> => {
    const res = await fetcher(url, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) {
      const hint = res.status === 403 ? tr(' (the workflow needs "issues: write" permission)', ' (il workflow ha bisogno del permesso "issues: write")') : '';
      throw new Error(tr(`GitHub answered ${res.status}${hint}`, `GitHub ha risposto ${res.status}${hint}`));
    }
    return res.status === 204 ? null : res.json();
  };

  const open = asArray(await request(`${api}/repos/${repo}/issues?state=open&labels=${ISSUE_LABEL}&per_page=50`));
  const existing = open.find((i) => isObject(i) && typeof i.body === 'string' && i.body.includes(MARKER) && typeof i.number === 'number' && !('pull_request' in i)) as
    | { number: number; body: string }
    | undefined;

  if (result.findings.length === 0) {
    if (!existing) return tr('No problems found: no monitoring issue needed.', 'Nessun problema trovato: nessuna issue di sorveglianza necessaria.');
    await request(`${api}/repos/${repo}/issues/${existing.number}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: tr('✅ Every problem is solved. Closing this issue.', '✅ Tutti i problemi sono risolti. Chiudo questa issue.') }),
    });
    await request(`${api}/repos/${repo}/issues/${existing.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) });
    return tr(`Monitoring issue #${existing.number} closed: every problem is solved.`, `Issue di sorveglianza #${existing.number} chiusa: tutti i problemi sono risolti.`);
  }

  const previous = existing ? readKeys(existing.body) : new Set<string>();
  const { body, newOnes } = renderIssueBody(result, version, previous, deps.now);
  const title = tr(`VibeWarden: ${result.findings.length} security problems to fix`, `VibeWarden: ${result.findings.length} problemi di sicurezza da correggere`);

  if (!existing) {
    const created = await request(`${api}/repos/${repo}/issues`, { method: 'POST', body: JSON.stringify({ title, body, labels: [ISSUE_LABEL] }) });
    const n = isObject(created) && typeof created.number === 'number' ? created.number : '?';
    return tr(`Monitoring issue #${n} opened with ${result.findings.length} problems.`, `Aperta l'issue di sorveglianza #${n} con ${result.findings.length} problemi.`);
  }
  await request(`${api}/repos/${repo}/issues/${existing.number}`, { method: 'PATCH', body: JSON.stringify({ title, body }) });
  if (newOnes.length > 0) {
    const list = newOnes
      .slice(0, 10)
      .map((f) => `- ${ICON[f.severity]} ${cell(f.title)} (\`${f.ruleId}\`) · \`${cell(`${f.file}${f.line ? `:${f.line}` : ''}`)}\``)
      .join('\n');
    await request(`${api}/repos/${repo}/issues/${existing.number}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: `${tr(`🆕 ${newOnes.length} new problems since the last check:`, `🆕 ${newOnes.length} problemi nuovi dall'ultimo controllo:`)}\n\n${list}` }),
    });
    return tr(`Monitoring issue #${existing.number} updated: ${newOnes.length} new problems.`, `Issue di sorveglianza #${existing.number} aggiornata: ${newOnes.length} problemi nuovi.`);
  }
  return tr(`Monitoring issue #${existing.number} updated: nothing new.`, `Issue di sorveglianza #${existing.number} aggiornata: niente di nuovo.`);
}

/** Il workflow che `vibewarden monitor-setup` scrive nel repository dell'utente. */
export function monitorWorkflow(version: string, lang: 'en' | 'it'): string {
  return `# Created by "vibewarden monitor-setup". Every Monday VibeWarden checks this repository and keeps
# one GitHub issue up to date with the security problems it finds (VibeWarden Pro).
# Add your licence key as a repository secret named VIBEWARDEN_LICENSE
# (Settings > Secrets and variables > Actions > New repository secret).
name: VibeWarden weekly check

on:
  schedule:
    - cron: '17 6 * * 1'
  workflow_dispatch:

permissions:
  contents: read
  issues: write

jobs:
  vibewarden:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 25
      - uses: vibewarden-app/vibewarden@v${version}
        with:
          issue: 'true'
          fail-on: none
          lang: ${lang}
          license: \${{ secrets.VIBEWARDEN_LICENSE }}
`;
}

export function writeMonitorWorkflow(dir: string, version: string, lang: 'en' | 'it', force: boolean): string {
  const file = path.join(dir, '.github', 'workflows', 'vibewarden-weekly.yml');
  if (existsSync(file) && !force) {
    throw new Error(tr(`${file} already exists (use --force to overwrite it).`, `${file} esiste già (usa --force per sovrascriverlo).`));
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, monitorWorkflow(version, lang));
  return file;
}
