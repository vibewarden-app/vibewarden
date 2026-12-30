import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { tr } from './i18n';
import { canIgnore, plural, scoreLevel, SEVERITIES, type Report } from './model';
import { severityName, type Item } from './tree';

export interface OverviewState {
  status: 'idle' | 'scanning' | 'done' | 'error';
  error?: string;
  report?: Report;
  selected?: Item;
}

const ALLOWED = new Set(['scan', 'report', 'autoFix', 'scanSite', 'installHook', 'plans', 'copyPrompt', 'askAi', 'ignore', 'back']);

/** Il riquadro in alto: punteggio, dettagli del problema scelto e azioni. */
export class Overview implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private state: OverviewState = { status: 'idle' };
  private readonly onAction: (action: string) => void;

  constructor(onAction: (action: string) => void) {
    this.onAction = onAction;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.webview.onDidReceiveMessage((m: unknown) => {
      const action = typeof m === 'object' && m !== null && 'action' in m ? String(m.action) : '';
      if (action === 'ready') this.post();
      else if (ALLOWED.has(action)) this.onAction(action);
    });
    view.onDidDispose(() => (this.view = undefined));
    view.webview.html = html();
  }

  update(state: OverviewState): void {
    this.state = state;
    this.post();
  }

  private post(): void {
    void this.view?.webview.postMessage(viewModel(this.state));
  }
}

/** Solo testi e numeri: la pagina li mette con textContent, quindi niente dal progetto diventa HTML. */
function viewModel(s: OverviewState): unknown {
  const r = s.report;
  const f = s.selected?.finding;
  const level = r && r.score !== null ? scoreLevel(r.score) : 'good';
  const total = r?.findings.length ?? 0;
  return {
    status: s.status,
    error: s.error,
    scanLabel: s.status === 'scanning' ? tr('Scanning…', 'Analisi in corso…') : r ? tr('Scan again', 'Analizza di nuovo') : tr('Scan project', 'Analizza il progetto'),
    score: r && r.score !== null && {
      value: r.score,
      level,
      label: total === 0 ? tr('All clear', 'Tutto a posto') : { good: tr('Good', 'Buono'), work: tr('Needs work', 'Da migliorare'), risk: tr('At risk', 'A rischio') }[level],
      detail: tr(`${plural(total, 'problem', 'problems')} · ${plural(r.stats.filesScanned, 'file', 'files')}`, `${plural(total, 'problema', 'problemi')} · ${r.stats.filesScanned} file`),
      counts: SEVERITIES.map((x) => ({ severity: x, n: r.summary[x], label: severityName(x).toLowerCase() })).filter((c) => c.n > 0),
      history: r.history.points.slice(-20).map((p) => p.score),
      historyLabel: tr('Score over time', 'Punteggio nel tempo'),
    },
    warnings: r?.warnings.map((w) => w.message) ?? [],
    selected: f && {
      severity: f.severity,
      badge: { critical: tr('critical', 'critico'), high: tr('high', 'alto'), medium: tr('medium', 'medio'), low: tr('low', 'basso') }[f.severity],
      title: f.title,
      where: `${f.file}${f.line ? `:${f.line}` : ''}`,
      review: f.needsReview ? tr('To verify: this one is a clue, not a certainty.', 'Da verificare: è un indizio, non una certezza.') : '',
      commit: f.commit ? tr(`It is in a past commit (${f.commit.slice(0, 7)}): changing the file is not enough, replace the key.`, `Si trova in un vecchio commit (${f.commit.slice(0, 7)}): cambiare il file non basta, sostituisci la chiave.`) : '',
      risk: f.risk,
      prompt: f.fixPrompt,
      canIgnore: Boolean(s.selected?.folder) && canIgnore(f),
    },
    text: {
      back: tr('← Overview', '← Riepilogo'),
      ask: tr('Fix with AI chat', 'Correggi con la chat AI'),
      copy: tr('Copy fix prompt', 'Copia il prompt'),
      ignore: tr('False alarm', 'Falso allarme'),
      showPrompt: tr('See the prompt', 'Vedi il prompt'),
      site: tr('Check published site', 'Controlla il sito pubblicato'),
      hook: tr('Block secrets before each commit', 'Blocca i segreti prima dei commit'),
      report: tr('Create report', 'Crea il report'),
      autoFix: r?.autoFixes.length ? tr(`Apply ${plural(r.autoFixes.length, 'automatic fix', 'automatic fixes')}`, `Applica ${plural(r.autoFixes.length, 'correzione automatica', 'correzioni automatiche')}`) : '',
      proTag: r?.pro.active ? '' : 'Pro',
      plans: r?.pro.active ? r.pro.product : tr('Working for clients? See Pro', 'Lavori per clienti? Scopri Pro'),
    },
  };
}

