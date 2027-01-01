import { tr } from '../../core/i18n.ts';
import { makeFinding } from '../../core/finding.ts';
import { computeScore } from '../../core/score.ts';
import type { Finding, ScanWarning } from '../../core/types.ts';
import { isObject } from '../../core/util.ts';
import {
  BudgetExceededError,
  SafeClient,
  TlsCertificateError,
  type SafeClientOptions,
  type SafeResponse,
} from '../../net/safe-fetch.ts';
import { findSecretsInLine, type SecretHit } from '../../rules/secrets/detect.ts';
import { looksLikePlaceholder } from '../../rules/secrets/patterns.ts';
import { sortFindings, type ScanResult } from '../../scan.ts';
import { detectBackends, describeBackend, runActiveChecks, type ActiveOptions } from './active.ts';
import { verificationLine, WELL_KNOWN_PATH } from './site-key.ts';

const MAX_REQUESTS = 50;
const MIN_INTERVAL_MS = 1_000;
const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MAX_BUNDLES = 20;
const SCAN_WINDOW = 4_000;
const SCAN_OVERLAP = 300;
const DAY_MS = 86_400_000;

export class SiteVerificationError extends Error {}

export interface UrlScanOptions {
  url: string;
  siteKey: string;
  userAgent: string;
  onProgress?: (message: string) => void;
  /** Verifica attiva (Pro): prova a leggere i dati di Supabase/Firebase con le chiavi pubbliche del sito. */
  active?: boolean;
  /** Solo per i test automatici (rete locale, certificati di prova). */
  testOverrides?: Partial<SafeClientOptions>;
  activeTestOverrides?: ActiveOptions['testOverrides'];
}

export function parseTarget(input: string, allowHttp = false): URL {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new SiteVerificationError(tr(`Invalid address: ${input}`, `Indirizzo non valido: ${input}`));
  }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    throw new SiteVerificationError(tr('Give an https:// address (the passive checks need HTTPS).', 'Indica un indirizzo https:// (i controlli passivi richiedono HTTPS).'));
  }
  if (url.username || url.password) throw new SiteVerificationError(tr('The address must not contain credentials.', 'L\'indirizzo non deve contenere credenziali.'));
  url.hash = '';
  return url;
}

/**
 * Controllo passivo di un sito di proprietà dell'utente. Prima di qualsiasi altra richiesta verifica
 * /.well-known/vibewarden.txt: senza la prova di proprietà si ferma dopo UNA richiesta.
 */
