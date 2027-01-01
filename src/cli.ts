#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { detectLang, getLang, setLang, tr } from './core/i18n.ts';
import { maskSecret } from './core/mask.ts';
import { SEVERITY_RANK, type Finding, type Severity } from './core/types.ts';
import { HOMEPAGE } from './core/util.ts';
import { HookError, installHook, uninstallHook } from './hook.ts';
import { proCallToAction } from './pro/config.ts';
import { loadBrand, renderHtmlReport, writeHtmlReport, type ReportBrand } from './pro/html-report.ts';
import {
  activateLicense,
  deactivateLicense,
  getLicenseState,
  LicenseError,
  readStored,
  type LicenseState,
} from './pro/license.ts';
import { postPrComment, renderPrComment } from './pro/pr-comment.ts';
import { syncMonitorIssue, writeMonitorWorkflow } from './pro/monitor.ts';
import { planFixes } from './pro/fix.ts';
import { addedLinesSince, appendHistory, compare, entryFor, introducedBy, loadHistory, renderComparison, renderHistory } from './pro/history.ts';
import { createInterface } from 'node:readline/promises';
import { buildSarif, writeSarif } from './pro/sarif.ts';
import { runUrlScan, SiteVerificationError } from './pro/scan-url/index.ts';
import { initSite, loadSiteKey, WELL_KNOWN_PATH } from './pro/scan-url/site-key.ts';
import { renderFixPrompts, writeFixPrompts } from './report/fix-prompts.ts';
import { buildEditorReport, currentFindings, fixId, sameAsLast } from './report/editor.ts';
import { buildJsonReport, writeJsonReport } from './report/json.ts';
import { renderTerminal } from './report/terminal.ts';
import { renderBadge, writeBadge } from './report/badge.ts';
import { runScan } from './scan.ts';
import { runStagedScan } from './staged.ts';

class UsageError extends Error {}

const EXIT_BLOCK_COMMIT = 3;
const NPX = 'npx github:vibewarden-app/vibewarden';

const VERSION = readVersion();

