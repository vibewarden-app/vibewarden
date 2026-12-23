import { tr } from '../../core/i18n.ts';
import { LIMITS } from '../../core/limits.ts';
import { entropy, fingerprint, maskSecret } from '../../core/mask.ts';
import { looksLikePlaceholder, SECRET_PATTERNS } from './patterns.ts';


/**
 * Risultato di un rilevamento. Contiene SOLO l'anteprima mascherata e l'impronta:
 * il valore reale non esce mai da questo modulo.
 */
export interface SecretHit {
  ruleId: string;
  type: string;
  masked: string;
  fingerprint: string;
  column: number;
  /** Lunghezza del valore nella riga (dalla colonna): serve solo alla correzione automatica, mai mostrata. */
  length: number;
}

export function findSecretsInLine(line: string, nextLine = ''): SecretHit[] {
  if (line.length > LIMITS.maxLineLength) return [];
  const hits: SecretHit[] = [];
  for (const pattern of SECRET_PATTERNS) {
    for (const match of line.matchAll(pattern.regex)) {
      const value = match[0];
      const index = match.index ?? 0;
      const ctx = { before: line.slice(0, index), rest: line.slice(index + value.length), nextLine };
      const ruleId = pattern.classify ? pattern.classify(value, ctx) : pattern.ruleId;
      if (!ruleId) continue;
      if (!pattern.skipPlaceholderCheck && looksLikePlaceholder(value)) continue;
      hits.push({
        ruleId,
        type: pattern.describe ? pattern.describe(value, ctx) : pattern.type,
        masked: pattern.mask ? pattern.mask(value) : maskSecret(value),
        fingerprint: fingerprint(pattern.fingerprintSource ? pattern.fingerprintSource(value, ctx) : value),
        column: index + 1,
        length: value.length,
      });
    }
  }
  return hits;
}

const QUOTED_TOKEN = /(['"`])([A-Za-z0-9+/_=.-]{24,500})\1/g;

/** Maschera tutti i segreti riconoscibili in un testo, più le stringhe lunghe e casuali. */
export function redact(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern.regex, (value) => (pattern.mask ? pattern.mask(value) : maskSecret(value)));
  }
  return out.replace(QUOTED_TOKEN, (whole, quote: string, token: string) =>
    looksRandom(token) ? `${quote}${maskSecret(token)}${quote}` : whole,
  );
}

/** Estratto da mostrare nel report: sempre redatto e accorciato. */
export function evidenceFor(line: string, isEnvFile: boolean): string {
  let text = line.trim();
  const eq = text.indexOf('=');
  if (isEnvFile && eq !== -1) {
    // In un .env ogni valore è potenzialmente un segreto: lo mascheriamo sempre.
    const value = unquote(text.slice(eq + 1).trim());
    text = `${text.slice(0, eq + 1)}${value ? maskSecret(value) : ''}`;
  } else {
    text = redact(text);
  }
  const max = LIMITS.maxEvidenceLength;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function unquote(value: string): string {
  return value.replace(/^(['"])(.*)\1$/, '$2');
}

function looksRandom(token: string): boolean {
  return /\d/.test(token) && /[a-z]/.test(token) && /[A-Z]/.test(token) && entropy(token) >= 3.5;
}

/** Nomi che indicano un segreto: JWT_SECRET, apiKey, webhookSigningKey, API_TOKEN, password… */
const SECRET_NAME =
  /(?:secret|api[_-]?key|apikey|access[_-]?key|auth[_-]?key|private[_-]?key|signing[_-]?key|encryption[_-]?key|token|passw(?:or)?d|passwd|credential)/i;
/** …ma non TOKEN_EXPIRES_IN, passwordHash, publishableKey, SUPABASE_ANON_KEY, apiKeyHeader, tokenizer… */
const NOT_SECRET_NAME =
  /(?:hash|digest|length|expir|ttl|type|url|uri|endpoint|header|field|label|name|placeholder|input|regex|pattern|prefix|count|limit|path|file|env|public|publishable|anon|tokenizer|tokens?_?(?:per|limit|count|usage)|max|min|id$|_id\b|ids?$)/i;
/** `NOME = "valore"`, `nome: 'valore'`, `"nome": "valore"`: un valore letterale tra virgolette. */
const QUOTED_ASSIGNMENT = /([A-Za-z_][A-Za-z0-9_.-]{0,80})['"]?\s{0,3}(?::|=|:=)\s{0,3}(['"`])([^'"`\s]{16,200})\2/g;
/** In un file .env: NOME=valore, anche senza virgolette. */
const ENV_ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{0,80})\s*=\s*(['"]?)([^'"\s#]{16,200})\2\s*(?:#.*)?$/;
/** Formati pubblici o già controllati da altre regole: chiavi Google/Firebase, JWT (anon key), chiavi pubblicabili, hash. */
const KNOWN_NON_SECRET = /^(?:AIza|eyJ|pk_|pk\.|phc_|sb_publishable_|\$2[aby]?\$|\$argon2|sha\d{3}-)/;

/**
 * Segreti senza un formato riconoscibile, trovati dal NOME della variabile: un valore casuale lungo assegnato
 * a JWT_SECRET o apiKey è quasi sempre un segreto scritto nel codice. È un'euristica: il finding è "da verificare".
 */
export function findNamedSecretsInLine(line: string, isEnvFile: boolean): SecretHit[] {
  if (line.length > LIMITS.maxLineLength) return [];
  const candidates: Array<{ name: string; value: string; column: number }> = [];
  if (isEnvFile) {
    const m = ENV_ASSIGNMENT.exec(line);
    if (m) candidates.push({ name: m[1] ?? '', value: m[3] ?? '', column: line.indexOf(m[3] ?? '') + 1 });
  } else {
    for (const m of line.matchAll(QUOTED_ASSIGNMENT)) {
      const value = m[3] ?? '';
      candidates.push({ name: m[1] ?? '', value, column: (m.index ?? 0) + m[0].indexOf(value) + 1 });
    }
  }
  const hits: SecretHit[] = [];
  for (const { name, value, column } of candidates) {
    const leaf = name.split('.').pop() ?? name;
    if (!SECRET_NAME.test(leaf) || NOT_SECRET_NAME.test(leaf)) continue;
    // URL, URN (urn:…:token-type), percorsi e riferimenti a variabili non sono valori segreti.
    if (KNOWN_NON_SECRET.test(value) || value.includes(':') || /^[./~]/.test(value) || /\$\{|process\.env|import\.meta/.test(value)) continue;
    if (!looksLikeRandomSecret(value)) continue;
    hits.push({ ruleId: 'SEC015', type: tr(`Value of ${leaf}`, `Valore di ${leaf}`), masked: maskSecret(value), fingerprint: fingerprint(value), column, length: value.length });
  }
  return hits;
}

/** Lungo, con lettere e cifre e abbastanza casuale da non essere una parola, un nome o un segnaposto. */
function looksLikeRandomSecret(value: string): boolean {
  if (looksLikePlaceholder(value)) return false;
  if (!/\d/.test(value) || !/[A-Za-z]/.test(value)) return false;
  const bits = entropy(value);
  return value.length >= 20 ? bits >= 3.5 : bits >= 3.2;
}
