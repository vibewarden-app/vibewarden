import { OWASP_CATEGORIES, owaspFor, owaspName } from '../core/owasp.ts';
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getLang, tr } from '../core/i18n.ts';
import { severityLabel, type Finding, type Severity } from '../core/types.ts';
import { HOMEPAGE } from '../core/util.ts';
import { renderPrompt } from '../report/fix-prompts.ts';
import { countBySeverity } from '../report/json.ts';
import type { ScanResult } from '../scan.ts';

// Script minimo (copia del prompt e filtro per gravità). La CSP permette solo questo script, tramite hash.
const SCRIPT = `document.addEventListener('click', function (e) {
  var copy = e.target.closest('[data-copy]');
  if (copy) {
    var pre = document.getElementById(copy.getAttribute('data-copy'));
    var original = copy.textContent;
    var done = function (label) { copy.textContent = label; setTimeout(function () { copy.textContent = original; }, 2500); };
    var select = function () { var r = document.createRange(); r.selectNodeContents(pre); var s = getSelection(); s.removeAllRanges(); s.addRange(r); done(copy.getAttribute('data-selected')); };
    if (navigator.clipboard) navigator.clipboard.writeText(pre.textContent).then(function () { done(copy.getAttribute('data-copied')); }, select); else select();
  }
  var filter = e.target.closest('[data-filter]');
  if (filter) {
    var sev = filter.getAttribute('data-filter');
    document.querySelectorAll('.finding').forEach(function (el) { el.hidden = sev !== 'all' && el.getAttribute('data-sev') !== sev; });
    document.querySelectorAll('[data-filter]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === filter)); });
  }
});`;

const SCRIPT_HASH = createHash('sha256').update(SCRIPT).digest('base64');

const CSS = `
:root { --bg:#f7f7f5; --card:#fff; --text:#1c1c1a; --muted:#5f5f5a; --border:#e3e2dd; --code:#f1f0ec;
  --critical:#b42318; --high:#c4320a; --medium:#a15c07; --low:#2e6b8a; --ok:#1a7f37; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root { --bg:#151514; --card:#1e1e1c; --text:#ecebe7; --muted:#a3a29c;
  --border:#33332f; --code:#262624; --critical:#f97066; --high:#fb8c5a; --medium:#f3b34c; --low:#7cc3e6; --ok:#4ac26b; color-scheme: dark; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
main { max-width: 920px; margin: 0 auto; padding: 32px 16px 64px; }
header h1 { font-size: 1.6rem; margin: 0 0 4px; }
.meta { color: var(--muted); margin: 0 0 24px; }
.summary { display:flex; flex-wrap:wrap; gap:16px; align-items:center; background:var(--card); border:1px solid var(--border); border-radius:12px; padding:20px; margin-bottom:20px; }
.score { font-size: 2.6rem; font-weight: 700; line-height: 1; }
.score small { font-size: 1rem; color: var(--muted); font-weight: 500; }
.verdict { font-weight: 600; }
.counts { display:flex; flex-wrap:wrap; gap:8px; margin-left:auto; }
.filters { display:flex; flex-wrap:wrap; gap:8px; margin: 0 0 16px; }
button { font: inherit; cursor: pointer; border:1px solid var(--border); background:var(--card); color:var(--text); border-radius:999px; padding:4px 12px; }
button[aria-pressed="true"] { background: var(--text); color: var(--bg); }
.badge { display:inline-block; border-radius:999px; padding:2px 10px; font-size:.8rem; font-weight:700; color:#fff; }
.critical { background: var(--critical); } .high { background: var(--high); } .medium { background: var(--medium); } .low { background: var(--low); }
.finding { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:16px 18px; margin-bottom:12px; }
.finding h2 { font-size:1.05rem; margin:8px 0 4px; }
.where { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size:.85rem; color:var(--muted); overflow-wrap:anywhere; }
.review { color: var(--medium); font-weight: 600; font-size: .85rem; margin-left: 6px; }
pre, code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: .85rem; }
pre { background: var(--code); border-radius: 8px; padding: 10px 12px; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
details { margin-top: 8px; } summary { cursor: pointer; font-weight: 600; }
.empty { color: var(--ok); font-weight: 600; }
footer { margin-top: 32px; color: var(--muted); font-size: .85rem; }
[hidden] { display: none !important; }
.brand { display:flex; align-items:center; gap:14px; margin-bottom: 8px; }
.brand img { max-height: 56px; max-width: 220px; }
.brand .name { font-weight: 700; font-size: 1.1rem; }
.client { margin: 0 0 4px; font-weight: 600; }
.owasp { font-size: .7em; font-weight: 600; padding: 1px 6px; border-radius: 4px; border: 1px solid currentColor; opacity: .75; vertical-align: middle; }
table.owasp-map { width: 100%; border-collapse: collapse; margin: 16px 0 24px; font-size: .95em; }
table.owasp-map th, table.owasp-map td { text-align: left; padding: 6px 8px; border-bottom: 1px solid rgba(127,127,127,.3); }
table.owasp-map td.n { text-align: right; font-variant-numeric: tabular-nums; }
@media print {
  :root { --bg:#fff; --card:#fff; color-scheme: light; }
  body { font-size: 12px; }
  main { max-width: none; padding: 0; }
  .filters, button, details, .noprint { display: none !important; }
  .finding, .summary { break-inside: avoid; }
}
`;

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low'];

