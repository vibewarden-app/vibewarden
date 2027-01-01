// La pagina "controlla la tua app": un riquadro, i risultati, un prompt da copiare. Lo scanner gira in un worker di questo browser.
import { SKIP_DIRS } from '../../../src/core/skip-dirs.ts';
import { addCheck, all, amendLast, canRepeat, lastResult, match, remove, save, sorted } from './projects.js';
import { parseRepo } from './sources.js';

const IT = document.documentElement.lang === 'it';
const t = (en, it) => (IT ? it : en);
const $ = (id) => document.getElementById(id);

/** Crea un elemento. Tutti i testi passano da textContent: niente di ciò che viene dal progetto diventa HTML. */
function h(tag, props = {}, ...children) {
  const el = ['svg', 'circle', 'rect', 'path'].includes(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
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
      for (const w of waiting.values()) w.reject(Object.assign(new Error('worker'), { code: navigator.onLine ? 'browser' : 'offline' }));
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
/** Le app salvate, e quella a cui appartiene il risultato sullo schermo. */
let projects = [];
let current = null;
/** L'app per cui si sta scegliendo un file nuovo. */
let target = null;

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
  offline: t('You are offline, and the scanner is not on this device yet. Connect and try again.', 'Sei offline e lo scanner non è ancora su questo dispositivo. Connettiti e riprova.'),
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
  // Chi ha già delle app vede quelle; la presentazione serve solo la prima volta.
  $('intro').hidden = part === 'results' || projects.length > 0;
  $('explain').hidden = $('sample-line').hidden = projects.length > 0;
  $('projects').hidden = projects.length === 0;
  if (part === 'start') renderProjects();
}

// ---------- controllo ----------

async function run(next, again = false) {
  if (busy) return;
  busy = true;
  $('error').hidden = true;
  const before = again ? { ...result, at: Date.now() } : null;
  const chosen = target;
  target = null;
  show('progress');
  step({ step: 'read', done: 0, total: 0, kind: next.kind });
  try {
    const started = performance.now();
    const { result: found } = await ask({ type: 'check', source: next, lang: IT ? 'it' : 'en', offline: !$('packages').checked }, (s) => step({ ...s, kind: next.kind }));
    // Un controllo istantaneo sembra finto: si lascia il tempo di leggere cosa è successo.
    await new Promise((r) => setTimeout(r, Math.max(0, 500 - (performance.now() - started))));
    source = next;
    const keep = next.kind !== 'sample' && !next.forget && found.score !== null;
    current = keep ? await match(projects, next, found.project, chosen) : null;
    const known = current?.checks.length > 0;
    previous = before ?? (known ? lastResult(current) : null);
    dismissed = new Set(known ? current.dismissed : again ? dismissed : []);
    filter = 'all';
    result = dismissed.size ? (await ask({ type: 'view', dismissed: [...dismissed] })).result : found;
    if (current) await remember(addCheck(current, result, Date.now()));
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

/** Salva l'app in questo browser e aggiorna la lista. */
async function remember(project) {
  if (!(await save(project))) {
    current = null;
    return;
  }
  projects = [project, ...projects.filter((p) => p.id !== project.id)];
  current = project;
  // Chiede al browser di non cancellare la lista quando manca spazio.
  void navigator.storage?.persist?.().catch(() => {});
  // La pagina si apre anche senza rete, da qui in poi.
  void navigator.serviceWorker?.register('/sw.js').catch(() => {});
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

function ring(score, small = false) {
  const length = 2 * Math.PI * 52;
  const color = score >= 80 ? 'text-mint' : score >= 50 ? 'text-warn' : 'text-danger';
  return h(
    'div',
    { class: `relative ${small ? 'h-14 w-14' : 'h-32 w-32'} shrink-0 ${color}`, role: 'img', 'aria-label': t(`Score ${score} out of 100`, `Punteggio ${score} su 100`) },
    h(
      'svg',
      { viewBox: '0 0 120 120', class: 'h-full w-full -rotate-90' },
      h('circle', { cx: 60, cy: 60, r: 52, fill: 'none', 'stroke-width': 10, class: 'stroke-line' }),
      h('circle', { cx: 60, cy: 60, r: 52, fill: 'none', 'stroke-width': 10, 'stroke-linecap': 'round', stroke: 'currentColor', 'stroke-dasharray': `${(length * score) / 100} ${length}`, visibility: score ? 'visible' : 'hidden' }),
    ),
    h('span', { class: `absolute inset-0 flex items-center justify-center font-extrabold tabular-nums ${small ? 'text-lg' : 'text-4xl'}`, 'aria-hidden': 'true' }, String(score)),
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
  const recent = Date.now() - before.at < 3_600_000;
  if (!fixed && !added) return h('p', { class: 'mt-3 text-sm text-muted' }, recent ? t('Nothing changed since the last check. Did your AI save the files?', 'Non è cambiato nulla dall\'ultimo controllo. La tua AI ha salvato i file?') : t(`Nothing changed since the check ${ago(before.at)}.`, `Non è cambiato nulla dal controllo di ${ago(before.at)}.`));
  const parts = [];
  if (fixed) parts.push(h('strong', { class: 'text-mint' }, t(`${fixed} fixed`, fixed === 1 ? '1 risolto' : `${fixed} risolti`)));
  if (added) parts.push(h('strong', { class: 'text-danger' }, t(`${added} new`, added === 1 ? '1 nuovo' : `${added} nuovi`)));
  return h('p', { class: 'mt-3 text-sm text-muted' }, `${recent ? t('Since the last check', 'Dall\'ultimo controllo') : t(`Since the check ${ago(before.at)}`, `Dal controllo di ${ago(before.at)}`)}: ${t(`from ${before.score} to ${now.score}`, `da ${before.score} a ${now.score}`)}, `, parts[0], parts[1] ? t(' and ', ' e ') : null, parts[1]);
}

function render() {
  const r = result;
  const open = r.findings.filter((f) => !f.dismissed);
  const [title, text] = verdict(r, open);
  const repeat = canRepeat(source);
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
    repeat
      ? h('button', { type: 'button', class: `${SECOND} py-3`, onclick: () => run(source, true) }, t('Check again', 'Ricontrolla'))
      : h('button', { type: 'button', class: `${SECOND} py-3`, onclick: () => (isSample || !current ? reset() : chooseNew(current)) }, isSample ? t('Check my app', 'Controlla la mia app') : t('Check the new version', 'Controlla la versione nuova')),
  );
  if (!isSample) actions.append(h('button', { type: 'button', class: 'px-2 py-3 text-sm text-muted underline hover:text-text', onclick: reset }, projects.length ? t('My apps', 'Le mie app') : t('Another app', 'Un\'altra app')));
  const hint = h('p', { id: 'paste-hint', class: 'mt-3 rounded-xl border border-mint bg-panel p-4 text-sm', role: 'status', hidden: true }, repeat ? t('Copied. Paste it into the chat of Cursor, Claude Code, Lovable or the AI you use. When it has finished, come back here and press “Check again”.', 'Copiato. Incollalo nella chat di Cursor, Claude Code, Lovable o dell\'AI che usi. Quando ha finito, torna qui e premi “Ricontrolla”.') : t('Copied. Paste it into the chat of Cursor, Claude Code, Lovable or the AI you use. When it has finished, check the new version here.', 'Copiato. Incollalo nella chat di Cursor, Claude Code, Lovable o dell\'AI che usi. Quando ha finito, controlla qui la versione nuova.'));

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

  $('results').replaceChildren(summary, ...(current ? [kept()] : []), actions, hint, ...notes, chips, list, ...(restore ? [restore] : []), after(r, isSample));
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
        h('span', { class: `text-sm font-bold ${s.text}` }, s.one, f.needsReview ? h('span', { class: 'ml-2 font-semibold text-muted' }, t('to verify', 'da verificare')) : null),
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
  if (current) await remember(amendLast(current, result));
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
  removed = null;
  target = null;
  rows.clear();
  show('start');
  scrollTo({ top: 0 });
}

// ---------- le mie app ----------

const relative = new Intl.RelativeTimeFormat(IT ? 'it' : 'en', { numeric: 'auto' });
/** "3 giorni fa", "ieri", "adesso". */
function ago(at) {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return t('just now', 'poco fa');
  if (minutes < 60) return relative.format(-minutes, 'minute');
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return relative.format(-Math.round(minutes / 60), 'hour');
  return days < 60 ? relative.format(-days, 'day') : relative.format(-Math.round(days / 30), 'month');
}

const tone = (score) => (score >= 80 ? 'text-mint' : score >= 50 ? 'text-warn' : 'text-danger');

/** Una barretta per ogni controllo: si vede a colpo d'occhio se l'app migliora. */
function history(checks) {
  const shown = checks.slice(-12);
  const first = shown[0].score;
  const last = shown.at(-1).score;
  return h(
    'svg',
    { viewBox: '0 0 118 36', class: 'h-9 w-[118px] shrink-0', role: 'img', 'aria-label': shown.length === 1 ? t('1 check so far', '1 controllo finora') : t(`Last ${shown.length} checks, from ${first} to ${last}`, `Ultimi ${shown.length} controlli, da ${first} a ${last}`) },
    Array.from({ length: 12 }, (_, i) => {
      const check = shown[i - (12 - shown.length)];
      const height = check ? Math.max(4, Math.round(check.score * 0.36)) : 4;
      return h('rect', { x: i * 10, y: 36 - height, width: 7, height, rx: 2, fill: 'currentColor', class: check ? tone(check.score) : 'text-line' });
    }),
  );
}

function status(check) {
  if (check.urgent) return h('span', { class: 'text-danger' }, check.urgent === 1 ? t('1 thing to fix', '1 cosa da correggere') : t(`${check.urgent} things to fix`, `${check.urgent} cose da correggere`));
  if (check.unsure) return h('span', { class: 'text-warn' }, check.unsure === 1 ? t('1 thing to verify', '1 cosa da verificare') : t(`${check.unsure} things to verify`, `${check.unsure} cose da verificare`));
  return h('span', { class: 'text-mint' }, check.total ? t('Nothing urgent', 'Niente di urgente') : t('No problems found', 'Nessun problema trovato'));
}

/** Mentre si ricontrollano tutte: id dell'app -> "busy" oppure il messaggio d'errore. */
const rows = new Map();
let removed = null;
const WEEK = 7 * 86_400_000;

function renderProjects() {
  const undone = removed ? h('p', { class: 'mt-3 text-sm text-muted', role: 'status' }, t(`${removed.name} removed from this list. `, `${removed.name} tolta dalla lista. `), h('button', { type: 'button', class: 'font-semibold text-mint underline', onclick: undo }, t('Undo', 'Annulla'))) : null;
  if (!projects.length) return $('projects').replaceChildren(...(undone ? [undone] : []));
  const last = projects.map((p) => p.checks.at(-1));
  const urgent = last.filter((c) => c.urgent).length;
  const old = last.filter((c) => Date.now() - c.at > WEEK).length;
  const line = urgent ? (projects.length === 1 ? t('It has something to fix before you publish.', 'C\'è qualcosa da correggere prima di pubblicare.') : t(`${urgent} of ${projects.length} ${urgent === 1 ? 'needs' : 'need'} a fix before you publish.`, urgent === 1 ? `1 su ${projects.length} ha qualcosa da correggere prima di pubblicare.` : `${urgent} su ${projects.length} hanno qualcosa da correggere prima di pubblicare.`)) : t('Nothing urgent right now.', 'Niente di urgente, per ora.');
  const many = projects.filter(canRepeat).length > 1;
  $('projects').replaceChildren(
    ...[
    h(
      'div',
      { class: 'flex flex-wrap items-end justify-between gap-4 sm:flex-nowrap' },
      h('div', {}, h('h1', { class: 'text-3xl font-extrabold tracking-tight sm:text-4xl' }, t('My apps', 'Le mie app')), h('p', { class: 'mt-2 text-muted' }, line, old ? t(' New package problems come out every day: check the older ones again.', ' Ogni giorno escono problemi nuovi nei pacchetti: ricontrolla le più vecchie.') : null)),
      many ? h('button', { type: 'button', class: `${SECOND} min-h-11 shrink-0`, disabled: busy, onclick: checkAll }, busy ? t('Checking…', 'Controllo…') : t('Check all again', 'Ricontrolla tutte')) : null,
    ),
    h('ul', { class: 'mt-6 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel' }, sorted(projects).map(row)),
    undone,
    h('p', { class: 'mt-3 text-sm text-muted' }, t('This list stays on this device. We never see it.', 'Questa lista resta su questo dispositivo. Noi non la vediamo.'), IOS_BROWSER ? t(' To keep it, add the page to your Home Screen: Share, then Add to Home Screen.', ' Per non perderla aggiungi la pagina alla schermata Home: Condividi, poi Aggiungi alla schermata Home.') : null),
    h('h2', { class: 'mt-12 text-xl font-bold' }, t('Check another app', 'Controlla un\'altra app')),
    ].filter(Boolean),
  );
}

function row(p) {
  const check = p.checks.at(-1);
  const state = rows.get(p.id);
  const where = { github: p.repo && `${p.repo.owner}/${p.repo.repo}`, handle: t('Folder on this computer', 'Cartella su questo computer') }[p.kind] ?? t('ZIP or uploaded folder', 'ZIP o cartella caricata');
  return h(
    'li',
    { class: 'flex flex-wrap items-center gap-x-5 gap-y-4 p-4 sm:flex-nowrap sm:p-5' },
    ring(check.score, true),
    h(
      'div',
      { class: 'min-w-0 flex-1 basis-40' },
      h('p', { class: 'truncate font-semibold', title: p.name }, p.name),
      h('p', { class: 'truncate text-sm text-muted', title: where }, where),
      h('p', { class: 'mt-1 text-sm font-medium', role: 'status' }, state === 'busy' ? h('span', { class: 'text-muted' }, t('Checking…', 'Controllo…')) : state ? h('span', { class: 'text-warn' }, state) : status(check)),
    ),
    h('div', { class: 'flex w-full items-end justify-between gap-4 sm:w-auto sm:flex-col sm:items-end sm:gap-1' }, history(p.checks), h('p', { class: 'text-xs text-muted' }, t(`Checked ${ago(check.at)}`, `Controllata ${ago(check.at)}`))),
    h(
      'div',
      { class: 'flex w-full items-center gap-2 sm:w-auto' },
      h('button', { type: 'button', class: `${SECOND} min-h-11 flex-1 sm:w-36 sm:flex-none`, disabled: busy, 'aria-label': canRepeat(p) ? t(`Check ${p.name} again`, `Ricontrolla ${p.name}`) : t(`Choose the new version of ${p.name}`, `Scegli la versione nuova di ${p.name}`), onclick: () => (canRepeat(p) ? repeatSaved(p) : chooseNew(p)) }, canRepeat(p) ? t('Check again', 'Ricontrolla') : t('New version', 'Versione nuova')),
      h('button', { type: 'button', class: 'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-line hover:text-text', disabled: busy, 'aria-label': t(`Remove ${p.name} from this list`, `Togli ${p.name} dalla lista`), onclick: () => forget(p) }, h('svg', { viewBox: '0 0 16 16', class: 'h-4 w-4', 'aria-hidden': 'true' }, h('path', { d: 'M3.5 3.5l9 9m0-9l-9 9', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', fill: 'none' }))),
    ),
  );
}

const sourceOf = (p) => (p.kind === 'github' ? { kind: 'github', repo: p.repo } : { kind: 'handle', handle: p.handle });

/** Dopo aver chiuso il browser il permesso di leggere la cartella va chiesto di nuovo. */
async function allowed(p) {
  return p.kind !== 'handle' || (await p.handle.requestPermission({ mode: 'read' })) === 'granted';
}

async function repeatSaved(p) {
  try {
    if (!(await allowed(p))) return fail('permission');
  } catch {
    return fail('folder');
  }
  target = p.id;
  await run(sourceOf(p));
}

function chooseNew(p) {
  target = p.id;
  $(p.kind === 'zip' ? 'zip-input' : 'folder-input').click();
}

async function checkAll() {
  if (busy) return;
  busy = true;
  $('error').hidden = true;
  rows.clear();
  const list = sorted(projects).filter(canRepeat);
  const ready = [];
  // I permessi si chiedono tutti all'inizio, finché vale il clic.
  for (const p of list) {
    if (await allowed(p).catch(() => false)) ready.push(p);
    else rows.set(p.id, t('The browser cannot read this folder.', 'Il browser non può leggere questa cartella.'));
  }
  for (const p of ready) {
    rows.set(p.id, 'busy');
    renderProjects();
    try {
      let { result: found } = await ask({ type: 'check', source: sourceOf(p), lang: IT ? 'it' : 'en', offline: !$('packages').checked });
      if (p.dismissed.length) ({ result: found } = await ask({ type: 'view', dismissed: p.dismissed }));
      if (found.score !== null) await remember(addCheck(p, found, Date.now()));
      rows.delete(p.id);
    } catch (err) {
      rows.set(p.id, err.code === 'repo-limit' ? t('GitHub asks to wait an hour.', 'GitHub chiede di aspettare un\'ora.') : err.code === 'repo-not-found' ? t('GitHub does not show it any more.', 'GitHub non la mostra più.') : t('Could not read it. Try again.', 'Lettura non riuscita. Riprova.'));
    }
  }
  current = null;
  busy = false;
  renderProjects();
}

async function forget(p) {
  await remove(p.id);
  projects = projects.filter((x) => x.id !== p.id);
  rows.delete(p.id);
  removed = p;
  show('start');
  // Senza app la lista sparisce, ma "Annulla" deve restare raggiungibile.
  $('projects').hidden = false;
  $('projects').querySelector('[role=status] button')?.focus({ preventScroll: true });
}

async function undo() {
  const p = removed;
  removed = null;
  if (await save(p)) projects = [...projects, p];
  show('start');
}

/** Sotto il risultato: dove è salvato, com'è andata finora, e come non salvarlo. */
function kept() {
  return h(
    'div',
    { class: 'mt-3 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl border border-line px-5 py-4 text-sm text-muted' },
    current.checks.length > 1 ? history(current.checks) : null,
    h('p', { class: 'min-w-0 flex-1 basis-56' }, t('Saved in My apps, only on this device: the score, not your code.', 'Salvata in Le mie app, solo su questo dispositivo: il voto, non il tuo codice.')),
    h(
      'button',
      {
        type: 'button',
        class: 'py-2 underline hover:text-text',
        onclick: async () => {
          await remove(current.id);
          projects = projects.filter((p) => p.id !== current.id);
          current = null;
          source.forget = true;
          render();
        },
      },
      t('Do not save', 'Non salvare'),
    ),
  );
}

// ---------- app installata ----------

const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
/** Su iPhone e iPad non c'è un pulsante per installare: si passa dal menu Condividi. */
const IOS_BROWSER = navigator.standalone === false;

let installer;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installer = e;
  $('install').hidden = STANDALONE;
});
$('install').addEventListener('click', async () => {
  $('install').hidden = true;
  await installer?.prompt();
});
addEventListener('appinstalled', () => ($('install').hidden = true));

// ---------- scelta dei file ----------

$('pick-folder').addEventListener('click', async () => {
  target = null;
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
$('pick-zip').addEventListener('click', () => {
  target = null;
  $('zip-input').click();
});
for (const id of ['folder-input', 'zip-input']) $(id).addEventListener('cancel', () => (target = null));
$('zip-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) void run({ kind: 'zip', file });
});
$('github').addEventListener('submit', (e) => {
  e.preventDefault();
  target = null;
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
  target = null;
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

// Un indirizzo già pronto: dal link (?repo=) o condiviso da un'altra app del telefono (?url=, ?text=).
const query = new URLSearchParams(location.search);
const shared = ['repo', 'url', 'text'].map((k) => parseRepo(query.get(k)?.match(/(?:https?:\/\/)?github\.com\/\S+/)?.[0] ?? query.get(k) ?? '')).find(Boolean);
if (shared) $('repo').value = `github.com/${shared.owner}/${shared.repo}`;

projects = await all();
if (projects.length && !busy && !$('start').hidden) show('start');