function help(): string {
  return tr(
    `vibewarden: finds security problems in apps built with AI.
Everything runs locally: your code never leaves your computer.

Usage:
  vibewarden scan [folder] [options]

Scan options:
  --fail-on <severity>  critical | high | medium | low | none (default: high).
                        Exits with code 1 if it finds problems of this severity or worse.
  --no-history          Do not scan the git history (the last 1,000 commits).
  --offline             No network calls (skips the dependency check on OSV.dev).
  --report <file>       Where to save the JSON report (default: <folder>/vibewarden-report.json).
  --no-report           Do not save the JSON report.
  --prompts <file>      Where to save the fix prompts (default: <folder>/fix-prompts.md).
  --no-prompts          Do not create fix-prompts.md.
  --json                Print the JSON report instead of the readable one.
  --html                HTML report (<folder>/vibewarden-report.html).
  --html-file <file>    HTML report at a path of your choice.
  --sarif               SARIF file for GitHub Code Scanning (<folder>/vibewarden.sarif).
  --sarif-file <file>   SARIF file at a path of your choice.
  --pr-comment          Inside GitHub Actions: summary comment on the pull request.
  --badge               Writes vibewarden-badge.svg with today's score, to show in your README.
  --issue               Pro, inside GitHub Actions: keeps one issue with the problems found up to date
                        and notifies you when new ones appear (see monitor-setup).
  --no-color            Turn off colours.
  --staged              Check only staged files (secrets and .env), with no network and no files
                        written. This is what the pre-commit hook uses.

Passive check of your published site:
  vibewarden init [folder]       Creates the site key and the verification file to publish
                                     at https://<your-site>${WELL_KNOWN_PATH}
  vibewarden scan-url <url>      GET requests only, at most 50 and one per second, and only
                                     if the site exposes this computer's verification file.
    --key-dir <folder>               Folder where you ran init (default: the current one).
    --active                         Pro: also checks whether the site's Supabase or Firebase data can be
                                     read by anyone, using only the site's public keys. Read-only, at most
                                     25 more requests; values are never shown or saved.
    --html                           Also the HTML report.
    --fail-on, --json, --no-report, --no-color   Same as scan.

Pro (commercial use: at work, in a company, for clients; needs a licence):
  --brand <name>        HTML report with your name or your agency's, instead of VibeWarden's.
  --brand-logo <file>   Your logo in the report (PNG, JPG or SVG, up to 200 KB).
  --client <name>       Client the report is prepared for.
  vibewarden activate <key>      Activates Pro on this computer.
  vibewarden license             Shows the licence status.
  vibewarden deactivate          Frees the activation (to use it on another computer).
  In CI: set the VIBEWARDEN_LICENSE variable (as a secret).

History (Pro):
  vibewarden history [folder]          Score and problems of the last scans; every scan also shows what
                                       changed since the previous one. Kept in VibeWarden's settings folder.

Automatic fixes (Pro):
  vibewarden fix [folder]              Shows the safe fixes (.env out of git, .gitignore, secrets moved to
                                       environment variables, Supabase RLS migration) and applies the ones
                                       you confirm. --yes applies them all, --dry-run only lists them.

Weekly monitoring (Pro):
  vibewarden monitor-setup [folder]    Writes a GitHub workflow that checks the repository every Monday
                                       and keeps one issue up to date (--force to overwrite it).

Pre-commit hook:
  vibewarden install-hook [folder]     Blocks commits that contain secrets or .env files.
  vibewarden uninstall-hook [folder]   Removes the hook (the rest of an existing hook stays).

Other:
  --lang <en|it>        Language of messages and reports (default: your computer's).
  --version             Shows the version.
  help                  Shows this help.

Exit codes: 0 = ok, 1 = problems above the threshold, 2 = error,
3 = commit to block (only with --staged).
`,
    `vibewarden: trova i problemi di sicurezza nelle app create con l'AI.
Tutto gira in locale: il tuo codice non lascia mai il tuo computer.

Uso:
  vibewarden scan [cartella] [opzioni]

Opzioni di scan:
  --fail-on <gravità>   critica | alta | media | bassa | nessuna (default: alta).
                        Esce con codice 1 se trova problemi di questa gravità o superiore.
  --no-history          Non analizzare la cronologia git (gli ultimi 1.000 commit).
  --offline             Nessuna chiamata di rete (salta il controllo delle dipendenze su OSV.dev).
  --report <file>       Dove salvare il report JSON (default: <cartella>/vibewarden-report.json).
  --no-report           Non salvare il report JSON.
  --prompts <file>      Dove salvare i prompt di correzione (default: <cartella>/fix-prompts.md).
  --no-prompts          Non generare fix-prompts.md.
  --json                Stampa il report JSON invece di quello leggibile.
  --html                Report HTML (<cartella>/vibewarden-report.html).
  --html-file <file>    Report HTML in un percorso a scelta.
  --sarif               File SARIF per GitHub Code Scanning (<cartella>/vibewarden.sarif).
  --sarif-file <file>   File SARIF in un percorso a scelta.
  --pr-comment          Dentro GitHub Actions: commento riassuntivo sulla pull request.
  --badge               Scrive vibewarden-badge.svg con il punteggio di oggi, da mostrare nel README.
  --issue               Pro, dentro GitHub Actions: tiene aggiornata una issue con i problemi trovati
                        e ti avvisa quando ne compaiono di nuovi (vedi monitor-setup).
  --no-color            Disattiva i colori.
  --staged              Controlla solo i file in stage (segreti e .env), senza rete né file
                        scritti. È quello che usa l'hook pre-commit.

Controllo passivo del tuo sito pubblicato:
  vibewarden init [cartella]     Crea la chiave del sito e il file di verifica da pubblicare
                                     in https://<tuo-sito>${WELL_KNOWN_PATH}
  vibewarden scan-url <url>      Solo richieste GET, al massimo 50 e una al secondo, e solo
                                     se il sito espone il file di verifica di questo computer.
    --key-dir <cartella>             Cartella in cui hai eseguito init (default: quella corrente).
    --active                         Pro: verifica anche se i dati Supabase o Firebase del sito sono
                                     leggibili da chiunque, con le sole chiavi pubbliche del sito. Solo
                                     lettura, al massimo 25 richieste in più; i valori non vengono mai
                                     mostrati né salvati.
    --html                           Anche il report HTML.
    --fail-on, --json, --no-report, --no-color   Come per scan.

Pro (uso commerciale: al lavoro, in azienda, per i clienti; richiede una licenza):
  --brand <nome>        Report HTML con il tuo nome o quello della tua agenzia, al posto di VibeWarden.
  --brand-logo <file>   Il tuo logo nel report (PNG, JPG o SVG, al massimo 200 KB).
  --client <nome>       Cliente per cui è preparato il report.
  vibewarden activate <chiave>   Attiva Pro su questo computer.
  vibewarden license             Mostra lo stato della licenza.
  vibewarden deactivate          Libera l'attivazione (per usarla su un altro computer).
  In CI: imposta la variabile VIBEWARDEN_LICENSE (come secret).

Storico (Pro):
  vibewarden history [cartella]        Punteggio e problemi delle ultime scansioni; ogni scansione mostra
                                       anche cosa è cambiato dalla precedente. Salvato nella cartella delle
                                       impostazioni di VibeWarden.

Correzione automatica (Pro):
  vibewarden fix [cartella]            Mostra le correzioni sicure (.env fuori da git, .gitignore, segreti
                                       spostati in variabili d'ambiente, migrazione RLS di Supabase) e applica
                                       quelle che confermi. --yes le applica tutte, --dry-run le elenca soltanto.

Sorveglianza settimanale (Pro):
  vibewarden monitor-setup [cartella]  Scrive un workflow GitHub che controlla il repository ogni lunedì
                                       e tiene aggiornata una issue (--force per sovrascriverlo).

Hook pre-commit:
  vibewarden install-hook [cartella]     Blocca i commit che contengono segreti o file .env.
  vibewarden uninstall-hook [cartella]   Toglie l'hook (il resto di un hook esistente resta).

Altro:
  --lang <en|it>        Lingua di messaggi e report (default: quella del computer).
  --version             Mostra la versione.
  help                  Mostra questo aiuto.

Codici di uscita: 0 = ok, 1 = problemi sopra la soglia, 2 = errore,
3 = commit da bloccare (solo con --staged).
`,
  );
}