export async function runUrlScan(opts: UrlScanOptions): Promise<ScanResult> {
  const started = Date.now();
  const target = parseTarget(opts.url, opts.testOverrides?.allowHttp);
  const client = new SafeClient({
    host: target.hostname,
    userAgent: opts.userAgent,
    maxRequests: MAX_REQUESTS,
    minIntervalMs: MIN_INTERVAL_MS,
    maxBytes: MAX_BYTES,
    timeoutMs: TIMEOUT_MS,
    ...opts.testOverrides,
  });
  const progress = opts.onProgress ?? (() => {});
  const at = (p: string) => new URL(p, target.origin);
  const findings: Finding[] = [];
  const warnings: ScanWarning[] = [];
  const texts: string[] = [];
  let activeRequests = 0;
  let verified = false;

  try {
    progress(tr(`Verifying ownership of ${target.hostname}…`, `Verifica della proprietà di ${target.hostname}…`));
    const proof = await client.get(at(WELL_KNOWN_PATH));
    const moved = proof.redirectedOffHost ? redirectHost(proof) : null;
    if (moved) {
      throw new SiteVerificationError(
        tr(`${target.hostname} redirects to ${moved}: run the check again with https://${moved}`, `${target.hostname} rimanda a ${moved}: ripeti il controllo con https://${moved}`),
      );
    }
    if (proof.status !== 200 || proof.redirectedOffHost || !proof.body.toString('utf8').includes(verificationLine(opts.siteKey))) {
      throw new SiteVerificationError(
        tr(
          `${target.origin}${WELL_KNOWN_PATH} does not contain this computer's verification code (response ${proof.status}). Run "vibewarden init" in the project folder, publish the file and try again.`,
          `${target.origin}${WELL_KNOWN_PATH} non contiene il codice di verifica di questo computer (risposta ${proof.status}). Esegui "vibewarden init" nella cartella del progetto, pubblica il file e riprova.`,
        ),
      );
    }
    verified = true;
    progress(
      tr(
        `Ownership verified. Passive check in progress (at most ${MAX_REQUESTS} requests, one per second)…`,
        `Proprietà verificata. Controllo passivo in corso (al massimo ${MAX_REQUESTS} richieste, una al secondo)…`,
      ),
    );

    const home = await client.get(target);
    if (home.status === 200 && !home.redirectedOffHost) texts.push(home.body.toString('utf8'));
    if (home.redirectedOffHost) {
      warnings.push({ code: 'off-host-redirect', message: tr('The page redirects to another domain: limited checks.', 'La pagina reindirizza a un altro dominio: controlli limitati.') });
    } else {
      findings.push(...checkHeaders(home), ...checkCookies(home));
    }
    findings.push(...checkCertificate(home, Date.now()));

    for (const p of ['/.env', '/.git/config', '/config.json']) {
      findings.push(...checkSensitiveFile(p, await client.get(at(p))));
    }

    // I siti moderni caricano il resto del codice a pezzi: i nomi dei pezzi stanno nei file già scaricati.
    const scripts = extractScripts(home, target.hostname).slice(0, MAX_BUNDLES);
    const queued = new Set(scripts.map((s) => s.href));
    for (const script of scripts) {
      const bundle = await client.get(script);
      if (bundle.status === 200 && !bundle.redirectedOffHost) {
        for (const chunk of lazyChunks(bundle, target.hostname)) {
          if (scripts.length >= MAX_BUNDLES || queued.has(chunk.href)) continue;
          queued.add(chunk.href);
          scripts.push(chunk);
        }
      }
      if (bundle.status === 200 && !bundle.redirectedOffHost) texts.push(bundle.body.toString('utf8'));
      findings.push(...checkBundle(bundle));
      const map = sourceMapOf(bundle, target.hostname);
      if (map === 'inline') {
        findings.push(webFinding('WEB005', bundle.url, tr('Source map embedded in the JavaScript file.', 'Source map incorporata nel file JavaScript.')));
      } else if (map) {
        const res = await client.get(map);
        if (res.status === 200 && /"mappings"\s*:/.test(res.body.toString('utf8', 0, 20_000))) {
          findings.push(webFinding('WEB005', res.url, tr('The source map can be downloaded by anyone.', 'Source map scaricabile pubblicamente.')));
        }
      }
    }
  } catch (err) {
    if (err instanceof TlsCertificateError) {
      findings.push(
        webFinding('WEB030', target, tr(`Certificate error: ${err.code}`, `Errore del certificato: ${err.code}`), { tlsProblem: describeTlsError(err.code) }),
      );
      warnings.push({ code: 'tls-invalid', message: tr('Invalid certificate: checks stopped for safety.', 'Certificato non valido: controlli interrotti per sicurezza.') });
    } else if (err instanceof BudgetExceededError) {
      warnings.push({ code: 'budget', message: tr(`Reached the limit of ${MAX_REQUESTS} requests: some files were not checked.`, `Raggiunto il limite di ${MAX_REQUESTS} richieste: alcuni file non sono stati controllati.`) });
    } else {
      throw err;
    }
  }

  // Dopo il controllo passivo, e solo se la proprietà è stata verificata.
  if (verified) {
    const backends = detectBackends(texts);
    if (opts.active && backends.length) {
      const active = await runActiveChecks(backends, { userAgent: opts.userAgent, onProgress: opts.onProgress, testOverrides: opts.activeTestOverrides });
      findings.push(...active.findings);
      warnings.push(...active.warnings);
      activeRequests = active.requests;
    } else if (opts.active) {
      warnings.push({ code: 'active-none', message: tr('Active check: no Supabase or Firebase project found in the site\'s JavaScript.', 'Verifica attiva: nessun progetto Supabase o Firebase trovato nel JavaScript del sito.') });
    } else if (backends.length) {
      warnings.push({
        code: 'active-available',
        message: tr(
          `Found ${backends.map(describeBackend).join(', ')}. With Pro, --active checks whether its data can be read by anyone (read-only).`,
          `Trovato ${backends.map(describeBackend).join(', ')}. Con Pro, --active verifica se i suoi dati sono leggibili da chiunque (solo lettura).`,
        ),
      });
    }
  }

  const sorted = sortFindings(findings);
  return {
    projectName: target.hostname,
    score: computeScore(sorted),
    findings: sorted,
    warnings,
    filesScanned: client.requestsMade + activeRequests,
    filesSkipped: 0,
    gitHistoryScanned: false,
    durationMs: Date.now() - started,
    target: 'url',
  };
}

