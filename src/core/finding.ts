import { createHash } from 'node:crypto';
import { getRule } from './catalog.ts';
import type { Finding, SecretInfo, Severity } from './types.ts';

export interface FindingInput {
  file: string;
  line?: number;
  commit?: string;
  /** Deve essere già redatto (vedi evidenceFor). */
  evidence: string;
  secret?: SecretInfo;
  details?: Record<string, string>;
  /** Sostituisce la spiegazione di default, quando il caso concreto è diverso. */
  risk?: string;
  /** Sostituisce la gravità di default della regola. */
  severity?: Severity;
  /** Sostituisce il "da verificare" di default della regola. */
  needsReview?: boolean;
}

export function makeFinding(ruleId: string, input: FindingInput): Finding {
  const rule = getRule(ruleId);
  return {
    ruleId,
    severity: input.severity ?? rule.severity,
    title: rule.title,
    category: rule.category,
    risk: input.risk ?? rule.risk,
    needsReview: input.needsReview ?? rule.needsReview ?? false,
    file: input.file,
    line: input.line,
    commit: input.commit,
    evidence: input.evidence,
    secret: input.secret,
    details: input.details,
  };
}

/**
 * Identità stabile di un problema tra una scansione e l'altra: non dipende dalla riga (che si sposta
 * quando si modifica il file) ma da regola, file e impronta del segreto o testo dell'evidenza.
 */
export function findingKey(f: Pick<Finding, 'ruleId' | 'file' | 'evidence' | 'secret'>): string {
  return createHash('sha256')
    .update(`${f.ruleId}\u0000${f.file}\u0000${f.secret?.fingerprint ?? f.evidence}`)
    .digest('hex')
    .slice(0, 12);
}
