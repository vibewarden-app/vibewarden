import { createHash } from 'node:crypto';
import type { Finding } from '../core/types.ts';
import { findingKey } from '../core/finding.ts';
import type { FixAction } from '../pro/fix.ts';
import type { HistoryEntry } from '../pro/history.ts';
import type { LicenseState } from '../pro/license.ts';
import type { ScanResult } from '../scan.ts';
import { renderPrompt } from './fix-prompts.ts';
import { buildJsonReport } from './json.ts';

/**
 * Report per l'estensione dell'editor (`--editor`): quello JSON, più ciò che serve per mostrarlo accanto al codice.
 * Vale la stessa regola degli altri report: solo anteprime mascherate, mai segreti.
 */
export function buildEditorReport(result: ScanResult, version: string, extra: { license: LicenseState; fixes: FixAction[]; history: HistoryEntry[] }) {
  const { license, fixes, history } = extra;
  return {
    ...buildJsonReport(result, version),
    findings: result.findings.map((f) => ({ ...f, key: findingKey(f), fixPrompt: renderPrompt(f) })),
    pro: license.pro ? { active: true as const, product: license.productName } : { active: false as const, reason: license.reason },
    autoFixes: fixes.map((a) => ({ id: fixId(a), ruleIds: a.ruleIds, summary: a.summary, files: a.files, afterwards: a.afterwards })),
    // Lo storico è di Pro: nella versione gratuita si sa solo quante scansioni ci sono.
    history: { count: history.length, points: license.pro ? history.map((e) => ({ date: e.date, score: e.score })) : [] },
  };
}

/** Identificativo stabile di una correzione, per applicarla da sola con `fix --only`. */
export function fixId(action: Pick<FixAction, 'ruleIds' | 'files' | 'summary'>): string {
  // La migrazione RLS ha l'ora nel nome: la si riconosce dalla regola, non dal testo.
  const text = action.ruleIds.includes('SUP001') ? 'SUP001' : `${action.ruleIds.join(',')}|${action.files.join(',')}|${action.summary}`;
  return createHash('sha256').update(text).digest('hex').slice(0, 10);
}

/** Le correzioni automatiche valgono per i file di oggi, non per i commit passati. */
export function currentFindings(findings: Finding[]): Finding[] {
  return findings.filter((f) => !f.commit);
}

/** Nello storico non serve una voce uguale alla precedente a ogni salvataggio del file. */
export function sameAsLast(last: HistoryEntry | undefined, entry: HistoryEntry): boolean {
  return last !== undefined && last.score === entry.score && last.keys.length === entry.keys.length && last.keys.every((k) => entry.keys.includes(k));
}
