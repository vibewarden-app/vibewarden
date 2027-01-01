// Lo stesso motore del programma (src/scan.ts), con i file in memoria al posto del disco.
import './shims/setup.js';
import { setLang, tr } from '../../../src/core/i18n.ts';
import { findingKey } from '../../../src/core/finding.ts';
import { computeScore } from '../../../src/core/score.ts';
import { runScan } from '../../../src/scan.ts';
import { renderAllPrompt, renderFixPrompts, renderPrompt } from '../../../src/report/fix-prompts.ts';
import { renderHtmlReport } from '../../../src/pro/html-report.ts';
import { countBySeverity } from '../../../src/report/json.ts';
import { mount } from './shims/fs.js';
import { setTracked } from './shims/git.js';
import { version } from 'virtual:version';

let last = null;

export async function check(source, { lang, offline = false, onProgress }) {
  setLang(lang);
  const root = mount(source.name.replace(/\//g, '-') || 'app', source.files);
  setTracked(source.tracked);
  const result = await runScan({ root, history: false, offline, userAgent: '', onProgress });
  result.warnings = result.warnings.filter((w) => w.code !== 'no-git' && w.code !== 'offline');
  if (source.partial) {
    result.warnings.push({ code: 'partial', message: tr('This repository is very large or some files could not be downloaded: only the most important files were checked.', 'Questo repository è molto grande o alcuni file non si sono scaricati: sono stati controllati solo i più importanti.') });
  }
  last = result;
  return view(new Set());
}

/** Quello che serve alla pagina. dismissed: le impronte dei problemi che la persona ha segnato come falsi allarmi. */
export function view(dismissed) {
  const findings = last.findings.filter((f) => !dismissed.has(findingKey(f)));
  const packages = last.warnings.some((w) => w.code === 'osv-unavailable') ? 'failed' : 'ok';
  return {
    version,
    project: last.projectName,
    score: last.noCode ? null : computeScore(findings),
    counts: countBySeverity(findings),
    files: last.filesScanned,
    ms: last.durationMs,
    packages,
    warnings: last.warnings,
    findings: last.findings.map((f) => ({
      key: findingKey(f),
      ruleId: f.ruleId,
      severity: f.severity,
      title: f.title,
      // Il caso concreto accanto al titolo generico: "Resend API key", "next 15.1.0", "public.bookings".
      subject: f.ruleId === 'DEP001' ? `${f.details?.package} ${f.details?.version}` : f.ruleId === 'SEC009' ? f.secret?.type : (f.details?.table ?? f.details?.bucket ?? f.details?.route),
      risk: f.risk,
      needsReview: f.needsReview,
      file: f.file,
      line: f.line,
      evidence: f.evidence,
      prompt: renderPrompt(f),
      dismissed: dismissed.has(findingKey(f)),
    })),
    all: findings.length ? renderAllPrompt(findings) : '',
  };
}

export function files(dismissed) {
  const findings = last.findings.filter((f) => !dismissed.has(findingKey(f)));
  const result = { ...last, findings, score: computeScore(findings) };
  return { html: renderHtmlReport(result, version), prompts: renderFixPrompts(result, version) };
}