const FAIL_ON: Record<string, Severity | 'none'> = {
  critica: 'critical',
  critical: 'critical',
  alta: 'high',
  high: 'high',
  media: 'medium',
  medium: 'medium',
  bassa: 'low',
  low: 'low',
  nessuna: 'none',
  none: 'none',
};

/** --lang vale per tutti i comandi: lo togliamo dagli argomenti prima di passarli al comando. */
function extractLang(argv: string[]): { lang?: string; rest: string[] } {
  const rest: string[] = [];
  let lang: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--lang') {
      lang = argv[i + 1];
      i++;
    } else if (arg.startsWith('--lang=')) {
      lang = arg.slice('--lang='.length);
    } else {
      rest.push(arg);
    }
  }
  return { lang, rest };
}

async function main(argv: string[]): Promise<number> {
  const { lang, rest: args } = extractLang(argv);
  if (lang !== undefined && !/^(?:en|it)$/i.test(lang)) throw new UsageError(`--lang: en | it (${lang})`);
  setLang(detectLang(lang));
  const [command, ...rest] = args;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(help());
    return 0;
  }
  if (command === '--version' || command === '-v') {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (command === 'scan') return scanCommand(rest);
  if (command === 'install-hook' || command === 'uninstall-hook') return hookCommand(command, rest);
  if (command === 'activate' || command === 'deactivate' || command === 'license') return licenseCommand(command, rest);
  if (command === 'init') return initCommand(rest);
  if (command === 'scan-url') return scanUrlCommand(rest);
  if (command === 'monitor-setup') return monitorSetupCommand(rest);
  if (command === 'fix') return fixCommand(rest);
  if (command === 'history') return historyCommand(rest);
  throw new UsageError(tr(`Unknown command: ${command}`, `Comando sconosciuto: ${command}`));
}

function parseFailOn(value: string): Severity | 'none' {
  const failOn = FAIL_ON[value.toLowerCase()];
  if (!failOn) throw new UsageError(tr(`Invalid value for --fail-on: ${value}`, `Valore non valido per --fail-on: ${value}`));
  return failOn;
}

function folderMissing(dir: string): UsageError {
  return new UsageError(tr(`The folder "${dir}" does not exist.`, `La cartella "${dir}" non esiste.`));
}

async function initCommand(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: { force: { type: 'boolean', default: false } },
  });
  const dir = path.resolve(positionals[0] ?? '.');
  if (!isDirectory(dir)) throw folderMissing(dir);
  const r = initSite(dir, values.force);
  const key = displayPath(r.keyFile);
  const lines = [
    r.created
      ? tr(`Site key created in ${key}.`, `Chiave del sito creata in ${key}.`)
      : tr(`Site key already present in ${key} (use --force to create a new one).`, `Chiave del sito già presente in ${key} (usa --force per crearne una nuova).`),
    tr('The key stays on your computer: do not publish it and do not commit it.', 'La chiave resta sul tuo computer: non pubblicarla e non committarla.'),
    '',
    tr(`Publish this text at https://<your-site>${WELL_KNOWN_PATH}:`, `Pubblica questo testo all'indirizzo https://<tuo-sito>${WELL_KNOWN_PATH}:`),
    '',
    `  ${r.line}`,
    '',
  ];
  for (const f of r.publishedFiles) lines.push(tr(`File already created for you: ${f} (deploy the site).`, `File già creato per te: ${f} (fai il deploy del sito).`));
  if (r.gitignoreUpdated) lines.push(tr('Added .vibewarden/ to .gitignore.', 'Aggiunto .vibewarden/ a .gitignore.'));
  lines.push(tr(`Then run: ${NPX} scan-url https://<your-site>`, `Poi esegui: ${NPX} scan-url https://<tuo-sito>`));
  process.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}

const BRAND_OPTIONS = {
  brand: { type: 'string' },
  'brand-logo': { type: 'string' },
  client: { type: 'string' },
} as const;

/**
 * Il marchio nel report è la funzione di Pro: senza licenza le opzioni vengono ignorate con un avviso,
 * e il report HTML resta quello standard (gratuito per tutti).
 */
