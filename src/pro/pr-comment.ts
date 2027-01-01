import { tr } from '../core/i18n.ts';
import { readFileSync } from 'node:fs';
import { severityLabel, type Finding, type Severity } from '../core/types.ts';
import { asArray, isObject } from '../core/util.ts';
import { countBySeverity } from '../report/json.ts';
import type { ScanResult } from '../scan.ts';

const MARKER = '<!-- vibewarden-report -->';
const MAX_ROWS = 20;
const MAX_PAGES = 5;
const TIMEOUT_MS = 15_000;
const REPO = /^[\w.-]+\/[\w.-]+$/;
const ICON: Record<Severity, string> = { critical: '🔴', high: '🟠', medium: '🟡', low: '🔵' };

/**
 * Riepilogo per la PR. Volutamente SENZA estratti né anteprime dei segreti: nei repository pubblici
 * il commento è visibile a tutti. Solo titoli e posizioni.
 */
export function renderPrComment(result: ScanResult, version: string, introduced?: Finding[]): string {
  const counts = countBySeverity(result.findings);
  const verdict = result.score >= 80 ? tr('good', 'buono') : result.score >= 50 ? tr('needs work', 'da migliorare') : tr('at risk', 'a rischio');
  const lines = [
    MARKER,
    result.noCode ? tr('## 🛡️ VibeWarden: no code to check', '## 🛡️ VibeWarden: nessun codice da controllare') : `## 🛡️ VibeWarden: ${result.score}/100 (${verdict})`,
    '',
    `**${(Object.keys(counts) as Severity[]).map((s) => `${counts[s]} ${severityLabel(s)}`).join(' · ')}** ${tr(`in ${result.filesScanned} files scanned.`, `su ${result.filesScanned} file analizzati.`)}`,
    '',
  ];
  // Pro: quali problemi arrivano proprio da questa PR (righe aggiunte), separati da quelli già presenti.
  if (introduced) {
    if (introduced.length === 0) {
      lines.push(tr('✅ **This pull request adds no new problems.**', '✅ **Questa pull request non aggiunge problemi nuovi.**'), '');
    } else {
      lines.push(tr(`### 🆕 Added by this pull request: ${introduced.length}`, `### 🆕 Aggiunti da questa pull request: ${introduced.length}`), '');
      for (const f of introduced.slice(0, MAX_ROWS)) {
        lines.push(`- ${ICON[f.severity]} ${cell(f.title)} (\`${f.ruleId}\`) · \`${cell(`${f.file}${f.line ? `:${f.line}` : ''}`)}\``);
      }
      lines.push('', tr('### Everything found in the repository', '### Tutto ciò che è stato trovato nel repository'), '');
    }
  }
  if (result.noCode) {
    lines.push(...result.warnings.filter((w) => w.code === 'no-code').map((w) => w.message));
  } else if (result.findings.length === 0) {
    lines.push(tr('No problems found by the checks that ran. ✅', 'Nessun problema trovato dai controlli eseguiti. ✅'));
  } else {
    lines.push(tr('| Severity | Problem | Where |', '| Gravità | Problema | Dove |'), '|---|---|---|');
    for (const f of result.findings.slice(0, MAX_ROWS)) {
      const where = `${f.file}${f.line ? `:${f.line}` : ''}`;
      lines.push(
        `| ${ICON[f.severity]} ${severityLabel(f.severity)} | ${cell(f.title)}${f.needsReview ? tr(' _(to verify)_', ' _(da verificare)_') : ''} (\`${f.ruleId}\`) | \`${cell(where)}\` |`,
      );
    }
    if (result.findings.length > MAX_ROWS) lines.push('', tr(`…and ${result.findings.length - MAX_ROWS} more problems.`, `…e altri ${result.findings.length - MAX_ROWS} problemi.`));
    lines.push(
      '',
      tr(
        '> To fix them run `npx github:vibewarden-app/vibewarden scan` on your computer: `fix-prompts.md` contains a prompt ready to paste into Claude Code or Cursor.',
        '> Per correggerli esegui `npx github:vibewarden-app/vibewarden scan` sul tuo computer: `fix-prompts.md` contiene un prompt pronto da incollare in Claude Code o Cursor.',
      ),
    );
  }
  lines.push('', `<sub>VibeWarden ${version} · ${tr('the scan ran in this repository\'s runner.', 'la scansione è avvenuta nel runner di questo repository.')}</sub>`);
  return lines.join('\n');
}

export interface PrCommentDeps {
  env?: NodeJS.ProcessEnv;
  fetcher?: typeof fetch;
}

/** Crea o aggiorna (un solo commento per PR) il riepilogo. Restituisce un messaggio per l'utente. */
export async function postPrComment(body: string, deps: PrCommentDeps = {}): Promise<string> {
  const env = deps.env ?? process.env;
  const fetcher = deps.fetcher ?? fetch;
  if (env.GITHUB_ACTIONS !== 'true') return tr('Pull request comment skipped: it only works inside GitHub Actions.', 'Commento sulla PR saltato: funziona solo dentro GitHub Actions.');
  const token = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPOSITORY ?? '';
  if (!token) throw new Error(tr('GITHUB_TOKEN missing', 'GITHUB_TOKEN mancante'));
  if (!REPO.test(repo)) throw new Error(tr('invalid GITHUB_REPOSITORY', 'GITHUB_REPOSITORY non valido'));
  const number = pullRequestNumber(env.GITHUB_EVENT_PATH);
  if (number === null) return tr('Not a pull request: no comment to post.', 'Non è una pull request: nessun commento da pubblicare.');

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
      const hint =
        res.status === 403
          ? tr(
              ' (it needs the "pull-requests: write" permission; PRs from forks get a read-only token)',
              ' (servono i permessi "pull-requests: write"; le PR da fork hanno un token in sola lettura)',
            )
          : '';
      throw new Error(tr(`GitHub answered ${res.status}${hint}`, `GitHub ha risposto ${res.status}${hint}`));
    }
    return res.status === 204 ? null : res.json();
  };

  let existing: number | null = null;
  for (let page = 1; page <= MAX_PAGES && existing === null; page++) {
    const list = asArray(await request(`${api}/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`));
    for (const c of list) {
      if (isObject(c) && typeof c.body === 'string' && c.body.includes(MARKER) && typeof c.id === 'number') existing = c.id;
    }
    if (list.length < 100) break;
  }
  const payload = JSON.stringify({ body });
  if (existing !== null) {
    await request(`${api}/repos/${repo}/issues/comments/${existing}`, { method: 'PATCH', body: payload });
    return tr(`VibeWarden comment updated on PR #${number}.`, `Commento VibeWarden aggiornato sulla PR #${number}.`);
  }
  await request(`${api}/repos/${repo}/issues/${number}/comments`, { method: 'POST', body: payload });
  return tr(`VibeWarden comment posted on PR #${number}.`, `Commento VibeWarden pubblicato sulla PR #${number}.`);
}

function pullRequestNumber(eventPath: string | undefined): number | null {
  if (!eventPath) return null;
  try {
    const event: unknown = JSON.parse(readFileSync(eventPath, 'utf8'));
    if (isObject(event) && isObject(event.pull_request) && typeof event.pull_request.number === 'number') {
      return event.pull_request.number;
    }
  } catch {
    // evento illeggibile: nessun commento
  }
  return null;
}

/** Testo sicuro per una cella di tabella Markdown. */
function cell(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|').replace(/`/g, "'");
}