function webFinding(ruleId: string, url: URL, evidence: string, details?: Record<string, string>, severity?: Finding['severity']): Finding {
  // Senza query string: potrebbe contenere token.
  return makeFinding(ruleId, { file: `${url.origin}${url.pathname}`, evidence, details, severity });
}

const HEADER_RULES: Array<{ id: string; header: string; recommended: string; missing: (h: SafeResponse) => boolean }> = [
  {
    id: 'WEB010',
    header: 'Content-Security-Policy',
    recommended: "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    missing: (r) => !r.headers['content-security-policy'] && !hasMetaCsp(r),
  },
  {
    id: 'WEB011',
    header: 'Strict-Transport-Security',
    recommended: 'max-age=31536000; includeSubDomains',
    missing: (r) => r.url.protocol === 'https:' && !r.headers['strict-transport-security'],
  },
  {
    id: 'WEB012',
    header: 'X-Frame-Options',
    recommended: "DENY (or frame-ancestors 'none' in the CSP)",
    missing: (r) => !r.headers['x-frame-options'] && !/frame-ancestors/i.test(String(r.headers['content-security-policy'] ?? '')),
  },
  {
    id: 'WEB013',
    header: 'X-Content-Type-Options',
    recommended: 'nosniff',
    missing: (r) => String(r.headers['x-content-type-options'] ?? '').trim().toLowerCase() !== 'nosniff',
  },
  {
    id: 'WEB014',
    header: 'Referrer-Policy',
    recommended: 'strict-origin-when-cross-origin',
    missing: (r) => !r.headers['referrer-policy'],
  },
];

function checkHeaders(res: SafeResponse): Finding[] {
  return HEADER_RULES.filter((rule) => rule.missing(res)).map((rule) =>
    webFinding(rule.id, res.url, tr(`The ${rule.header} header is missing from the response.`, `Intestazione ${rule.header} assente nella risposta.`), {
      header: rule.header,
      recommended: rule.recommended,
    }),
  );
}

const SESSION_COOKIE = /sess|sid\b|auth|token|jwt|login|remember/i;

/** Solo il NOME del cookie finisce nel report: il valore può essere un token di sessione. */
function checkCookies(res: SafeResponse): Finding[] {
  const findings: Finding[] = [];
  for (const raw of res.headers['set-cookie'] ?? []) {
    const name = (raw.split('=')[0] ?? '').trim().replace(/[^\w.-]/g, '').slice(0, 100);
    if (!name || !SESSION_COOKIE.test(name)) continue;
    const attrs = raw.split(';').slice(1).map((a) => a.trim().toLowerCase());
    const missing: string[] = [];
    if (res.url.protocol === 'https:' && !attrs.includes('secure')) missing.push('Secure');
    if (!attrs.includes('httponly')) missing.push('HttpOnly');
    if (!attrs.some((a) => a.startsWith('samesite='))) missing.push('SameSite');
    if (missing.length === 0) continue;
    findings.push(
      webFinding('WEB020', res.url, tr(`Cookie ${name}: missing ${missing.join(', ')}.`, `Cookie ${name}: mancano ${missing.join(', ')}.`), { cookie: name, missing: missing.join(', ') }),
    );
  }
  return findings;
}

function checkCertificate(res: SafeResponse, now: number): Finding[] {
  if (!res.certificate) return [];
  const days = Math.floor((res.certificate.validTo.getTime() - now) / DAY_MS);
  if (days >= 30) return [];
  const date = res.certificate.validTo.toISOString().slice(0, 10);
  return [
    webFinding(
      'WEB031',
      new URL(res.url.origin),
      tr(`The certificate expires on ${date}.`, `Il certificato scade il ${date}.`),
      { tlsProblem: tr(`it expires on ${date} (in ${Math.max(days, 0)} days)`, `scade il ${date} (tra ${Math.max(days, 0)} giorni)`) },
      days < 14 ? 'high' : 'medium',
    ),
  ];
}

