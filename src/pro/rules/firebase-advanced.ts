import { makeFinding } from '../../core/finding.ts';
import type { Finding, ScanFile } from '../../core/types.ts';
import { ALLOW_OPEN, firebaseRulesKind, ruleLines } from '../../rules/firebase.ts';
import { evidenceFor } from '../../rules/secrets/detect.ts';

const TEST_MODE = /\ballow\s+[^:;]{1,80}:\s*if\s+request\.time\s*<\s*timestamp\.date\s*\(/;
const RECURSIVE_MATCH = /\bmatch\s+\/[^\n{]{0,200}\{\w+=\*\*\}/;
// Segnaposto dei percorsi ({id}, {document=**}): non sono parentesi di blocco.
const PATH_WILDCARD = /\{\w+(?:=\*\*)?\}/g;
const ALLOW_WRITE = /\ballow\s+[a-z,\s]{0,80}\b(?:write|create|update|delete)\b/;
const DENIED = /:\s*if\s+false\s*;/;
const AUTH_ONLY = /\ballow\s+[^:;]{1,80}:\s*if\s+request\.auth\s*!=\s*null\s*;/;
const RTDB_AUTH_ONLY = /"\.(?:read|write)"\s*:\s*"auth\s*!=\s*null"/;
const MAX_BLOCK_LINES = 500;

export function checkFirebaseAdvanced(file: ScanFile, lines: string[], content: string): Finding[] {
  if (!file.exposed) return [];
  const kind = firebaseRulesKind(file, content);
  if (!kind) return [];
  const clean = ruleLines(lines, kind);
  const findings: Finding[] = [];
  const push = (ruleId: string, i: number) =>
    findings.push(makeFinding(ruleId, { file: file.path, line: i + 1, evidence: evidenceFor(lines[i] ?? '', false) }));

  clean.forEach((line, i) => {
    if (kind === 'rules' && TEST_MODE.test(line)) push('FIR101', i);
    if ((kind === 'rules' && AUTH_ONLY.test(line)) || (kind === 'rtdb' && RTDB_AUTH_ONLY.test(line))) push('FIR103', i);
    if (kind === 'rules' && RECURSIVE_MATCH.test(line) && recursiveBlockAllowsWrite(clean, i)) push('FIR102', i);
  });
  return findings;
}

/**
 * Segue il blocco di "match /{document=**}" contando le graffe e cerca un allow di scrittura.
 * Esclude "if false" e le regole già aperte del tutto (segnalate da FIR001).
 */
function recursiveBlockAllowsWrite(lines: string[], start: number): boolean {
  let depth = 0;
  let opened = false;
  for (let j = start; j < lines.length && j < start + MAX_BLOCK_LINES; j++) {
    const line = (lines[j] ?? '').replace(PATH_WILDCARD, '');
    if (ALLOW_WRITE.test(line) && !DENIED.test(line) && !ALLOW_OPEN.test(line)) return true;
    for (const ch of line) {
      if (ch === '{') {
        depth++;
        opened = true;
      } else if (ch === '}') {
        depth--;
      }
    }
    if (opened && depth <= 0) return false;
  }
  return false;
}