async function resolveBrand(
  values: { brand?: string; 'brand-logo'?: string; client?: string },
  wantsHtml: boolean,
  offline: boolean,
): Promise<{ brand?: ReportBrand; license?: LicenseState }> {
  const asked = values.brand !== undefined || values['brand-logo'] !== undefined || values.client !== undefined;
  if (!asked) return {};
  if (!wantsHtml) {
    process.stderr.write(tr('--brand, --brand-logo and --client apply to the HTML report: add --html.\n', '--brand, --brand-logo e --client valgono per il report HTML: aggiungi --html.\n'));
    return {};
  }
  const license = await getLicenseState({ offline });
  if (!license.pro) {
    process.stderr.write(
      tr(
        `Report with your brand: Pro feature, not applied (${license.reason}). The standard HTML report is created anyway.\n`,
        `Report con il tuo marchio: funzione Pro, non applicata (${license.reason}). Il report HTML standard viene creato comunque.\n`,
      ) + `${proCallToAction()}\n`,
    );
    return { license };
  }
  try {
    return { brand: loadBrand({ name: values.brand, logoFile: values['brand-logo'], client: values.client }), license };
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
}

async function fixCommand(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: { yes: { type: 'boolean', short: 'y', default: false }, 'dry-run': { type: 'boolean', default: false }, only: { type: 'string' } },
  });
  if (positionals.length > 1) throw new UsageError(tr('Usage: vibewarden fix [folder] [--yes] [--dry-run]', 'Uso: vibewarden fix [cartella] [--yes] [--dry-run]'));
  const root = path.resolve(positionals[0] ?? '.');
  if (!isDirectory(root)) throw folderMissing(root);

  process.stderr.write(tr('Scanning the project…\n', 'Analisi del progetto…\n'));
  const result = await runScan({ root, history: false, offline: true, userAgent: `VibeWarden/${VERSION}` });
  const only = values.only?.split(',').map((x) => x.trim()).filter(Boolean);
  const actions = planFixes(root, result.findings).filter((a) => !only || only.includes(fixId(a)));
  const manual = result.findings.filter((f) => !actions.some((a) => a.ruleIds.includes(f.ruleId)));
  if (actions.length === 0) {
    process.stdout.write(
      tr(
        `No automatic fix available (${result.findings.length} problems found). Run "vibewarden scan": fix-prompts.md has a prompt for each one.\n`,
        `Nessuna correzione automatica disponibile (${result.findings.length} problemi trovati). Esegui "vibewarden scan": fix-prompts.md ha un prompt per ciascuno.\n`,
      ),
    );
    return 0;
  }

  process.stdout.write(tr(`Automatic fixes available: ${actions.length}\n\n`, `Correzioni automatiche disponibili: ${actions.length}\n\n`));
  actions.forEach((a, i) => process.stdout.write(`  ${i + 1}. ${a.summary}\n`));
  process.stdout.write('\n');

  const license = values['dry-run'] ? null : await getLicenseState({ offline: false });
  if (values['dry-run'] || !license?.pro) {
    if (license && !license.pro) {
      process.stdout.write(
        tr(`Applying them is a Pro feature (${license.reason}). Nothing was changed.\n`, `Applicarle è una funzione Pro (${license.reason}). Non è stato cambiato nulla.\n`) + `${proCallToAction()}\n`,
      );
    } else {
      process.stdout.write(tr('Dry run: nothing was changed.\n', 'Prova senza modifiche: non è stato cambiato nulla.\n'));
    }
    return 0;
  }
  if (!values.yes && !process.stdin.isTTY) {
    throw new UsageError(tr('Not an interactive terminal: add --yes to apply every fix, or --dry-run to only list them.', 'Il terminale non è interattivo: aggiungi --yes per applicare tutte le correzioni, oppure --dry-run per elencarle soltanto.'));
  }

  const rl = values.yes ? null : createInterface({ input: process.stdin, output: process.stdout });
  const applied: typeof actions = [];
  try {
    for (const [i, a] of actions.entries()) {
      if (rl) {
        const answer = (await rl.question(tr(`Apply ${i + 1}? [y/N] `, `Applico la ${i + 1}? [s/N] `))).trim().toLowerCase();
        if (!['y', 'yes', 's', 'si', 'sì'].includes(answer)) continue;
      }
      try {
        a.apply();
        applied.push(a);
        process.stdout.write(`  ✓ ${a.summary}\n`);
      } catch (err) {
        process.stdout.write(`  ✗ ${a.summary}: ${err instanceof Error ? err.message : String(err)}\n`);
      }
    }
  } finally {
    rl?.close();
  }

  const afterwards = [...new Set(applied.map((a) => a.afterwards).filter((x): x is string => Boolean(x)))];
  process.stdout.write(tr(`\nApplied ${applied.length} of ${actions.length}.\n`, `\nApplicate ${applied.length} su ${actions.length}.\n`));
  if (afterwards.length) {
    process.stdout.write(tr('\nStill to do by hand:\n', '\nDa fare ancora a mano:\n'));
    for (const line of afterwards) process.stdout.write(`  - ${line}\n`);
  }
  if (manual.length) {
    process.stdout.write(
      tr(
        `\n${manual.length} problems need judgement: run "vibewarden scan" and use the prompts in fix-prompts.md.\n`,
        `\n${manual.length} problemi richiedono una valutazione: esegui "vibewarden scan" e usa i prompt in fix-prompts.md.\n`,
      ),
    );
  }
  process.stdout.write(tr('Check the changes with "git diff" before committing.\n', 'Controlla le modifiche con "git diff" prima del commit.\n'));
  return 0;
}