function verdict(score: number): string {
  return score >= 80 ? tr('good', 'buono') : score >= 50 ? tr('needs work', 'da migliorare') : tr('at risk', 'a rischio');
}

/** Marchio di chi consegna il report a un cliente (funzione Pro). Il logo è incorporato: il file HTML resta autonomo. */
export interface ReportBrand {
  name?: string;
  /** data: URI dell'immagine. */
  logo?: string;
  client?: string;
}

const LOGO_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml' };
const MAX_LOGO_BYTES = 200 * 1024;

export function loadBrand(input: { name?: string; logoFile?: string; client?: string }): ReportBrand {
  const brand: ReportBrand = { name: clean(input.name), client: clean(input.client) };
  if (input.logoFile) {
    const type = LOGO_TYPES[path.extname(input.logoFile).toLowerCase()];
    if (!type) throw new Error(tr('The logo must be a PNG, JPG or SVG file.', 'Il logo deve essere un file PNG, JPG o SVG.'));
    let size: number;
    try {
      size = statSync(input.logoFile).size;
    } catch {
      throw new Error(tr(`Logo not found: ${input.logoFile}`, `Logo non trovato: ${input.logoFile}`));
    }
    if (size > MAX_LOGO_BYTES) throw new Error(tr('The logo is larger than 200 KB.', 'Il logo supera i 200 KB.'));
    brand.logo = `data:${type};base64,${readFileSync(input.logoFile).toString('base64')}`;
  }
  return brand;
}

function clean(value: string | undefined): string | undefined {
  const v = value?.trim().slice(0, 120);
  return v ? v : undefined;
}

