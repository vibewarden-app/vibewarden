import { createHash } from 'node:crypto';

const KNOWN_PREFIX =
  /^(?:sk-ant-|sk-proj-|sk-svcacct-|sk-admin-|sk-or-v1-|[rs]k_live_|[rs]k_test_|sb_secret_|sbp_|gh[pousr]_|github_pat_|AKIA|ASIA|AIza|gsk_|xai-|hf_|r8_|xox[abposr]-|https:\/\/hooks\.slack\.com\/services\/|https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/|SG\.|re_|key-|whsec_|AQ\.|GOCSPX-|pplx-|tvly-|fc-|glpat-|phx_|dapi|sntry[us]_|sk_|npm_|shp(?:at|ss|ca|pa)_|sk\.eyJ|dop_v1_|lin_api_|ntn_|eyJ|sk-)/;

/** Anteprima sicura di un segreto, es. "sk-ant-…a3F9". Il valore reale non va mai mostrato né salvato. */
export function maskSecret(value: string): string {
  const prefix = KNOWN_PREFIX.exec(value)?.[0] ?? '';
  const tail = value.length >= 16 ? value.slice(-4) : '';
  if (!prefix && !tail) return '****';
  return `${prefix}…${tail}`;
}

export function stripKnownPrefix(value: string): string {
  return value.replace(KNOWN_PREFIX, '');
}

/** Impronta del valore: permette di riconoscere lo stesso segreto senza conservarlo. */
export function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

/** Entropia di Shannon in bit per carattere. */
export function entropy(text: string): number {
  if (text.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / text.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}
