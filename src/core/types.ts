import { getLang } from './i18n.ts';

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export type Category =
  | 'secrets'
  | 'config'
  | 'cors'
  | 'debug'
  | 'deps'
  | 'supabase'
  | 'firebase'
  | 'api'
  | 'web';

/** Valori più bassi = più gravi. */
export const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const SEVERITY_IT: Record<Severity, string> = {
  critical: 'critica',
  high: 'alta',
  medium: 'media',
  low: 'bassa',
};

export const SEVERITY_EN: Record<Severity, string> = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
};

/** Nome della gravità nella lingua attiva. */
export function severityLabel(s: Severity): string {
  return (getLang() === 'it' ? SEVERITY_IT : SEVERITY_EN)[s];
}

const BY_RANK: Severity[] = ['critical', 'high', 'medium', 'low'];

export function lowerSeverity(s: Severity): Severity {
  return BY_RANK[Math.min(SEVERITY_RANK[s] + 1, BY_RANK.length - 1)] ?? s;
}

export function maxSeverity(list: Severity[]): Severity {
  return list.reduce<Severity>((worst, s) => (SEVERITY_RANK[s] < SEVERITY_RANK[worst] ? s : worst), 'low');
}

export interface RuleMeta {
  id: string;
  title: string;
  severity: Severity;
  category: Category;
  /** 2-3 frasi semplici: cosa può fare un malintenzionato. */
  risk: string;
  /** Euristica: il finding va confermato da una persona o dall'AI del cliente. */
  needsReview?: boolean;
  pro?: boolean;
}

export interface SecretInfo {
  /** Tipo leggibile, es. "Anthropic API key". */
  type: string;
  /** Anteprima mascherata, es. "sk-ant-…a3F9". Mai il valore reale. */
  masked: string;
  /** Hash troncato del valore: deduplica senza conservare il segreto. */
  fingerprint: string;
}

export interface Finding {
  ruleId: string;
  severity: Severity;
  title: string;
  category: Category;
  risk: string;
  needsReview: boolean;
  /** Percorso relativo alla cartella analizzata, sempre con "/". */
  file: string;
  line?: number;
  /** Commit abbreviato, solo per i finding trovati nella cronologia git. */
  commit?: string;
  /** Estratto già redatto: non contiene mai segreti in chiaro. */
  evidence: string;
  secret?: SecretInfo;
  /** Dati strutturati per i template dei prompt (pacchetto, tabella, route…). */
  details?: Record<string, string>;
}

/** Informazioni sull'intero progetto, calcolate prima dei controlli sui singoli file. */
export interface ProjectContext {
  viteProject: boolean;
  usesSupabase: boolean;
  /** Esiste un middleware/proxy Next.js con un controllo auth che copre /api. */
  nextMiddlewareAuth: boolean;
  /** Edge Functions di Supabase con verify_jwt = false: rispondono a chiunque. */
  openEdgeFunctions: Set<string>;
}

export interface ScanFile {
  path: string;
  absPath: string;
  size: number;
  isEnvFile: boolean;
  tracked: boolean;
  /** Tracciato da git oppure non ignorato: è (o può finire) nel repository. */
  exposed: boolean;
}

export interface ScanWarning {
  code: string;
  message: string;
}
