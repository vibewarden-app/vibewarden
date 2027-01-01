import { tr } from './i18n.ts';

/**
 * Mappa delle regole sulle categorie OWASP Top 10 (edizione 2025, https://owasp.org/Top10/2025/), per i report da consegnare ai clienti.
 * I segreti nel codice sono CWE-798 (credenziali scritte nel codice), che OWASP mette in A07.
 */
export type OwaspCode = 'A01' | 'A02' | 'A03' | 'A04' | 'A07';

export const OWASP_CATEGORIES: Array<{ code: OwaspCode; en: string; it: string }> = [
  { code: 'A01', en: 'Broken Access Control', it: 'Controllo degli accessi violato' },
  { code: 'A02', en: 'Security Misconfiguration', it: 'Configurazione di sicurezza errata' },
  { code: 'A03', en: 'Software Supply Chain Failures', it: 'Problemi nella catena di fornitura del software' },
  { code: 'A04', en: 'Cryptographic Failures', it: 'Errori crittografici' },
  { code: 'A07', en: 'Authentication Failures', it: 'Errori di autenticazione' },
];

const BY_PREFIX: Array<[RegExp, OwaspCode]> = [
  [/^(?:SUP|FIR|ACT|API)/, 'A01'],
  [/^WEB03/, 'A04'],
  [/^(?:SEC|WEB004)/, 'A07'],
  [/^DEP/, 'A03'],
  [/^(?:ENV|COR|DBG|WEB)/, 'A02'],
];

export function owaspFor(ruleId: string): OwaspCode | null {
  for (const [re, code] of BY_PREFIX) if (re.test(ruleId)) return code;
  return null;
}

export function owaspName(code: OwaspCode): string {
  const c = OWASP_CATEGORIES.find((x) => x.code === code);
  return c ? tr(c.en, c.it) : code;
}