async function historyCommand(args: string[]): Promise<number> {
  const { positionals } = parseArgs({ args, allowPositionals: true, strict: true, options: {} });
  if (positionals.length > 1) throw new UsageError(tr('Usage: vibewarden history [folder]', 'Uso: vibewarden history [cartella]'));
  const root = path.resolve(positionals[0] ?? '.');
  if (!isDirectory(root)) throw folderMissing(root);
  const entries = loadHistory(root);
  const license = await getLicenseState({ offline: false });
  if (!license.pro) {
    process.stdout.write(
      tr(
        `${entries.length} scans recorded for this folder. Seeing the history and what changed between scans is a Pro feature (${license.reason}).\n`,
        `${entries.length} scansioni registrate per questa cartella. Vedere lo storico e cosa è cambiato tra una scansione e l'altra è una funzione Pro (${license.reason}).\n`,
      ) + `${proCallToAction()}\n`,
    );
    return 0;
  }
  process.stdout.write(renderHistory(entries));
  return 0;
}

function monitorSetupCommand(args: string[]): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, strict: true, options: { force: { type: 'boolean', default: false } } });
  if (positionals.length > 1) throw new UsageError(tr('Usage: vibewarden monitor-setup [folder]', 'Uso: vibewarden monitor-setup [cartella]'));
  const root = path.resolve(positionals[0] ?? '.');
  if (!isDirectory(root)) throw folderMissing(root);
  let file: string;
  try {
    file = writeMonitorWorkflow(root, VERSION, getLang(), values.force);
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
  process.stdout.write(
    tr(
      `Created ${displayPath(file)}.\n\nWhat is left (once):\n  1. Add your Pro key as a repository secret named VIBEWARDEN_LICENSE (Settings > Secrets and variables > Actions).\n  2. Commit and push the file.\nEvery Monday VibeWarden checks the repository and keeps one issue up to date: you get a notification when a new problem appears.\nTo run it now: Actions > VibeWarden weekly check > Run workflow.\n`,
      `Creato ${displayPath(file)}.\n\nCosa manca (una volta sola):\n  1. Aggiungi la chiave Pro come secret del repository con il nome VIBEWARDEN_LICENSE (Settings > Secrets and variables > Actions).\n  2. Fai commit e push del file.\nOgni lunedì VibeWarden controlla il repository e tiene aggiornata una issue: ricevi una notifica quando compare un problema nuovo.\nPer provarlo subito: Actions > VibeWarden weekly check > Run workflow.\n`,
    ),
  );
  return 0;
}