export function renderHtmlReport(result: ScanResult, version: string, brand?: ReportBrand, options: { owasp?: boolean } = {}): string {
  const counts = countBySeverity(result.findings);
  const owasp = options.owasp ? renderOwasp(result) : '';
  const date = new Date().toLocaleString(getLang() === 'it' ? 'it-IT' : 'en-GB');
  const findings = result.findings.map((f, i) => renderFinding(f, i)).join('\n');
  // Con il marchio il report è di chi lo consegna: VibeWarden resta solo nei metadati tecnici, non in evidenza.
  const branded = Boolean(brand?.name || brand?.logo);
  const by = branded ? (brand?.name ?? '') : 'VibeWarden';
  const brandHeader = branded
    ? `<div class="brand">${brand?.logo ? `<img src="${brand.logo}" alt="${esc(brand?.name ?? 'Logo')}">` : ''}${brand?.name ? `<span class="name">${esc(brand.name)}</span>` : ''}</div>`
    : '';
  const clientLine = brand?.client ? `<p class="client">${esc(tr(`Prepared for ${brand.client}`, `Preparato per ${brand.client}`))}</p>` : '';
  const footer = branded
    ? tr(
        `Report prepared by ${esc(by)}. Secrets are shown only in masked form. The scan ran locally, with VibeWarden ${esc(version)}.`,
        `Report a cura di ${esc(by)}. I segreti sono mostrati solo in forma mascherata. L'analisi è stata eseguita in locale, con VibeWarden ${esc(version)}.`,
      )
    : tr(
        `Secrets are shown only in masked form. This report was created on your computer: no data was sent to VibeWarden. <a href="${esc(HOMEPAGE)}" rel="noreferrer">${esc(HOMEPAGE)}</a>`,
        `I segreti sono mostrati solo in forma mascherata. Questo report è stato generato sul tuo computer: nessun dato è stato inviato a VibeWarden. <a href="${esc(HOMEPAGE)}" rel="noreferrer">${esc(HOMEPAGE)}</a>`,
      );
  return `<!doctype html>
<html lang="${getLang()}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'sha256-${SCRIPT_HASH}'">
<meta name="referrer" content="no-referrer">
<title>${esc(branded ? by : 'VibeWarden')} · ${esc(result.projectName)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header>
${brandHeader}
<h1>${esc(tr(`Security report: ${result.projectName}`, `Report di sicurezza: ${result.projectName}`))}</h1>
${clientLine}
<p class="meta">${branded ? '' : `VibeWarden ${esc(version)} · `}${esc(date)} · ${esc(tr(`${result.filesScanned} files scanned`, `${result.filesScanned} file analizzati`))}</p>
</header>
<section class="summary" aria-label="${esc(tr('Summary', 'Riepilogo'))}">
<div class="score">${result.score}<small>/100</small></div>
<div class="verdict">${verdict(result.score)}</div>
<div class="counts">${SEVERITIES.map((s) => `<span class="badge ${s}">${counts[s]} ${severityLabel(s)}</span>`).join('')}</div>
</section>
<p class="meta noprint">${esc(tr('To save it as a PDF: Ctrl+P (Cmd+P on a Mac), then "Save as PDF".', 'Per salvarlo in PDF: Ctrl+P (Cmd+P su Mac), poi "Salva come PDF".'))}</p>
${owasp}
${result.warnings.map((w) => `<p class="meta">${tr('Warning', 'Avviso')}: ${esc(w.message)}</p>`).join('\n')}
${
  result.findings.length === 0
    ? `<p class="empty">${tr('No problems found by the checks that ran.', 'Nessun problema trovato dai controlli eseguiti.')}</p>`
    : `<div class="filters" role="group" aria-label="${esc(tr('Filter by severity', 'Filtra per gravità'))}">
<button type="button" data-filter="all" aria-pressed="true">${tr('All', 'Tutti')} (${result.findings.length})</button>
${SEVERITIES.filter((s) => counts[s] > 0).map((s) => `<button type="button" data-filter="${s}" aria-pressed="false">${severityLabel(s)} (${counts[s]})</button>`).join('\n')}
</div>
${findings}`
}
<footer>${footer}</footer>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

/** Pro: dove cadono i problemi nelle categorie OWASP Top 10 (2021), il riferimento che i clienti conoscono. */
function renderOwasp({ findings, warnings }: ScanResult): string {
  // Senza rete, o con OSV.dev irraggiungibile, i pacchetti non sono stati controllati: non si può dire che vadano bene.
  const depsSkipped = warnings.some((w) => w.code === 'offline' || w.code === 'osv-unavailable');
  const rows = OWASP_CATEGORIES.map((c) => {
    const n = findings.filter((f) => owaspFor(f.ruleId) === c.code).length;
    const skipped = n === 0 && c.code === 'A06' && depsSkipped;
    const status = skipped ? tr('not checked in this scan', 'non controllata in questa scansione') : n === 0 ? tr('✓ no problems found', '✓ nessun problema trovato') : tr(`✗ ${n} to fix`, `✗ ${n} da correggere`);
    return `<tr><td><strong>${c.code}</strong> ${esc(owaspName(c.code))}</td><td class="n">${skipped ? '–' : n}</td><td>${esc(status)}</td></tr>`;
  }).join('\n');
  return `<section aria-label="OWASP Top 10">
<h2>${esc(tr('OWASP Top 10 (2021): categories covered by the checks', 'OWASP Top 10 (2021): categorie coperte dai controlli'))}</h2>
<table class="owasp-map"><thead><tr><th>${esc(tr('Category', 'Categoria'))}</th><th>${esc(tr('Problems', 'Problemi'))}</th><th>${esc(tr('Status', 'Stato'))}</th></tr></thead>
<tbody>
${rows}
</tbody></table>
<p class="meta">${esc(tr('The other categories (A03 Injection, A04 Insecure Design, A08, A09, A10) need a manual review and are not covered by these automatic checks.', 'Le altre categorie (A03 Injection, A04 Insecure Design, A08, A09, A10) richiedono una revisione manuale e non sono coperte da questi controlli automatici.'))}</p>
</section>`;
}

function renderFinding(f: Finding, index: number): string {
  const id = `prompt-${index + 1}`;
  const where = `${f.file}${f.line ? `:${f.line}` : ''}${f.commit ? ` (commit ${f.commit})` : ''}`;
  return `<article class="finding" data-sev="${f.severity}">
<span class="badge ${f.severity}">${severityLabel(f.severity)}</span>${f.needsReview ? `<span class="review">${tr('to verify', 'da verificare')}</span>` : ''}
<h2>${index + 1}. ${esc(f.title)} <code>${esc(f.ruleId)}</code>${owaspFor(f.ruleId) ? ` <span class="owasp">OWASP ${owaspFor(f.ruleId)}</span>` : ''}</h2>
<div class="where">${esc(where)}</div>
${f.secret ? `<p>${tr('Secret', 'Segreto')}: <code>${esc(f.secret.masked)}</code> (${esc(f.secret.type)})</p>` : ''}
<pre>${esc(f.evidence)}</pre>
<p>${esc(f.risk)}</p>
<details>
<summary>${tr('Fix prompt for Claude Code or Cursor', 'Prompt di correzione per Claude Code o Cursor')}</summary>
<pre id="${id}">${esc(renderPrompt(f))}</pre>
<button type="button" data-copy="${id}" data-copied="${tr('Copied', 'Copiato')}" data-selected="${esc(tr('Selected: press Ctrl+C', 'Selezionato: premi Ctrl+C'))}">${tr('Copy prompt', 'Copia prompt')}</button>
</details>
</article>`;
}

/** Tutto il testo dinamico (nomi di file, estratti) viene dal codice analizzato: sempre con escape. */
function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function writeHtmlReport(file: string, html: string): void {
  writeFileSync(file, html, 'utf8');
}
