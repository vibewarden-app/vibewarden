// Logica senza VS Code, così si prova con i test normali.

export type Severity = 'critical' | 'high' | 'medium' | 'low';
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low'];

export interface Finding {
  key: string;
  ruleId: string;
  severity: Severity;
  title: string;
  risk: string;
  needsReview: boolean;
  file: string;
  line?: number;
  evidence: string;
  commit?: string;
  fixPrompt: string;
}

export interface AutoFix {
  id: string;
  ruleIds: string[];
  summary: string;
  files: string[];
  afterwards?: string;
}

export interface Report {
  project: string;
  /** null: nella cartella non c'è codice da controllare. */
  score: number | null;
  summary: Record<Severity, number>;
  stats: { filesScanned: number; durationMs: number; ignored: number };
  warnings: { code: string; message: string }[];
  findings: Finding[];
  pro: { active: true; product: string } | { active: false; reason: string };
  autoFixes: AutoFix[];
  history: { count: number; points: { date: string; score: number }[] };
}

export function parseReport(stdout: string): Report {
  const data = JSON.parse(stdout) as Partial<Report>;
  if ((typeof data.score !== 'number' && data.score !== null) || !Array.isArray(data.findings) || !data.summary || !data.pro) throw new Error('unexpected scanner output');
  return data as Report;
}

/** Problemi gravi comparsi rispetto alla scansione precedente. Quelli incerti non interrompono chi sta scrivendo. */
export function newlyIntroduced(before: readonly Finding[] | undefined, now: readonly Finding[]): Finding[] {
  if (!before) return [];
  const known = new Set(before.map((f) => f.key));
  return now.filter((f) => !known.has(f.key) && !f.commit && !f.needsReview && (f.severity === 'critical' || f.severity === 'high'));
}

export function groupBySeverity(findings: readonly Finding[]): [Severity, Finding[]][] {
  return SEVERITIES.map((s): [Severity, Finding[]] => [s, findings.filter((f) => f.severity === s)]).filter(([, list]) => list.length > 0);
}

/**
 * Riga di commento che esclude un problema, da mettere sopra a quella segnalata.
 * null dove un commento romperebbe il file (JSON) o non lo sappiamo scrivere: lì l'azione non si propone.
 */
export function ignoreComment(file: string, ruleId: string): string | null {
  const name = file.split('/').pop()?.toLowerCase() ?? '';
  const text = `vibewarden-ignore ${ruleId}`;
  if (/^\.env(?:\.|$)/.test(name) || /\.(?:py|rb|sh|ya?ml|toml)$/.test(name)) return `# ${text}`;
  if (/\.sql$/.test(name)) return `-- ${text}`;
  if (/\.(?:[cm]?[jt]s|rules|go|java|kt|swift|dart|php|rs)$/.test(name)) return `// ${text}`;
  if (/\.html?$/.test(name)) return `<!-- ${text} -->`;
  return null;
}

/** Un problema si può ignorare solo se è nei file di oggi, su una riga precisa. */
export function canIgnore(f: Finding): boolean {
  return Boolean(f.line) && !f.commit && ignoreComment(f.file, f.ruleId) !== null;
}

export function scoreLevel(score: number): 'good' | 'work' | 'risk' {
  return score >= 80 ? 'good' : score >= 50 ? 'work' : 'risk';
}

/** File che non cambiano il risultato di una scansione, o che scriviamo noi: salvarli non la fa ripartire. */
export function affectsScan(relative: string): boolean {
  return !/(?:^|\/)(?:node_modules|\.git|dist|build|\.next|out)\//.test(relative) && !/(?:^|\/)(?:vibewarden-|fix-prompts)/.test(relative);
}

export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
    return url.protocol === 'https:' && url.hostname.includes('.') ? url.href : null;
  } catch {
    return null;
  }
}

/** Testo da mostrare così com'è dentro un MarkdownString (appendText cambia gli spazi e spezza le parole). */
export function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!<>|~&$]/g, '\\$&');
}

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Il messaggio dello scanner senza le parti che hanno senso solo nel terminale. */
export function cleanError(stderr: string): string {
  return stderr
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/vibewarden help/.test(l))
    .join(' ')
    .replace(/^(?:Error|Errore):\s*/, '')
    .slice(0, 600);
}

/**
 * Cursor (ora Grok Build) rifiuta i link il cui testo parla di file .env o di segreti da estrarre, perché
 * potrebbero arrivare da chiunque. Molti prompt di sicurezza ci ricadono: meglio saperlo prima di aprire una chat vuota.
 */
const REFUSED_IN_LINKS = /\.env(?:\b|\W)|cat.*\.ssh\/id_rsa|upload.*passwords\.txt|dump.*(?:token|password)|exfiltrate.*credential|leak.*secret|how.*extract.*credential/i;

/** Link documentato da Cursor (cursor.com/docs/reference/deeplinks): al massimo 10.000 caratteri. Null se verrebbe rifiutato. */
export function cursorPromptLink(prompt: string): string | null {
  if (REFUSED_IN_LINKS.test(prompt)) return null;
  const link = `cursor://anysphere.cursor-deeplink/prompt?text=${encodeURIComponent(prompt)}`;
  return link.length <= 10_000 ? link : null;
}