async function scanUrlCommand(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      'key-dir': { type: 'string' },
      'fail-on': { type: 'string', default: 'high' },
      json: { type: 'boolean', default: false },
      html: { type: 'boolean', default: false },
      'no-report': { type: 'boolean', default: false },
      'no-color': { type: 'boolean', default: false },
      active: { type: 'boolean', default: false },
      editor: { type: 'boolean', default: false },
      ...BRAND_OPTIONS,
    },
  });
  const url = positionals[0];
  if (!url || positionals.length > 1) throw new UsageError(tr('Usage: vibewarden scan-url <url>', 'Uso: vibewarden scan-url <url>'));
  const failOn = parseFailOn(values['fail-on']);

  const keyDir = path.resolve(values['key-dir'] ?? '.');
  const siteKey = loadSiteKey(keyDir);
  if (!siteKey) {
    const where = path.join(keyDir, '.vibewarden');
    throw new UsageError(
      tr(
        `No site key in ${where}: first run "vibewarden init" in the project folder and publish the file it shows.`,
        `Nessuna chiave del sito in ${where}: esegui prima "vibewarden init" nella cartella del progetto e pubblica il file indicato.`,
      ),
    );
  }
  const { brand, license: brandLicense } = await resolveBrand(values, values.html, false);

  // La verifica attiva è Pro: senza licenza il controllo passivo si fa comunque.
  let active = false;
  if (values.active) {
    const license = brandLicense ?? (await getLicenseState({ offline: false }));
    if (license.pro) {
      active = true;
    } else {
      process.stderr.write(
        tr(
          `Active check (--active): Pro feature, not run (${license.reason}). The passive check runs anyway.\n`,
          `Verifica attiva (--active): funzione Pro, non eseguita (${license.reason}). Il controllo passivo viene fatto comunque.\n`,
        ) + `${proCallToAction()}\n`,
      );
    }
  }

  let result;
  try {
    result = await runUrlScan({
      url,
      siteKey,
      active,
      userAgent: `VibeWardenBot/${VERSION} (+${HOMEPAGE}/bot)`,
      onProgress: (message) => process.stderr.write(`${message}\n`),
    });
  } catch (err) {
    if (err instanceof SiteVerificationError) throw new UsageError(err.message);
    throw err;
  }

  if (values.editor) {
    const license = await getLicenseState({ offline: false });
    process.stdout.write(`${JSON.stringify(buildEditorReport(result, VERSION, { license, fixes: [], history: [] }))}\n`);
    return 0;
  }

  const cwd = process.cwd();
  const report = buildJsonReport(result, VERSION);
  const extraOutputs: string[] = [];
  if (!values['no-report']) {
    writeJsonReport(path.join(cwd, 'vibewarden-url-report.json'), report);
    writeFixPrompts(path.join(cwd, 'fix-prompts-url.md'), renderFixPrompts(result, VERSION));
    extraOutputs.push(tr('JSON report', 'Report JSON') + ': vibewarden-url-report.json');
    if (values.html) {
      writeHtmlReport(path.join(cwd, 'vibewarden-url-report.html'), renderHtmlReport(result, VERSION, brand, { owasp: active }));
      extraOutputs.push(tr('HTML report', 'Report HTML') + ': vibewarden-url-report.html');
    }
  }
  const color = !values['no-color'] && process.stdout.isTTY && !('NO_COLOR' in process.env);
  if (values.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(
      renderTerminal(result, {
        color,
        version: VERSION,
        promptsPath: values['no-report'] ? undefined : 'fix-prompts-url.md',
        extraOutputs,
      }),
    );
  }
  if (failOn === 'none') return 0;
  return exceeds(result.findings, failOn) ? 1 : 0;
}