const ENV_LINE = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]{1,80})\s*=/;
const SENSITIVE_KEY = /secret|token|password|passwd|api[_-]?key|private|service[_-]?role|credential/i;

function looksLikeHtml(text: string): boolean {
  return /^\s*<(?:!doctype|html|head|body)\b/i.test(text.slice(0, 500));
}

/**
 * Molte SPA rispondono 200 con la home a qualsiasi indirizzo: un "200" non basta,
 * il contenuto deve essere davvero quello del file cercato.
 */
function checkSensitiveFile(p: string, res: SafeResponse): Finding[] {
  if (res.status !== 200 || res.redirectedOffHost) return [];
  const text = res.body.toString('utf8');
  if (looksLikeHtml(text)) return [];

  if (p === '/.env') {
    const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
    const names = lines.map((l) => ENV_LINE.exec(l)?.[1]).filter((n): n is string => Boolean(n));
    if (names.length === 0 || names.length < lines.length / 2) return [];
    const shown = names.slice(0, 8).join(', ') + (names.length > 8 ? '…' : '');
    return [
      webFinding('WEB001', res.url, tr(`Exposed variables: ${shown} (values not shown).`, `Variabili esposte: ${shown} (valori non mostrati).`), {
        envSummary: tr(`${names.length} variables (${shown})`, `${names.length} variabili (${shown})`),
      }),
    ];
  }
  if (p === '/.git/config') {
    return /^\s*\[core\]/m.test(text) ? [webFinding('WEB002', res.url, tr('The git configuration file can be downloaded.', 'Il file di configurazione di git è scaricabile.'))] : [];
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const keys = sensitiveKeys(data, '', 0);
  const secrets = scanText(text);
  if (keys.length === 0 && secrets.length === 0) return [];
  const evidence =
    keys.length > 0
      ? tr(`Sensitive fields: ${keys.slice(0, 8).join(', ')}.`, `Campi sensibili: ${keys.slice(0, 8).join(', ')}.`)
      : tr(`Contains ${secrets[0]?.type}.`, `Contiene ${secrets[0]?.type}.`);
  return [webFinding('WEB003', res.url, evidence, { fields: keys.slice(0, 8).join(', ') || (secrets[0]?.type ?? '') })];
}

function sensitiveKeys(value: unknown, prefix: string, depth: number): string[] {
  if (depth > 4 || !isObject(value)) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(value)) {
    const keyPath = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string' && SENSITIVE_KEY.test(k) && v.trim() && !looksLikePlaceholder(v)) out.push(keyPath);
    else out.push(...sensitiveKeys(v, keyPath, depth + 1));
  }
  return out;
}

/** I bundle sono minificati (righe lunghissime): si analizzano a finestre sovrapposte. */
function scanText(text: string): SecretHit[] {
  const hits = new Map<string, SecretHit>();
  for (let i = 0; i < text.length; i += SCAN_WINDOW) {
    const chunk = text.slice(Math.max(0, i - SCAN_OVERLAP), i + SCAN_WINDOW);
    for (const hit of findSecretsInLine(chunk)) hits.set(hit.fingerprint, hit);
  }
  return [...hits.values()];
}

function checkBundle(res: SafeResponse): Finding[] {
  if (res.status !== 200 || res.redirectedOffHost) return [];
  return scanText(res.body.toString('utf8')).map((hit) =>
    makeFinding('WEB004', {
      file: `${res.url.origin}${res.url.pathname}`,
      evidence: `${hit.type}: ${hit.masked}`,
      secret: { type: hit.type, masked: hit.masked, fingerprint: hit.fingerprint },
    }),
  );
}

