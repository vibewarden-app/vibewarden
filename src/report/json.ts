import { writeFileSync } from 'node:fs';
import type { Finding, Severity } from '../core/types.ts';
import type { ScanResult } from '../scan.ts';

export function countBySeverity(findings: Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) counts[f.severity]++;
  return counts;
}

export function buildJsonReport(result: ScanResult, version: string) {
  return {
    schemaVersion: 1,
    tool: { name: 'vibewarden', version },
    target: result.target ?? 'repo',
    generatedAt: new Date().toISOString(),
    project: result.projectName,
    // null: nella cartella non c'era codice da controllare.
    score: result.noCode ? null : result.score,
    summary: countBySeverity(result.findings),
    stats: {
      filesScanned: result.filesScanned,
      filesSkipped: result.filesSkipped,
      ignored: result.ignored ?? 0,
      gitHistoryScanned: result.gitHistoryScanned,
      durationMs: result.durationMs,
    },
    warnings: result.warnings,
    findings: result.findings,
  };
}

export type JsonReport = ReturnType<typeof buildJsonReport>;

export function writeJsonReport(file: string, report: JsonReport): void {
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