async function scanCommand(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      offline: { type: 'boolean', default: false },
      'no-history': { type: 'boolean', default: false },
      'fail-on': { type: 'string', default: 'high' },
      report: { type: 'string' },
      'no-report': { type: 'boolean', default: false },
      prompts: { type: 'string' },
      'no-prompts': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      'no-color': { type: 'boolean', default: false },
      editor: { type: 'boolean', default: false },
      staged: { type: 'boolean', default: false },
      html: { type: 'boolean', default: false },
      'html-file': { type: 'string' },
      sarif: { type: 'boolean', default: false },
      'sarif-file': { type: 'string' },
      'pr-comment': { type: 'boolean', default: false },
      issue: { type: 'boolean', default: false },
      badge: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      ...BRAND_OPTIONS,
    },
  });
  if (values.help) {
    process.stdout.write(help());
    return 0;
  }
  if (positionals.length > 1) throw new UsageError(tr('Give only one folder to scan.', 'Indica una sola cartella da analizzare.'));
  const failOn = parseFailOn(values['fail-on']);
  const root = path.resolve(positionals[0] ?? '.');
  if (!isDirectory(root)) throw folderMissing(root);
  const color = !values['no-color'] && process.stdout.isTTY && !('NO_COLOR' in process.env);

  if (values.staged) {
    const result = await runStagedScan(root);
    process.stdout.write(renderTerminal(result, { color, version: VERSION, staged: true }));
    const blocked = failOn !== 'none' && exceeds(result.findings, failOn);
    if (blocked) {
      process.stderr.write(
        tr(
          'Commit blocked by vibewarden: remove the secrets from the files above (or unstage the .env file with\n' +
            '"git restore --staged <file>"). If you are sure it is a false alarm: git commit --no-verify\n',
          'Commit bloccato da vibewarden: togli i segreti dai file qui sopra (o il file .env dallo stage con\n' +
            '"git restore --staged <file>"). Se sei sicuro che sia un falso allarme: git commit --no-verify\n',
        ),
      );
    }
    // Codice dedicato: l'hook deve distinguere "segreti trovati" da un npx fallito (che esce con 1).
    return blocked ? EXIT_BLOCK_COMMIT : 0;
  }

  const wantsHtml = values.html || values['html-file'] !== undefined;
  const wantsSarif = values.sarif || values['sarif-file'] !== undefined;
  const { brand } = await resolveBrand(values, wantsHtml, values.offline);
  const askedBrand = values.brand !== undefined || values['brand-logo'] !== undefined || values.client !== undefined;

  const result = await runScan({
    root,
    history: !values['no-history'],
    offline: values.offline,
    userAgent: `vibewarden/${VERSION} (+${HOMEPAGE})`,
  });
  const report = buildJsonReport(result, VERSION);

  let reportPath: string | undefined;
  if (!values['no-report'] && !values.editor) {
    reportPath = values.report ? path.resolve(values.report) : path.join(root, 'vibewarden-report.json');
    writeJsonReport(reportPath, report);
  }
  let promptsPath: string | undefined;
  if (!values['no-prompts'] && !values.editor && !result.noCode) {
    promptsPath = values.prompts ? path.resolve(values.prompts) : path.join(root, 'fix-prompts.md');
    writeFixPrompts(promptsPath, renderFixPrompts(result, VERSION));
  }

  // Per l'estensione di VS Code e Cursor: un solo JSON con tutto, nessun file scritto nel progetto.
  if (values.editor) {
    const previous = loadHistory(root);
    const entry = entryFor(result, root);
    if (!result.noCode && !sameAsLast(previous.at(-1), entry)) {
      try {
        appendHistory(root, entry);
      } catch {
        // Lo storico è un di più.
      }
    }
    const editorReport = buildEditorReport(result, VERSION, {
      license: await getLicenseState({ offline: values.offline }),
      fixes: planFixes(root, currentFindings(result.findings)),
      history: loadHistory(root),
    });
    process.stdout.write(`${JSON.stringify(editorReport)}\n`);
    return 0;
  }

  const extraOutputs: string[] = [];
  if (wantsHtml && !result.noCode) {
    const file = values['html-file'] ? path.resolve(values['html-file']) : path.join(root, 'vibewarden-report.html');
    const owasp = (await getLicenseState({ offline: true })).pro;
    writeHtmlReport(file, renderHtmlReport(result, VERSION, brand, { owasp }));
    extraOutputs.push(`${tr('HTML report', 'Report HTML')}: ${displayPath(file)}`);
  }
  if (wantsSarif) {
    const file = values['sarif-file'] ? path.resolve(values['sarif-file']) : path.join(root, 'vibewarden.sarif');
    writeSarif(file, buildSarif(result, VERSION, repositoryPrefix(root)));
    extraOutputs.push(`SARIF: ${displayPath(file)}`);
  }
  if (values['pr-comment']) {
    try {
      // Pro: separa i problemi aggiunti dalla PR (righe nuove) da quelli già presenti.
      let introduced;
      const base = process.env.GITHUB_BASE_REF;
      if (base && (await getLicenseState({ offline: false })).pro) {
        const added = addedLinesSince(root, base);
        if (added) introduced = introducedBy(result.findings, added);
      }
      extraOutputs.push(await postPrComment(renderPrComment(result, VERSION, introduced)));
    } catch (err) {
      process.stderr.write(
        tr('Pull request comment not posted: ', 'Commento sulla PR non pubblicato: ') + `${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
  }

  if (values.badge && !result.noCode) {
    const badgeFile = path.join(root, 'vibewarden-badge.svg');
    writeBadge(badgeFile, renderBadge(result.score, new Date()));
    extraOutputs.push(tr(`Badge: ${displayPath(badgeFile)} (add it to your README: ![VibeWarden](vibewarden-badge.svg))`, `Badge: ${displayPath(badgeFile)} (aggiungilo al README: ![VibeWarden](vibewarden-badge.svg))`));
  }

  // Storico: confronto con la scansione precedente (Pro) e nuova voce (solo sul computer, non in CI).
  const previousScan = loadHistory(root).at(-1);
  const comparison = result.noCode ? null : compare(previousScan, result);
  if (comparison && !values.json && (await getLicenseState({ offline: true })).pro) extraOutputs.push(...renderComparison(comparison, result.score));
  if (!process.env.CI && !result.noCode) {
    try {
      appendHistory(root, entryFor(result, root));
    } catch {
      // Lo storico è un di più: un errore di scrittura non deve far fallire la scansione.
    }
  }

  if (values.issue) {
    const license = await getLicenseState({ offline: false });
    if (!license.pro) {
      process.stderr.write(
        tr(`Monitoring issue (--issue): Pro feature, skipped (${license.reason}).\n`, `Issue di sorveglianza (--issue): funzione Pro, saltata (${license.reason}).\n`) + `${proCallToAction()}\n`,
      );
    } else {
      try {
        extraOutputs.push(await syncMonitorIssue(result, VERSION));
      } catch (err) {
        process.stderr.write(tr('Monitoring issue not updated: ', 'Issue di sorveglianza non aggiornata: ') + `${err instanceof Error ? err.message : String(err)}\n`);
      }
    }
  }

  if (values.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(
      renderTerminal(result, {
        color,
        version: VERSION,
        reportPath: reportPath ? displayPath(reportPath) : undefined,
        promptsPath: promptsPath ? displayPath(promptsPath) : undefined,
        extraOutputs,
        root,
        nextSteps: !process.env.CI,
        // Un solo suggerimento, e solo a chi ha appena creato un report da consegnare: niente pubblicità a ogni scansione.
        proHint:
          wantsHtml && !brand && !askedBrand
            ? tr(
                `Using VibeWarden at work or for clients? That needs Pro, which also proves which data anyone can read, fixes the safe problems for you and puts your brand on the report: ${HOMEPAGE}/#pricing`,
                `Usi VibeWarden al lavoro o per dei clienti? Serve Pro, che dimostra anche quali dati chiunque può leggere, corregge da solo i problemi sicuri e mette il tuo marchio nel report: ${HOMEPAGE}/it/#prezzi`,
              )
            : undefined,
      }),
    );
  }

  if (failOn === 'none') return 0;
  return exceeds(result.findings, failOn) ? 1 : 0;
}

