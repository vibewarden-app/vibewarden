import { formatNumber, tr } from '../core/i18n.ts';
import { styleText } from 'node:util';
import { SEVERITY_EN, severityLabel, type Finding, type Severity } from '../core/types.ts';
import type { ScanResult } from '../scan.ts';
import { countBySeverity } from './json.ts';

type Style = Parameters<typeof styleText>[0];

interface TerminalOptions {
  color: boolean;
  version: string;
  reportPath?: string;
  promptsPath?: string;
  /** Altri file generati o azioni eseguite (report HTML, SARIF, commento PR). */
  extraOutputs?: string[];
  /** Riga informativa sulle funzioni Pro, mostrata solo senza licenza. */
  proHint?: string;
  /** Cartella controllata, da mostrare a chi ha lanciato il comando nel posto sbagliato. */
  root?: string;
  /** Cosa fare dopo, in tre passi: per le persone, non per la CI. */
  nextSteps?: boolean;
  /** Modalità hook pre-commit: niente punteggio, output minimo se è tutto a posto. */
  staged?: boolean;
}

const STYLE: Record<Severity, Style> = {
  critical: ['bgRed', 'white', 'bold'],
  high: ['red', 'bold'],
  medium: ['yellow', 'bold'],
  low: ['cyan'],
};

const PLURAL_IT: Record<Severity, [string, string]> = {
  critical: ['critica', 'critiche'],
  high: ['alta', 'alte'],
  medium: ['media', 'medie'],
  low: ['bassa', 'basse'],
};

/** "3 critiche" / "3 critical": in inglese l'aggettivo non cambia al plurale. */
function countLabel(s: Severity, n: number): string {
  return `${n} ${tr(SEVERITY_EN[s], PLURAL_IT[s][n === 1 ? 0 : 1])}`;
}

