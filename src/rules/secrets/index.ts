import { tr } from '../../core/i18n.ts';
import { makeFinding } from '../../core/finding.ts';
import { LIMITS } from '../../core/limits.ts';
import { fingerprint, maskSecret } from '../../core/mask.ts';
import { DOC_FILE, TEST_FILE } from '../../core/paths.ts';
import type { Finding, ScanFile, SecretInfo, Severity } from '../../core/types.ts';
import { evidenceFor, findNamedSecretsInLine, findSecretsInLine, PLAIN_VALUE_FILE, unquote, type SecretHit } from './detect.ts';
import { looksLikePlaceholder } from './patterns.ts';

/** Prefissi delle variabili che i bundler copiano nel codice del browser. */
const CLIENT_VAR = /\b(?:NEXT_PUBLIC|NUXT_PUBLIC|EXPO_PUBLIC|VITE|REACT_APP|PUBLIC)_[A-Z0-9_]{1,100}/g;
/** Il testo prima del segreto termina con "NEXT_PUBLIC_X=" o "VITE_X: '": il segreto è il VALORE della variabile pubblica. */
const ASSIGNED_TO_CLIENT_VAR = /\b(?:NEXT_PUBLIC|NUXT_PUBLIC|EXPO_PUBLIC|VITE|REACT_APP|PUBLIC)_[A-Z0-9_]{1,100}['"]?\s{0,5}[:=]\s{0,5}['"`]?$/;
const SENSITIVE_NAME =
  /SECRET|SERVICE_ROLE|PRIVATE|PASSWORD|PASSWD|OPENAI|ANTHROPIC|DATABASE_URL|DB_PASS|AWS_SECRET|GITHUB_TOKEN|STRIPE_SK/;
const AWS_SECRET_NAME = /secret[_-]?access[_-]?key|aws[_-]?secret/i;
const AWS_SECRET_VALUE = /(?<![A-Za-z0-9/+])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+])/;

export { checkHistory } from './history.ts';

export function checkSecrets(file: ScanFile, lines: string[]): Finding[] {
  const findings: Finding[] = [];
  const reportedClientVars = new Set<string>();
  // Il controllo sul solo NOME della variabile riguarda codice che arriva al browser: non documentazione né test.
  const checkNames = !DOC_FILE.test(file.path) && !TEST_FILE.test(file.path);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.length > LIMITS.maxLineLength) continue;
    const lineNo = i + 1;
    const allHits = findSecretsInLine(line, lines[i + 1] ?? '');
    const clientVars = [...line.matchAll(CLIENT_VAR)].map((m) => m[0]);
    // Solo se il segreto è assegnato alla variabile pubblica: in "createClient(NEXT_PUBLIC_URL, '<chiave>')"
    // la variabile pubblica è l'URL, e la chiave è un normale segreto nel codice.
    const publicHits = allHits.filter((h) => ASSIGNED_TO_CLIENT_VAR.test(line.slice(0, h.column - 1)));
    // Nella documentazione gli indirizzi di database con password sono quasi sempre esempi.
    const hits = allHits.filter((h) => !publicHits.includes(h) && !(h.ruleId === 'SEC011' && DOC_FILE.test(file.path)));

    for (const hit of publicHits) {
      findings.push(
        makeFinding('SEC010', {
          file: file.path,
          line: lineNo,
          evidence: evidenceFor(line, file.isEnvFile),
          secret: toSecretInfo(hit),
        }),
      );
    }

    // Un .env ignorato da git è il posto giusto per i segreti: lì contano solo le variabili pubbliche.
    if (file.exposed) {
      for (const hit of hits) {
        findings.push(
          makeFinding(hit.ruleId, {
            file: file.path,
            line: lineNo,
            evidence: evidenceFor(line, file.isEnvFile),
            secret: toSecretInfo(hit),
            severity: hit.ruleId === 'SEC006' ? awsSeverity(lines, i) : undefined,
          }),
        );
      }
    }
    // Nessun formato noto: un valore casuale assegnato a un nome come JWT_SECRET è probabilmente un segreto.
    if (
      allHits.length === 0 &&
      checkNames &&
      file.exposed &&
      !clientVars.some((v) => line.includes(`${v}=`)) &&
      !isAwsSecretOfReportedKey(lines, i)
    ) {
      for (const hit of findNamedSecretsInLine(line, file.isEnvFile, PLAIN_VALUE_FILE.test(file.path))) {
        findings.push(
          makeFinding('SEC015', { file: file.path, line: lineNo, evidence: evidenceFor(line, file.isEnvFile), secret: toSecretInfo(hit) }),
        );
      }
    }
    if (allHits.length > 0 || !checkNames) continue;
    if (file.isEnvFile && line.trimStart().startsWith('#')) continue;

    const sensitive = clientVars.find((v) => SENSITIVE_NAME.test(v) && !reportedClientVars.has(v));
    if (!sensitive) continue;
    const secret = file.isEnvFile ? envValueSecret(line, sensitive) : undefined;
    if (file.isEnvFile && !secret) continue; // variabile vuota o segnaposto
    reportedClientVars.add(sensitive);
    findings.push(
      makeFinding('SEC010', {
        file: file.path,
        line: lineNo,
        evidence: evidenceFor(line, file.isEnvFile),
        secret,
      }),
    );
  }
  return findings;
}

function toSecretInfo(hit: SecretHit): SecretInfo {
  return { type: hit.type, masked: hit.masked, fingerprint: hit.fingerprint };
}

const AWS_KEY_ID = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/;

/** La secret access key accanto a un Access Key ID è già nel finding SEC006 (che diventa critico): non va contata due volte. */
function isAwsSecretOfReportedKey(lines: string[], index: number): boolean {
  if (!AWS_SECRET_NAME.test(lines[index] ?? '')) return false;
  for (let j = Math.max(0, index - 3); j <= Math.min(lines.length - 1, index + 3); j++) {
    if (AWS_KEY_ID.test(lines[j] ?? '')) return true;
  }
  return false;
}

/** Il solo Access Key ID non basta per autenticarsi: è critico solo se c'è anche il secret vicino. */
function awsSeverity(lines: string[], index: number): Severity {
  const from = Math.max(0, index - 3);
  const to = Math.min(lines.length - 1, index + 3);
  for (let j = from; j <= to; j++) {
    const l = lines[j] ?? '';
    if (AWS_SECRET_NAME.test(l) && AWS_SECRET_VALUE.test(l)) return 'critical';
  }
  return 'high';
}

function envValueSecret(line: string, name: string): SecretInfo | undefined {
  const eq = line.indexOf('=');
  if (eq === -1) return undefined;
  const value = unquote(line.slice(eq + 1).trim());
  if (!value || looksLikePlaceholder(value)) return undefined;
  return { type: tr(`Value of ${name}`, `Valore di ${name}`), masked: maskSecret(value), fingerprint: fingerprint(value) };
}
