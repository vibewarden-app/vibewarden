import { tr } from '../core/i18n.ts';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { getRule } from '../core/catalog.ts';
import type { Finding, Severity } from '../core/types.ts';
import { HOMEPAGE } from '../core/util.ts';
import type { ScanResult } from '../scan.ts';

const LEVEL: Record<Severity, 'error' | 'warning' | 'note'> = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  low: 'note',
};

// GitHub Code Scanning: >= 9 critica, 7-8.9 alta, 4-6.9 media, < 4 bassa.
const SECURITY_SEVERITY: Record<Severity, string> = { critical: '9.5', high: '8.0', medium: '5.5', low: '2.0' };

/** SARIF 2.1.0, il formato che GitHub Code Scanning importa con github/codeql-action/upload-sarif. */
export function buildSarif(result: ScanResult, version: string, prefix = '') {
  const ruleIds = [...new Set(result.findings.map((f) => f.ruleId))].sort();
  const ruleIndex = new Map(ruleIds.map((id, i) => [id, i]));

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'VibeWarden',
            version,
            semanticVersion: version,
            informationUri: HOMEPAGE,
            rules: ruleIds.map((id) => {
              const rule = getRule(id);
              return {
                id,
                name: id,
                shortDescription: { text: rule.title },
                fullDescription: { text: rule.risk },
                help: {
                  text: `${rule.risk}\n\n${tr('Run "npx github:vibewarden-app/vibewarden scan" locally: fix-prompts.md contains a fix prompt ready for Claude Code or Cursor.', 'Esegui "npx github:vibewarden-app/vibewarden scan" in locale: fix-prompts.md contiene un prompt di correzione pronto per Claude Code o Cursor.')}`,
                },
                defaultConfiguration: { level: LEVEL[rule.severity] },
                properties: {
                  tags: ['security', rule.category],
                  precision: rule.needsReview ? 'medium' : 'high',
                  'security-severity': SECURITY_SEVERITY[rule.severity],
                },
              };
            }),
          },
        },
        results: result.findings.map((f) => toResult(f, ruleIndex.get(f.ruleId) ?? 0, prefix)),
      },
    ],
  };
}

/**
 * `prefix`: la cartella analizzata rispetto alla radice del repository ("app/"). GitHub cerca i file dalla radice:
 * senza, con path diverso da "." i problemi non si aprirebbero sul codice.
 */
function toResult(f: Finding, index: number, prefix: string) {
  const uri = `${prefix}${f.file}`.split('/').map(encodeURIComponent).join('/');
  const location: Record<string, unknown> = { artifactLocation: { uri, uriBaseId: '%SRCROOT%' } };
  if (f.line && f.line > 0) location.region = { startLine: f.line };
  const extra = [
    f.needsReview ? tr('To verify.', 'Da verificare.') : '',
    f.commit ? `Commit ${f.commit}.` : '',
    f.secret ? tr(`Secret: ${f.secret.masked} (${f.secret.type}).`, `Segreto: ${f.secret.masked} (${f.secret.type}).`) : '',
  ].filter(Boolean);
  return {
    ruleId: f.ruleId,
    ruleIndex: index,
    level: LEVEL[f.severity],
    message: { text: [`${f.title}: ${f.evidence}`, ...extra].join(' ') },
    locations: [{ physicalLocation: location }],
    // Permette a GitHub di riconoscere lo stesso problema tra un'esecuzione e l'altra.
    partialFingerprints: { 'vibewarden/v1': stableId(f) },
  };
}

function stableId(f: Finding): string {
  const anchor = f.secret?.fingerprint ?? f.evidence;
  return createHash('sha256').update(`${f.ruleId}\0${f.file}\0${anchor}`).digest('hex').slice(0, 32);
}

export function writeSarif(file: string, sarif: ReturnType<typeof buildSarif>): void {
  writeFileSync(file, `${JSON.stringify(sarif, null, 2)}\n`, 'utf8');
}