export function renderTerminal(result: ScanResult, opts: TerminalOptions): string {
  const c = (style: Style, text: string) => (opts.color ? styleText(style, text) : text);
  const out: string[] = [];
  const seconds = formatNumber(result.durationMs / 1000);

  if (opts.staged) {
    if (result.findings.length === 0) {
      const where =
        result.filesScanned === 1
          ? tr('in the staged file', 'nel file in stage')
          : tr(`in the ${result.filesScanned} staged files`, `nei ${result.filesScanned} file in stage`);
      return `${c('green', tr(`vibewarden: no secrets ${where}.`, `vibewarden: nessun segreto ${where}.`))}\n`;
    }
    out.push('', c('bold', tr(`VibeWarden · pre-commit check on ${result.filesScanned} staged files`, `VibeWarden · controllo pre-commit su ${result.filesScanned} file in stage`)), '');
    for (const f of result.findings) out.push(...renderFinding(f, c));
    for (const w of result.warnings) out.push(c('yellow', `${tr('Warning', 'Avviso')}: ${w.message}`));
    return `${out.join('\n')}\n`;
  }

  out.push('');
  const subject = result.target === 'url' ? tr('site', 'sito') : tr('project', 'progetto');
  const unit = result.target === 'url' ? tr('requests to the site', 'richieste al sito') : tr('files scanned', 'file analizzati');
  out.push(
    `${c('bold', `VibeWarden ${opts.version}`)} · ${subject} ${c('bold', `"${result.projectName}"`)} · ` +
      `${result.filesScanned} ${unit} in ${seconds} s`,
  );
  out.push('');
  if (result.noCode) {
    out.push(c(['yellow', 'bold'], tr('No score: there is no code to check in this folder.', 'Nessun punteggio: in questa cartella non c\'è codice da controllare.')));
    if (opts.root) out.push(`${tr('You are here', 'Sei qui')}: ${opts.root}`);
    out.push(
      '',
      tr('Go to the folder of your project, the one with package.json, and run the command again. For example:', 'Vai nella cartella del tuo progetto, quella con package.json, e rilancia il comando. Per esempio:'),
      c('bold', `  cd ${tr('my-app', 'la-mia-app')}`),
      '',
    );
    for (const line of opts.extraOutputs ?? []) out.push(c('dim', line));
    return `${out.join('\n')}\n`;
  }
  out.push(`${tr('Score', 'Punteggio')}: ${scoreText(result.score, c)}`);
  out.push('');

  if (result.findings.length === 0) {
    out.push(c('green', tr('No problems found by the checks that ran.', 'Nessun problema trovato dai controlli eseguiti.')));
    out.push(
      c(
        'dim',
        tr(
          '(This is not a guarantee of total security: some problems only show up with other tools.)',
          '(Non è una garanzia di sicurezza totale: alcuni problemi si vedono solo con altri strumenti.)',
        ),
      ),
    );
  }
  for (const f of result.findings) out.push(...renderFinding(f, c));

  const counts = countBySeverity(result.findings);
  const summary = (Object.keys(counts) as Severity[]).map((s) => countLabel(s, counts[s])).join(' · ');
  // Con molti problemi il punteggio in alto è già uscito dallo schermo: lo ripetiamo qui.
  out.push(`${tr('Summary', 'Riepilogo')}: ${summary} · ${tr('score', 'punteggio')} ${result.score}/100`);
  if (result.ignored) {
    out.push(c('yellow', tr(`${result.ignored} problems excluded with vibewarden-ignore comments.`, `${result.ignored} problemi esclusi con commenti vibewarden-ignore.`)));
  }

  for (const w of result.warnings) out.push(c('yellow', `${tr('Warning', 'Avviso')}: ${w.message}`));
  if (opts.reportPath) out.push(c('dim', `${tr('JSON report', 'Report JSON')}: ${opts.reportPath}`));
  if (opts.promptsPath && result.findings.length > 0 && opts.nextSteps) {
    out.push(
      '',
      c('bold', tr('What to do now', 'Cosa fare adesso')),
      tr(`  1. Open ${opts.promptsPath} and copy the first prompt: the most serious problem comes first.`, `  1. Apri ${opts.promptsPath} e copia il primo prompt: il problema più grave è in cima.`),
      tr('  2. Paste it into your AI chat (Claude Code, Cursor, Lovable) and read the changes before you accept them.', '  2. Incollalo nella chat della tua AI (Claude Code, Cursor, Lovable) e leggi le modifiche prima di accettarle.'),
      tr('  3. Run this command again and watch the score.', '  3. Rilancia questo comando e guarda il punteggio.'),
      c('dim', tr('  Stuck? Ask us: https://vibewarden.app/free-check', '  Qualcosa non è chiaro? Scrivici: https://vibewarden.app/it/controllo-gratis')),
    );
  } else if (opts.promptsPath && result.findings.length > 0) {
    out.push(c('bold', tr(`Fix prompts ready to paste into Claude Code or Cursor: ${opts.promptsPath}`, `Prompt di correzione pronti da incollare in Claude Code o Cursor: ${opts.promptsPath}`)));
  }
  for (const line of opts.extraOutputs ?? []) out.push(c('dim', line));
  if (opts.proHint) out.push(c('dim', opts.proHint));
  out.push('');
  return `${out.join('\n')}\n`;
}

function renderFinding(f: Finding, c: (style: Style, text: string) => string): string[] {
  const label = { text: ` ${severityLabel(f.severity).toUpperCase()} `, style: STYLE[f.severity] };
  const where = `${f.file}${f.line ? `:${f.line}` : ''}${f.commit ? ` (commit ${f.commit})` : ''}`;
  const lines = [
    `${c(label.style, label.text)} ${c('dim', f.ruleId)} ${c('bold', f.title)}${f.needsReview ? c('yellow', tr(' [to verify]', ' [da verificare]')) : ''}`,
    `   ${c('underline', where)}`,
  ];
  if (f.secret) lines.push(`   ${tr('Secret', 'Segreto')}: ${f.secret.masked} (${f.secret.type})`);
  lines.push(`   ${c('dim', `> ${f.evidence}`)}`);
  lines.push(`   ${f.risk}`);
  lines.push('');
  return lines;
}

function scoreText(score: number, c: (style: Style, text: string) => string): string {
  const filled = Math.round(score / 5);
  const bar = '█'.repeat(filled) + '░'.repeat(20 - filled);
  if (score >= 80) return c(['green', 'bold'], `${score}/100 ${bar} ${tr('good', 'buono')}`);
  if (score >= 50) return c(['yellow', 'bold'], `${score}/100 ${bar} ${tr('needs work', 'da migliorare')}`);
  return c(['red', 'bold'], `${score}/100 ${bar} ${tr('at risk', 'a rischio')}`);
}