const TAG_SCRIPT = /<script\b[^>]{0,1000}>/gi;
const TAG_LINK = /<link\b[^>]{0,1000}>/gi;
const ATTR_SRC = /\bsrc\s*=\s*["']([^"'<>\s]{1,500})["']/i;
const ATTR_HREF = /\bhref\s*=\s*["']([^"'<>\s]{1,500})["']/i;
const MODULE_PRELOAD = /\brel\s*=\s*["']?modulepreload\b/i;

/** Solo script dello stesso host: quelli su CDN di terzi non sono del cliente e non vanno toccati. */
function extractScripts(home: SafeResponse, host: string): URL[] {
  if (home.status !== 200 || home.redirectedOffHost) return [];
  const html = home.body.toString('utf8');
  const found = new Map<string, URL>();
  const add = (ref: string | undefined) => {
    if (!ref) return;
    try {
      const u = new URL(ref, home.url);
      if (u.hostname === host && u.protocol === home.url.protocol) found.set(u.href, u);
    } catch {
      // riferimento non valido
    }
  };
  for (const m of html.matchAll(TAG_SCRIPT)) add(ATTR_SRC.exec(m[0])?.[1]);
  for (const m of html.matchAll(TAG_LINK)) if (MODULE_PRELOAD.test(m[0])) add(ATTR_HREF.exec(m[0])?.[1]);
  return [...found.values()];
}

const CHUNK = /["'`]((?:\.{0,2}\/)?(?:[\w-]{1,60}\/){0,4}[\w.~-]{1,120}\.m?js)["'`]/g;

/** I pezzi che un bundle carica più tardi (Vite, Rollup, webpack), solo dello stesso host. */
function lazyChunks(bundle: SafeResponse, host: string): URL[] {
  const found = new Map<string, URL>();
  for (const m of bundle.body.toString('utf8').matchAll(CHUNK)) {
    const ref = m[1] ?? '';
    try {
      // Vite scrive "assets/x.js" a partire dalla radice del sito, "./x.js" a partire dal file.
      const u = new URL(ref, /^\.{1,2}\//.test(ref) ? bundle.url : new URL('/', bundle.url));
      if (u.hostname === host && u.protocol === bundle.url.protocol) found.set(u.href, u);
    } catch {
      // riferimento non valido
    }
    if (found.size >= MAX_BUNDLES) break;
  }
  return [...found.values()];
}

function redirectHost(res: SafeResponse): string | null {
  try {
    const next = new URL(String(res.headers.location ?? ''), res.url);
    return next.protocol === 'https:' && /^[a-z0-9.-]{1,253}$/i.test(next.hostname) ? next.hostname : null;
  } catch {
    return null;
  }
}

/** Una CSP può stare anche in un <meta>: vale quasi come l'intestazione (ma non per frame-ancestors). */
function hasMetaCsp(res: SafeResponse): boolean {
  return /<meta\b[^>]{0,300}http-equiv\s*=\s*["']?content-security-policy\b/i.test(res.body.toString('utf8', 0, 200_000));
}

const SOURCE_MAP = /\/\/[#@]\s*sourceMappingURL=([^\s'"]{1,2000})\s*$/;

function sourceMapOf(bundle: SafeResponse, host: string): URL | 'inline' | null {
  if (bundle.status !== 200 || bundle.redirectedOffHost) return null;
  const tail = bundle.body.toString('utf8', Math.max(0, bundle.body.length - 4_000));
  const ref = SOURCE_MAP.exec(tail.trimEnd())?.[1];
  if (!ref) return null;
  if (ref.startsWith('data:')) return 'inline';
  try {
    const u = new URL(ref, bundle.url);
    return u.hostname === host ? u : null;
  } catch {
    return null;
  }
}

function describeTlsError(code: string): string {
  if (code === 'CERT_HAS_EXPIRED') return tr('it has expired', 'è scaduto');
  if (code === 'CERT_NOT_YET_VALID') return tr('it is not valid yet', 'non è ancora valido');
  if (code.includes('SELF_SIGNED')) return tr('it is self-signed and browsers do not recognise it', 'è autofirmato e i browser non lo riconoscono');
  if (code.includes('ALTNAME')) return tr('it does not match the site name', 'non corrisponde al nome del sito');
  if (code.startsWith('UNABLE_TO')) return tr('the certificate chain is incomplete', 'la catena di certificazione è incompleta');
  return tr(`it is not valid (${code})`, `non è valido (${code})`);
}
