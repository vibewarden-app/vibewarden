import { makeFinding } from '../core/finding.ts';
import { LIMITS } from '../core/limits.ts';
import type { Finding, ScanFile } from '../core/types.ts';
import { evidenceFor } from './secrets/detect.ts';

const RULES_FILE = /\.rules$/i;
const RULES_SERVICE = /\bservice\s+(?:cloud\.firestore|firebase\.storage)\b/;
const RTDB_FILE = /(?:^|\/)database\.rules\.json$/i;
const OPS = '(?:read|write|get|list|create|update|delete)';
// "allow read, write;" (nessuna condizione = sempre) oppure "allow read: if true;" (non seguito da &&).
export const ALLOW_OPEN = new RegExp(
  String.raw`\ballow\s+${OPS}(?:\s*,\s*${OPS}){0,6}\s*(?::\s*if\s+true\b(?!\s*&&)[^;]{0,200})?;`,
);
const RTDB_OPEN = /"\.(?:read|write)"\s*:\s*(?:true\b|"true")/;

const OPEN_WRITE = new RegExp(String.raw`\ballow\s[^:;]*\b(?:write|create|update|delete)\b`);
const MATCH_PATH = /\bmatch\s+(\/\S+)\s*\{/;
// Dati che non devono mai essere pubblici: qui la lettura aperta resta critica.
const PRIVATE_DATA =
  /user|account|customer|client|member|patient|student|employee|order|payment|invoice|billing|transaction|subscription|booking|reservation|appointment|address|contact|lead|message|chat|conversation|inbox|email|private|secret|token|session|admin|setting|config|note|document|file|upload|health|medical|salary/i;

export type FirebaseRulesKind = 'rules' | 'rtdb';

/** "rules" per Firestore/Storage, "rtdb" per Realtime Database, null se non è un file di regole. */
export function firebaseRulesKind(file: ScanFile, content: string): FirebaseRulesKind | null {
  if (RULES_FILE.test(file.path) && RULES_SERVICE.test(content)) return 'rules';
  if (RTDB_FILE.test(file.path)) return 'rtdb';
  return null;
}

/** Le regole Firestore/Storage hanno commenti //: vanno tolti prima di cercare. */
export function ruleLine(raw: string, kind: FirebaseRulesKind): string {
  return kind === 'rules' ? raw.replace(/\/\/.*$/, '') : raw;
}

export function checkFirebaseRules(file: ScanFile, lines: string[], content: string): Finding[] {
  if (!file.exposed) return [];
  const kind = firebaseRulesKind(file, content);
  if (!kind) return [];

  const findings: Finding[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    if (raw.length > LIMITS.maxLineLength) continue;
    const line = ruleLine(raw, kind);
    if ((kind === 'rules' && ALLOW_OPEN.test(line)) || (kind === 'rtdb' && RTDB_OPEN.test(line))) {
      const input = { file: file.path, line: i + 1, evidence: evidenceFor(raw, false) };
      // Leggere senza login può essere voluto (post, foto, prodotti): si segnala, ma da verificare.
      const maybePublic = kind === 'rules' && !OPEN_WRITE.test(line) && isNamedPublicPath(lines, i, line);
      findings.push(makeFinding('FIR001', maybePublic ? { ...input, severity: 'high', needsReview: true } : input));
    }
  }
  return findings;
}

/** true se la regola sta in un "match" con un nome preciso, che non sembra contenere dati privati. */
function isNamedPublicPath(lines: string[], index: number, line: string): boolean {
  let depth = 0;
  for (let i = index; i >= 0; i--) {
    const text = i === index ? line : ruleLine(lines[i] ?? '', 'rules');
    const m = MATCH_PATH.exec(text);
    // Le graffe dei parametri ({postId}) non aprono blocchi.
    const braces = text.replace(/\{[\w=*]+\}/g, '');
    if (i < index || m) {
      depth += (braces.match(/\{/g)?.length ?? 0) - (braces.match(/\}/g)?.length ?? 0);
      if (m?.[1] && depth > 0) {
        const path = m[1];
        const names = path.split('/').filter((s) => s && !s.startsWith('{') && s !== 'databases' && s !== 'documents' && s !== 'b' && s !== 'o');
        return names.length > 0 && !path.includes('=**') && !names.some((n) => PRIVATE_DATA.test(n));
      }
    }
  }
  return false;
}