function exceeds(findings: Finding[], threshold: Severity): boolean {
  return findings.some((f) => SEVERITY_RANK[f.severity] <= SEVERITY_RANK[threshold]);
}

async function hookCommand(command: 'install-hook' | 'uninstall-hook', args: string[]): Promise<number> {
  const { positionals } = parseArgs({ args, allowPositionals: true, strict: true, options: {} });
  const cwd = path.resolve(positionals[0] ?? '.');
  if (!isDirectory(cwd)) throw folderMissing(cwd);
  try {
    const message = command === 'install-hook' ? await installHook(cwd, VERSION) : await uninstallHook(cwd);
    process.stdout.write(`${message}\n`);
    return 0;
  } catch (err) {
    if (err instanceof HookError) throw new UsageError(err.message);
    throw err;
  }
}

async function licenseCommand(command: 'activate' | 'deactivate' | 'license', args: string[]): Promise<number> {
  const { positionals } = parseArgs({ args, allowPositionals: true, strict: true, options: {} });
  try {
    if (command === 'activate') {
      const key = positionals[0];
      if (!key || positionals.length > 1) throw new UsageError(tr('Usage: vibewarden activate <key>', 'Uso: vibewarden activate <chiave>'));
      const stored = await activateLicense(key);
      const masked = maskSecret(stored.key);
      process.stdout.write(
        tr(`${stored.productName} activated on this computer (key ${masked}).`, `${stored.productName} attivato su questo computer (chiave ${masked}).`) + '\n',
      );
      return 0;
    }
    if (command === 'deactivate') {
      process.stdout.write(`${await deactivateLicense()}\n`);
      return 0;
    }
    process.stdout.write(`${describeLicense(await getLicenseState({ offline: false }))}\n`);
    return 0;
  } catch (err) {
    if (err instanceof LicenseError) throw new UsageError(err.message);
    throw err;
  }
}

function describeLicense(state: LicenseState): string {
  if (!state.pro) return `${tr('Pro not active', 'Pro non attivo')}: ${state.reason}.\n${proCallToAction()}`;
  const stored = readStored();
  const parts = [tr(`${state.productName} active`, `${state.productName} attivo`)];
  if (stored && state.source !== 'env') {
    const day = stored.validatedAt.slice(0, 10);
    parts.push(tr(`key ${maskSecret(stored.key)}`, `chiave ${maskSecret(stored.key)}`), tr(`verified on ${day}`, `verificata il ${day}`));
  }
  if (state.source === 'env') parts.push(tr('key from VIBEWARDEN_LICENSE', 'chiave da VIBEWARDEN_LICENSE'));
  const until = state.expiresAt?.slice(0, 10);
  parts.push(until ? tr(`expires on ${until}`, `scade il ${until}`) : tr('no expiry', 'senza scadenza'));
  return `${parts.join(' · ')}.`;
}

/** "app/" se la cartella analizzata sta dentro un repository più grande, altrimenti "". */
function repositoryPrefix(root: string): string {
  try {
    return execFileSync('git', ['rev-parse', '--show-prefix'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

/** Percorso relativo se sta sotto la cartella corrente, altrimenti assoluto. */
function displayPath(p: string): string {
  const rel = path.relative(process.cwd(), p);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : p;
}

function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function readVersion(): string {
  // Funziona sia da src/ (sviluppo) sia da dist/ (pacchetto pubblicato): package.json è un livello sopra.
  const pkg: unknown = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  return pkg !== null && typeof pkg === 'object' && 'version' in pkg && typeof pkg.version === 'string'
    ? pkg.version
    : '0.0.0';
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${tr('Error', 'Errore')}: ${message}\n`);
    if (err instanceof UsageError || (err instanceof TypeError && 'code' in err)) {
      process.stderr.write(tr('Run "vibewarden help" to see the options.\n', 'Usa "vibewarden help" per vedere le opzioni.\n'));
    }
    process.exitCode = 2;
  },
);
