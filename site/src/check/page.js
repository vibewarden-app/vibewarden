// La pagina "controlla la tua app": un riquadro, i risultati, un prompt da copiare. Lo scanner gira in un worker di questo browser.
import { SKIP_DIRS } from '../../../src/core/skip-dirs.ts';
import { parseRepo } from './sources.js';

const IT = document.documentElement.lang === 'it';
const t = (en, it) => (IT ? it : en);
const $ = (id) => document.getElementById(id);

/** Crea un elemento. Tutti i testi passano da textContent: niente di ciò che viene dal progetto diventa HTML. */
function h(tag, props = {}, ...children) {
  const el = tag === 'svg' || tag === 'circle' ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.setAttribute('class', v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// ---------- worker ----------

let worker;
let serial = 0;
const waiting = new Map();

function ask(message, onStep) {
  // Si scarica solo quando serve davvero: aprire la pagina resta immediato.
  if (!worker) {
    worker = new Worker('/check/worker.js', { type: 'module' });
    worker.addEventListener('message', ({ data }) => {
      const w = waiting.get(data.id);
      if (!w) return;
      if (data.step) return w.onStep?.(data);
      waiting.delete(data.id);
      if (data.error) w.reject(Object.assign(new Error(data.detail), { code: data.error }));
      else w.resolve(data);
    });
    worker.addEventListener('error', () => {
      for (const w of waiting.values()) w.reject(Object.assign(new Error('worker'), { code: 'browser' }));
      waiting.clear();
      worker = undefined;
    });
  }
  return new Promise((resolve, reject) => {
    const id = ++serial;
    waiting.set(id, { resolve, reject, onStep });
    worker.postMessage({ id, ...message });
  });
}

// ---------- stato ----------

let source = null;
let result = null;
let previous = null;
let dismissed = new Set();
let filter = 'all';
let busy = false;

const ERRORS = {
  'repo-not-found': t('GitHub does not show this repository. If it is private, open it on GitHub, press Code → Download ZIP and drop the file here.', 'GitHub non mostra questo repository. Se è privato, aprilo su GitHub, premi Code → Download ZIP e trascina qui il file.'),
  'repo-empty': t('This repository is empty.', 'Questo repository è vuoto.'),
  'repo-limit': t('GitHub allows a limited number of requests per hour and you have used them. Try again later, or download the ZIP from GitHub and drop it here.', 'GitHub permette un numero limitato di richieste all\'ora e le hai finite. Riprova più tardi, oppure scarica lo ZIP da GitHub e trascinalo qui.'),
  network: t('The download from GitHub stopped. Check your connection and try again.', 'Lo scaricamento da GitHub si è interrotto. Controlla la connessione e riprova.'),
  zip: t('This file is not a ZIP. If you have a .rar or .7z file, extract it and drop the folder.', 'Questo file non è uno ZIP. Se hai un file .rar o .7z, estrailo e trascina la cartella.'),
  'zip-big': t('This ZIP is too large for the browser. Extract it and drop the folder.', 'Questo ZIP è troppo grande per il browser. Estrailo e trascina la cartella.'),
  'zip-password': t('This ZIP has a password. Extract it and drop the folder.', 'Questo ZIP ha una password. Estrailo e trascina la cartella.'),
  permission: t('The browser was not allowed to read the folder. Choose it again and press Allow.', 'Il browser non ha avuto il permesso di leggere la cartella. Sceglila di nuovo e premi Consenti.'),
  folder: t('The folder could not be read. Was it moved or renamed? Choose it again.', 'Non è stato possibile leggere la cartella. È stata spostata o rinominata? Sceglila di nuovo.'),
  empty: t('There are no files here. Choose the folder of your project, the one with package.json.', 'Qui non ci sono file. Scegli la cartella del tuo progetto, quella con package.json.'),
  link: t('Paste the address of a GitHub repository, for example github.com/you/your-app.', 'Incolla l\'indirizzo di un repository GitHub, per esempio github.com/tu/la-tua-app.'),
  browser: t('This browser is too old for the check. Update it, or try Chrome, Edge, Firefox or Safari.', 'Questo browser è troppo vecchio per il controllo. Aggiornalo, oppure prova Chrome, Edge, Firefox o Safari.'),
  unknown: t('Something went wrong on our side. Try the ZIP of the project, or write to us.', 'Qualcosa è andato storto da parte nostra. Prova con lo ZIP del progetto, oppure scrivici.'),
};

function fail(code) {
  $('error').textContent = ERRORS[code] ?? ERRORS.unknown;
  $('error').hidden = false;
  show('start');
  $('error').scrollIntoView({ block: 'nearest' });
}

function show(part) {
  for (const id of ['start', 'progress', 'results']) $(id).hidden = id !== part;
  $('intro').hidden = part === 'results';
}

// ---------- controllo ----------

async function run(next, again = false) {
  if (busy) return;
  busy = true;
  $('error').hidden = true;
  const before = again ? result : null;
  show('progress');
  step({ step: 'read', done: 0, total: 0, kind: next.kind });
  try {
    const started = performance.now();
    const { result: found } = await ask({ type: 'check', source: next, lang: IT ? 'it' : 'en', offline: !$('packages').checked }, (s) => step({ ...s, kind: next.kind }));
    // Un controllo istantaneo sembra finto: si lascia il tempo di leggere cosa è successo.
    await new Promise((r) => setTimeout(r, Math.max(0, 500 - (performance.now() - started))));
    source = next;
    previous = before;
    result = found;
    if (!again) dismissed = new Set();
    filter = 'all';
    if (dismissed.size) ({ result } = await ask({ type: 'view', dismissed: [...dismissed] }));
    render();
    show('results');
    $('result-title').focus({ preventScroll: true });
    scrollTo({ top: 0 });
  } catch (err) {
    console.error(err);
    fail(err.code ?? 'unknown');
  } finally {
    busy = false;
  }
}

function step({ step: name, done, total, kind }) {
  const bar = $('bar');
  const label = {
    read: kind === 'github' ? t('Downloading the files from GitHub to your browser', 'Scarico i file da GitHub nel tuo browser') : t('Opening your files', 'Apro i tuoi file'),
    check: t('Looking for keys, open tables and missing logins', 'Cerco chiavi, tabelle aperte e login mancanti'),
    packages: t('Comparing your packages with the list of known problems', 'Confronto i tuoi pacchetti con l\'elenco dei problemi noti'),
  }[name];
  if ($('step').textContent !== label) $('step').textContent = label;
  $('step-count').textContent = total && name !== 'packages' ? t(`${done} of ${total} files`, `${done} file su ${total}`) : '';
  if (total && name !== 'packages') {
    bar.max = total;
    bar.value = done;
  } else bar.removeAttribute('value');
}

// ---------- risultati ----------

const SEVERITY = {
  critical: { label: t('critical', 'critici'), one: t('Critical', 'Critico'), dot: 'bg-danger', text: 'text-danger', border: 'border-l-danger' },
  high: { label: t('high', 'alti'), one: t('High', 'Alto'), dot: 'bg-warn', text: 'text-warn', border: 'border-l-warn' },
  medium: { label: t('medium', 'medi'), one: t('Medium', 'Medio'), dot: 'bg-info', text: 'text-info', border: 'border-l-info' },
  low: { label: t('low', 'bassi'), one: t('Low', 'Basso'), dot: 'bg-muted', text: 'text-muted', border: 'border-l-muted' },
};
const SECOND = 'rounded-lg border border-line px-4 py-2 text-sm font-semibold text-text hover:border-mint';

function ring(score) {
  const length = 2 * Math.PI * 52;
  const color = score >= 80 ? 'text-mint' : score >= 50 ? 'text-warn' : 'text-danger';
  return h(
    'div',
    { class: `relative h-32 w-32 shrink-0 ${color}`, role: 'img', 'aria-label': t(`Score ${score} out of 100`, `Punteggio ${score} su 100`) },
    h(
      'svg',
      { viewBox: '0 0 120 120', class: 'h-full w-full -rotate-90' },
      h('circle', { cx: 60, cy: 60, r: 52, fill: 'none', 'stroke-width': 10, class: 'stroke-line' }),
      h('circle', { cx: 60, cy: 60, r: 52, fill: 'none', 'stroke-width': 10, 'stroke-linecap': 'round', stroke: 'currentColor', 'stroke-dasharray': `${(length * score) / 100} ${length}`, visibility: score ? 'visible' : 'hidden' }),
    ),
    h('span', { class: 'absolute inset-0 flex items-center justify-center text-4xl font-extrabold', 'aria-hidden': 'true' }, String(score)),
  );
}

function verdict(r, open) {
  if (r.score === null) return [t('There is no code here', 'Qui non c\'è codice'), t('Choose the folder of your project, the one with package.json.', 'Scegli la cartella del tuo progetto, quella con package.json.')];
  const serious = open.filter((f) => f.severity === 'critical' || f.severity === 'high');
  const urgent = serious.filter((f) => !f.needsReview).length;
  const unsure = serious.length - urgent;
  if (open.length === 0) return [t('No problems found', 'Nessun problema trovato'), t('None of our checks found anything. It is not a guarantee: some problems only show up when the app is running.', 'Nessuno dei nostri controlli ha trovato qualcosa. Non è una garanzia: alcuni problemi si vedono solo con l\'app in funzione.')];
  if (urgent) return [urgent === 1 ? t('Fix 1 thing before you publish', 'Correggi 1 cosa prima di pubblicare') : t(`Fix ${urgent} things before you publish`, `Correggi ${urgent} cose prima di pubblicare`), t('Copy the prompt, paste it into your AI, then check again.', 'Copia il prompt, incollalo nella tua AI, poi ricontrolla.')];
  if (unsure) return [unsure === 1 ? t('1 thing to verify', '1 cosa da verificare') : t(`${unsure} things to verify`, `${unsure} cose da verificare`), t('It could be serious or it could be fine: the prompt first asks your AI to check.', 'Potrebbe essere grave oppure andare bene così: il prompt chiede prima alla tua AI di controllare.')];
  return [t('Nothing urgent', 'Niente di urgente'), t('There are some details to look at when you have time.', 'C\'è qualche dettaglio da guardare con calma.')];
}

function progressSince(before, now) {
  if (!before || before.score === null || now.score === null) return null;
  const old = new Set(before.findings.filter((f) => !f.dismissed).map((f) => f.key));
  const current = new Set(now.findings.filter((f) => !f.dismissed).map((f) => f.key));
  // "Non è un problema" non è una correzione: conta solo ciò che è sparito dai file.
  const still = new Set(now.findings.map((f) => f.key));
  const fixed = [...old].filter((k) => !still.has(k)).length;
  const added = [...current].filter((k) => !old.has(k)).length;
  if (!fixed && !added) return h('p', { class: 'mt-3 text-sm text-muted' }, t('Nothing changed since the last check. Did your AI save the files?', 'Non è cambiato nulla dall\'ultimo controllo. La tua AI ha salvato i file?'));
  const parts = [];
  if (fixed) parts.push(h('strong', { class: 'text-mint' }, t(`${fixed} fixed`, fixed === 1 ? '1 risolto' : `${fixed} risolti`)));
  if (added) parts.push(h('strong', { class: 'text-danger' }, t(`${added} new`, added === 1 ? '1 nuovo' : `${added} nuovi`)));
  return h('p', { class: 'mt-3 text-sm text-muted' }, `${t('Since the last check', 'Dall\'ultimo controllo')}: ${before.score} → ${now.score} · `, parts[0], parts[1] ? ' · ' : null, parts[1]);
}

function render() {
  const r = result;
  const open = r.findings.filter((f) => !f.dismissed);
  const [title, text] = verdict(r, open);
  const canRepeat = source.kind === 'handle' || source.kind === 'github';
  const isSample = source.kind === 'sample';

  const summary = h(
    'div',
    { class: 'flex flex-col items-center gap-6 rounded-2xl border border-line bg-panel p-6 text-center sm:flex-row sm:text-left' },
    r.score === null ? null : ring(r.score),
    h(
      'div',
      { class: 'min-w-0' },
      h('p', { class: 'text-sm text-muted break-words' }, isSample ? t('Sample app', 'App di esempio') : r.project),
      h('h1', { id: 'result-title', tabindex: '-1', class: 'mt-1 text-2xl font-bold outline-none sm:text-3xl' }, title),
      h('p', { class: 'mt-2 text-muted' }, text),
      progressSince(previous, r),
      r.score === null ? null : h('p', { class: 'mt-3 text-sm text-muted' }, r.files === 1 ? t('1 file checked in your browser. Nothing was sent to us.', '1 file controllato nel tuo browser. A noi non è arrivato niente.') : t(`${r.files} files checked in your browser. Nothing was sent to us.`, `${r.files} file controllati nel tuo browser. A noi non è arrivato niente.`)),
    ),
  );

  const actions = h('div', { class: 'mt-4 flex flex-wrap justify-center gap-3 sm:justify-start' });
  if (r.all) actions.append(copyButton(open.length === 1 ? t('Copy the prompt to fix it', 'Copia il prompt per correggerlo') : t('Copy one prompt for all the fixes', 'Copia un prompt solo per correggere tutto'), () => r.all, 'rounded-lg bg-mint px-5 py-3 font-semibold text-ink hover:brightness-110'));
  actions.append(
    canRepeat
      ? h('button', { type: 'button', class: `${SECOND} py-3`, onclick: () => run(source, true) }, t('Check again', 'Ricontrolla'))
      : h('button', { type: 'button', class: `${SECOND} py-3`, onclick: reset }, isSample ? t('Check my app', 'Controlla la mia app') : t('Check the new version', 'Controlla la versione nuova')),
  );
  if (canRepeat) actions.append(h('button', { type: 'button', class: 'px-2 py-3 text-sm text-muted underline hover:text-text', onclick: reset }, t('Another app', 'Un\'altra app')));
  const hint = h('p', { id: 'paste-hint', class: 'mt-3 rounded-xl border border-mint bg-panel p-4 text-sm', role: 'status', hidden: true }, canRepeat ? t('Copied. Paste it into the chat of Cursor, Claude Code, Lovable or the AI you use. When it has finished, come back here and press “Check again”.', 'Copiato. Incollalo nella chat di Cursor, Claude Code, Lovable o dell\'AI che usi. Quando ha finito, torna qui e premi “Ricontrolla”.') : t('Copied. Paste it into the chat of Cursor, Claude Code, Lovable or the AI you use. When it has finished, check the new version here.', 'Copiato. Incollalo nella chat di Cursor, Claude Code, Lovable o dell\'AI che usi. Quando ha finito, controlla qui la versione nuova.'));

  const notes = r.warnings.filter((w) => !['no-code', 'large-files'].includes(w.code)).map((w) => h('p', { class: 'mt-3 text-sm text-warn' }, w.message));

  const chips = h('div', { class: 'mt-8 flex flex-wrap gap-2', role: 'group', 'aria-label': t('Filter by severity', 'Filtra per gravità') });
  const levels = Object.keys(SEVERITY).filter((s) => r.counts[s] > 0);
  const chip = (id, label, dot) =>
    h('button', { type: 'button', 'aria-pressed': String(filter === id), class: `inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${filter === id ? 'border-mint text-text' : 'border-line text-muted hover:border-mint'}`, onclick: () => { filter = id; render(); } }, dot ? h('span', { class: `h-2 w-2 rounded-full ${dot}`, 'aria-hidden': 'true' }) : null, label);
  if (levels.length > 1) chips.append(chip('all', `${t('All', 'Tutti')} ${open.length}`), ...levels.map((s) => chip(s, `${r.counts[s]} ${r.counts[s] === 1 ? SEVERITY[s].one.toLowerCase() : SEVERITY[s].label}`, SEVERITY[s].dot)));

  const shown = open.filter((f) => filter === 'all' || f.severity === filter);
  const list = h('div', { class: 'mt-4 space-y-3' }, grouped(shown).map((g, i) => card(g, i === 0 && filter === 'all')));
  const hidden = r.findings.length - open.length;
  const restore = hidden ? h('p', { class: 'mt-4 text-sm text-muted' }, t(`${hidden} marked as not a problem. `, hidden === 1 ? '1 segnato come “non è un problema”. ' : `${hidden} segnati come “non è un problema”. `), h('button', { type: 'button', class: 'font-semibold text-mint underline', onclick: () => dismiss(null) }, t('Show again', 'Mostra di nuovo'))) : null;

  $('results').replaceChildren(summary, actions, hint, ...notes, chips, list, ...(restore ? [restore] : []), after(r, isSample));
}

/** Lo stesso problema in più punti diventa una scheda sola. */
function grouped(findings) {
  const groups = new Map();
  for (const f of findings) {
    const key = f.ruleId === 'DEP001' ? f.key : `${f.ruleId}|${f.severity}|${f.risk}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups.values()];
}

function card(group, open) {
  const f = group[0];
  const s = SEVERITY[f.severity];
  const where = (x) => `${x.file}${x.line ? `:${x.line}` : ''}`;
  return h(
    'details',
    { class: `group rounded-xl border border-l-4 border-line ${s.border} bg-panel`, open },
    h(
      'summary',
      { class: 'flex cursor-pointer list-none items-start gap-3 p-4' },
      h(
        'span',
        { class: 'min-w-0 flex-1' },
        h('span', { class: `text-xs font-bold uppercase tracking-wide ${s.text}` }, s.one, f.needsReview ? h('span', { class: 'ml-2 font-semibold normal-case tracking-normal text-muted' }, t('to verify', 'da verificare')) : null),
        h('span', { class: 'mt-1 block font-semibold' }, f.title, group.length === 1 && f.subject ? h('span', { class: 'font-normal text-muted break-all' }, `: ${f.subject}`) : null),
        h('span', { class: 'mt-1 block font-mono text-xs text-muted break-all' }, group.length > 1 ? t(`${group.length} places`, `${group.length} punti`) : where(f)),
      ),
      h('span', { class: 'mt-1 text-muted transition group-open:rotate-180', 'aria-hidden': 'true' }, '▾'),
    ),
    h(
      'div',
      { class: 'border-t border-line p-4' },
      h('p', { class: 'text-muted' }, f.risk),
      group.slice(0, 30).map((x) =>
        h(
          'div',
          { class: 'mt-3 rounded-lg border border-line bg-ink p-3' },
          h('p', { class: 'font-mono text-xs text-muted break-all' }, where(x)),
          h('pre', { class: 'mt-1 overflow-x-auto font-mono text-xs text-text' }, x.evidence),
          h('div', { class: 'mt-3 flex flex-wrap gap-4 text-sm' }, copyButton(t('Copy the prompt', 'Copia il prompt'), () => x.prompt, 'font-semibold text-mint hover:brightness-110'), h('button', { type: 'button', class: 'text-muted underline hover:text-text', onclick: () => dismiss(x.key) }, t('Not a problem', 'Non è un problema'))),
        ),
      ),
      group.length > 30 ? h('p', { class: 'mt-3 text-sm text-muted' }, t(`And ${group.length - 30} more places: they are all in the report.`, `E altri ${group.length - 30} punti: sono tutti nel report.`)) : null,
    ),
  );
}

function after(r, isSample) {
  const box = h('div', { class: 'mt-10 grid gap-4 sm:grid-cols-2' });
  const tile = (title, text, ...actions) => h('div', { class: 'rounded-xl border border-line bg-panel-2 p-5' }, h('h2', { class: 'font-semibold' }, title), h('p', { class: 'mt-2 text-sm text-muted' }, text), h('div', { class: 'mt-4 flex flex-wrap gap-3' }, actions));
  if (r.score !== null && !isSample) {
    box.append(
      tile(t('Keep the result', 'Tieni il risultato'), t('The full report to read or print, and a file with one prompt for each problem.', 'Il report completo da leggere o stampare, e un file con un prompt per ogni problema.'), h('button', { type: 'button', class: SECOND, onclick: () => download('html') }, t('Report', 'Report')), h('button', { type: 'button', class: SECOND, onclick: () => download('prompts') }, t('All the prompts', 'Tutti i prompt'))),
      tile(t('Did we get it right?', 'Ci abbiamo preso?'), t('Two lines help a lot, above all if an alarm was wrong. Do not send code or keys.', 'Due righe ci aiutano molto, soprattutto se un allarme era sbagliato. Non mandare codice o chiavi.'), h('a', { class: SECOND, href: feedback(r) }, t('Write to us', 'Scrivici')), h('button', { type: 'button', class: SECOND, onclick: share }, t('Share', 'Condividi'))),
    );
  }
  box.append(
    tile(t('Check every time you save', 'Controlla a ogni salvataggio'), t('The free extension for VS Code and Cursor runs the same checks while you work, and also reads the git history, where deleted keys remain.', 'L\'estensione gratuita per VS Code e Cursor fa gli stessi controlli mentre lavori, e legge anche la cronologia git, dove restano le chiavi cancellate.'), h('a', { class: SECOND, href: t('/#install', '/it/#install') }, t('Get the extension', 'Scarica l\'estensione'))),
    tile(t('Do you build for clients?', 'Lavori per dei clienti?'), t('Client work needs Pro, coming soon: it also proves which data anyone can read and puts your brand on the report.', 'Per i lavori ai clienti serve Pro, in arrivo: dimostra anche quali dati chiunque può leggere e mette il tuo marchio sul report.'), h('a', { class: SECOND, href: t('/#pricing', '/it/#prezzi') }, t('See Pro', 'Scopri Pro'))),
  );
  return box;
}

async function dismiss(key) {
  if (key) dismissed.add(key);
  else dismissed.clear();
  ({ result } = await ask({ type: 'view', dismissed: [...dismissed] }));
  render();
}

function copyButton(label, text, cls) {
  const button = h('button', { type: 'button', class: cls }, label);
  button.addEventListener('click', async () => {
    let ok = true;
    try {
      await navigator.clipboard.writeText(text());
    } catch {
      const area = h('textarea', { class: 'sr-only' });
      area.value = text();
      document.body.append(area);
      area.select();
      ok = document.execCommand('copy');
      area.remove();
    }
    button.textContent = ok ? t('Copied ✓', 'Copiato ✓') : t('Could not copy', 'Copia non riuscita');
    if (ok) $('paste-hint').hidden = false;
    setTimeout(() => (button.textContent = label), 2200);
  });
  return button;
}

async function download(kind) {
  const { files } = await ask({ type: 'files', dismissed: [...dismissed] });
  const url = URL.createObjectURL(new Blob([files[kind]], { type: kind === 'html' ? 'text/html' : 'text/markdown' }));
  const a = h('a', { href: url, download: kind === 'html' ? 'vibewarden-report.html' : 'fix-prompts.md' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Solo numeri: niente nomi di file, niente codice. */
function feedback(r) {
  const c = r.counts;
  const body = t(
    `Score: ${r.score}/100 (${c.critical} critical, ${c.high} high, ${c.medium} medium, ${c.low} low)\nBuilt with: \n\nWhat was useful, wrong or unclear:\n`,
    `Punteggio: ${r.score}/100 (${c.critical} critici, ${c.high} alti, ${c.medium} medi, ${c.low} bassi)\nFatta con: \n\nCosa è stato utile, sbagliato o poco chiaro:\n`,
  );
  return `mailto:${$('results').dataset.mail}?subject=${encodeURIComponent(t('VibeWarden check', 'Controllo VibeWarden'))}&body=${encodeURIComponent(body)}`;
}

async function share(event) {
  const url = t('https://vibewarden.app/scan', 'https://vibewarden.app/it/controlla');
  const text = t('Free security check for apps built with AI, right in the browser:', 'Controllo di sicurezza gratis per le app fatte con l\'AI, direttamente nel browser:');
  const button = event.currentTarget;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text, url });
    else {
      await navigator.clipboard.writeText(`${text} ${url}`);
      button.textContent = t('Link copied ✓', 'Link copiato ✓');
    }
  } catch {
    // condivisione annullata
  }
}

function reset() {
  previous = null;
  show('start');
  scrollTo({ top: 0 });
}

// ---------- scelta dei file ----------

$('pick-folder').addEventListener('click', async () => {
  if (!('showDirectoryPicker' in window)) return $('folder-input').click();
  try {
    await run({ kind: 'handle', handle: await showDirectoryPicker({ id: 'vibewarden', mode: 'read' }) });
  } catch (err) {
    if (err?.name !== 'AbortError') fail('permission');
  }
});
$('folder-input').addEventListener('change', (e) => {
  const files = [...e.target.files];
  const top = files[0]?.webkitRelativePath.split('/')[0] ?? 'app';
  e.target.value = '';
  if (files.length) void run({ kind: 'files', name: top, list: files.map((file) => ({ path: file.webkitRelativePath.slice(top.length + 1), file })) });
});
$('pick-zip').addEventListener('click', () => $('zip-input').click());
$('zip-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) void run({ kind: 'zip', file });
});
$('github').addEventListener('submit', (e) => {
  e.preventDefault();
  const repo = parseRepo($('repo').value);
  if (repo) void run({ kind: 'github', repo });
  else {
    fail('link');
    $('repo').focus();
  }
});
$('sample').addEventListener('click', () => run({ kind: 'sample' }));

// Si può trascinare in qualunque punto della pagina.
let depth = 0;
const over = (on) => $('drop').classList.toggle('dropping', on);
addEventListener('dragenter', (e) => {
  e.preventDefault();
  depth++;
  over(true);
});
addEventListener('dragleave', () => {
  if (--depth <= 0) over(false);
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  depth = 0;
  over(false);
  const items = [...(e.dataTransfer?.items ?? [])].filter((i) => i.kind === 'file');
  if (!items.length) {
    const repo = parseRepo(e.dataTransfer?.getData('text') ?? '');
    return repo ? run({ kind: 'github', repo }) : undefined;
  }
  // Vanno chiesti tutti subito: dopo il primo "await" il browser li cancella.
  const handles = items.map((i) => i.getAsFileSystemHandle?.());
  const entries = items.map((i) => i.webkitGetAsEntry?.());
  const files = items.map((i) => i.getAsFile());
  if (items.length === 1) {
    if (/\.zip$/i.test(files[0]?.name ?? '')) return run({ kind: 'zip', file: files[0] });
    const handle = await handles[0]?.catch?.(() => null);
    if (handle?.kind === 'directory') return run({ kind: 'handle', handle });
  }
  show('progress');
  step({ step: 'read', done: 0, total: 0 });
  const list = [];
  const single = entries.length === 1 && entries[0]?.isDirectory;
  for (const [i, entry] of entries.entries()) {
    if (entry) await collect(entry, single ? '' : entry.name, list);
    else if (files[i]) list.push({ path: files[i].name, file: files[i] });
  }
  void run({ kind: 'files', name: single ? entries[0].name : t('files', 'file'), list });
});

async function collect(entry, path, list) {
  if (entry.isFile) {
    const file = await new Promise((resolve) => entry.file(resolve, () => resolve(null)));
    if (file) list.push({ path, file });
    return;
  }
  const inGit = path === '.git';
  if (path && !inGit && SKIP_DIRS.has(entry.name)) return;
  const reader = entry.createReader();
  for (;;) {
    const batch = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
    if (!batch.length) break;
    for (const child of batch) if (!inGit || child.name === 'index') await collect(child, path ? `${path}/${child.name}` : child.name, list);
  }
}

// Su telefoni e tablet spesso non si può scegliere una cartella: resta il link di GitHub, e lo ZIP.
if (!('showDirectoryPicker' in window) && !('webkitdirectory' in $('folder-input'))) $('pick-folder').hidden = true;
if (!('showDirectoryPicker' in window)) $('upload-note').hidden = false;

const repo = parseRepo(new URLSearchParams(location.search).get('repo') ?? '');
if (repo) $('repo').value = `github.com/${repo.owner}/${repo.repo}`;