function html(): string {
  const nonce = randomBytes(16).toString('base64');
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<style nonce="${nonce}">
body { padding: 10px 14px 14px; font-size: var(--vscode-font-size); color: var(--vscode-foreground); }
[hidden] { display: none !important; }
button { font: inherit; border: 1px solid var(--vscode-button-border, transparent); border-radius: 3px; padding: 6px 10px; cursor: pointer; width: 100%; text-align: center;
  color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
button:hover { background: var(--vscode-button-hoverBackground); }
button:disabled { opacity: .6; cursor: default; }
button.second { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground);
  border-color: var(--vscode-button-secondaryBorder, var(--vscode-widget-border, #8886)); }
button.second:hover { background: var(--vscode-button-secondaryHoverBackground); }
button.link { width: auto; padding: 3px 0; border: 0; background: none; color: var(--vscode-textLink-foreground); text-align: left; }
button.link:hover { text-decoration: underline; }
button:focus-visible, summary:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
.stack { display: flex; flex-direction: column; gap: 8px; }
.row { display: flex; align-items: center; gap: 12px; }
.muted { color: var(--vscode-descriptionForeground); }
.ring { width: 58px; height: 58px; flex: none; }
.ring text { fill: var(--vscode-foreground); font-weight: 600; font-size: 17px; }
.track { stroke: var(--vscode-widget-border, var(--vscode-editorWidget-border, #8884)); }
.good { stroke: var(--vscode-charts-green); } .work { stroke: var(--vscode-charts-yellow); } .risk { stroke: var(--vscode-charts-red); }
h2 { font-size: 1.1em; margin: 0; font-weight: 600; overflow-wrap: anywhere; }
p { margin: 0; line-height: 1.45; overflow-wrap: anywhere; }
.chips { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: .92em; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; }
.critical .dot { background: var(--vscode-charts-red); } .high .dot { background: var(--vscode-charts-orange); }
.medium .dot { background: var(--vscode-charts-blue); } .low .dot { background: var(--vscode-descriptionForeground); }
code { font-family: var(--vscode-editor-font-family); font-size: .92em; overflow-wrap: anywhere; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 220px; overflow-y: auto; margin: 6px 0 0; padding: 8px;
  font-family: var(--vscode-editor-font-family); font-size: .9em; background: var(--vscode-textCodeBlock-background); border-radius: 3px; }
summary { cursor: pointer; }
.error { color: var(--vscode-errorForeground); }
.tag { font-size: .8em; margin-left: 6px; padding: 0 5px; border-radius: 3px; border: 1px solid currentColor; opacity: .8; }
hr { border: 0; border-top: 1px solid var(--vscode-widget-border, #8884); width: 100%; margin: 4px 0; }
</style></head><body>
<div id="overview" class="stack">
  <div id="score" class="row" hidden>
    <svg class="ring" viewBox="0 0 58 58" role="img" id="ring"><circle class="track" cx="29" cy="29" r="25" fill="none" stroke-width="5"/>
      <circle id="arc" cx="29" cy="29" r="25" fill="none" stroke-width="5" stroke-linecap="round" transform="rotate(-90 29 29)"/>
      <text id="value" x="29" y="35" text-anchor="middle"></text></svg>
    <div><h2 id="label"></h2><p class="muted" id="detail"></p></div>
  </div>
  <div id="counts" class="chips"></div>
  <div id="history" hidden><p class="muted" id="historyLabel"></p><svg id="spark" width="100%" height="34" viewBox="0 0 200 34" preserveAspectRatio="none" aria-hidden="true"><polyline class="good" fill="none" stroke-width="2" vector-effect="non-scaling-stroke"/></svg></div>
  <p id="error" class="error" role="alert" hidden></p>
  <div id="warnings" class="muted"></div>
  <button id="scan" data-action="scan"></button>
  <button id="autoFix" class="second" data-action="autoFix" hidden></button>
  <div id="more" class="stack" hidden>
    <button id="report" class="second" data-action="report"></button>
    <div><button id="site" class="link" data-action="scanSite"></button><br><button id="hook" class="link" data-action="installHook"></button><br><button id="plans" class="link" data-action="plans"></button></div>
  </div>
</div>
<div id="details" class="stack" hidden>
  <button id="back" class="link" data-action="back"></button>
  <span id="badge"><span class="dot"></span><span id="badgeText"></span></span>
  <h2 id="title"></h2>
  <code id="where" class="muted"></code>
  <p id="risk"></p>
  <p id="commit" hidden></p>
  <p id="review" class="muted" hidden></p>
  <button id="ask" data-action="askAi"></button>
  <button id="copy" class="second" data-action="copyPrompt"></button>
  <details><summary id="showPrompt"></summary><pre id="prompt" tabindex="0"></pre></details>
  <button id="ignore" class="link" data-action="ignore" hidden></button>
</div>
<script nonce="${nonce}">
const api = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);
const text = (id, value) => { $(id).textContent = value || ''; };
const toggle = (id, value) => { text(id, value); $(id).hidden = !value; };
document.addEventListener('click', (e) => { const b = e.target.closest('[data-action]'); if (b) api.postMessage({ action: b.dataset.action }); });
let shown = '';
addEventListener('message', ({ data: m }) => {
  const f = m.selected, s = m.score, t = m.text;
  $('overview').hidden = Boolean(f); $('details').hidden = !f;
  text('scan', m.scanLabel); $('scan').disabled = m.status === 'scanning'; $('scan').classList.toggle('second', Boolean(s));
  $('score').hidden = !s; $('more').hidden = !s; toggle('error', m.error);
  $('counts').replaceChildren(...(s ? s.counts : []).map((c) => { const e = document.createElement('span'); e.className = c.severity; const d = document.createElement('span'); d.className = 'dot'; e.append(d, c.n + ' ' + c.label); return e; }));
  $('warnings').replaceChildren(...m.warnings.map((w) => { const p = document.createElement('p'); p.textContent = w; return p; }));
  if (s) {
    const len = 2 * Math.PI * 25; $('arc').setAttribute('class', s.level);
    $('arc').setAttribute('stroke-dasharray', (len * s.value / 100) + ' ' + len); $('arc').setAttribute('visibility', s.value ? 'visible' : 'hidden');
    text('value', String(s.value)); $('ring').setAttribute('aria-label', s.value + '/100'); text('label', s.label); text('detail', s.detail);
    $('history').hidden = s.history.length < 2; text('historyLabel', s.historyLabel);
    $('spark').firstElementChild.setAttribute('points', s.history.map((v, i) => (i * 200 / Math.max(1, s.history.length - 1)) + ',' + (32 - v * 0.3)).join(' '));
  }
  text('report', t.report); text('site', t.site); text('hook', t.hook); text('plans', t.plans);
  toggle('autoFix', t.autoFix);
  if (t.autoFix && t.proTag) { const e = document.createElement('span'); e.className = 'tag'; e.textContent = t.proTag; $('autoFix').append(e); }
  text('back', t.back); text('ask', t.ask); text('copy', t.copy); text('showPrompt', t.showPrompt);
  if (f) {
    $('badge').className = f.severity; text('badgeText', f.badge); text('title', f.title); text('where', f.where); text('risk', f.risk);
    toggle('commit', f.commit); toggle('review', f.review); text('prompt', f.prompt); toggle('ignore', f.canIgnore ? t.ignore : '');
    const id = f.where + f.title; if (id !== shown) { document.querySelector('details').open = false; scrollTo(0, 0); } shown = id;
  } else shown = '';
});
api.postMessage({ action: 'ready' });
</script></body></html>`;
}
