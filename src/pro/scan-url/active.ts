import { tr } from '../../core/i18n.ts';
import { makeFinding } from '../../core/finding.ts';
import type { Finding, ScanWarning } from '../../core/types.ts';
import { BudgetExceededError, SafeClient, type SafeClientOptions, type SafeResponse } from '../../net/safe-fetch.ts';

/**
 * Verifica attiva (Pro). Parte SOLO dopo la prova di proprietà del sito: usa le stesse credenziali
 * pubbliche che il sito consegna a ogni visitatore (anon key di Supabase, configurazione Firebase)
 * e prova a LEGGERE, mai a scrivere. Non mostra né salva i valori letti: solo quante righe e quali colonne.
 */

export const ACTIVE_MAX_REQUESTS = 25;
const ACTIVE_INTERVAL_MS = 1_000;
const ACTIVE_MAX_BYTES = 256 * 1024;
const ACTIVE_TIMEOUT_MS = 15_000;
const MAX_TABLES = 12;
const MAX_COLLECTIONS = 8;
const COMMON_COLLECTIONS = ['users', 'profiles', 'orders', 'customers', 'messages', 'payments', 'posts'];
const SENSITIVE_COLUMN = /(e?mail|phone|tel|password|passwd|hash|token|secret|address|indirizzo|iban|card|ssn|birth|nascita|salary|stipendio|ip_?addr|lat|lng|location|codice_?fiscale|tax)/i;

export interface SupabaseBackend {
  kind: 'supabase';
  ref: string;
  key: string;
  keyType: 'jwt' | 'publishable';
  tables: string[];
}

export interface FirebaseBackend {
  kind: 'firebase';
  projectId?: string;
  databaseUrl?: URL;
  apiKey?: string;
  collections: string[];
}

export type Backend = SupabaseBackend | FirebaseBackend;

const SUPABASE_URL = /https:\/\/([a-z0-9]{20})\.supabase\.co/g;
const JWT = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
const PUBLISHABLE = /sb_publishable_[A-Za-z0-9_-]{20,}/g;
const FROM_TABLE = /\.from\(\s*["'`]([A-Za-z_][A-Za-z0-9_]{0,62})["'`]\s*\)/g;
const FIREBASE_API_KEY = /AIza[0-9A-Za-z_-]{35}/g;
const FIREBASE_PROJECT = /projectId\s*:\s*["'`]([a-z0-9][a-z0-9-]{4,38}[a-z0-9])["'`]/g;
const FIREBASE_DB = /https:\/\/[a-z0-9-]+(?:-default-rtdb)?\.(?:firebaseio\.com|[a-z0-9-]+\.firebasedatabase\.app)/g;
const COLLECTION = /collection\(\s*(?:[A-Za-z_$][\w$]*\s*,\s*)?["'`]([A-Za-z0-9_-]{1,60})["'`]/g;

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1] ?? '';
    const json = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function unique(values: Iterable<string | undefined>, limit: number): string[] {
  return [...new Set([...values].filter((v): v is string => typeof v === 'string'))].slice(0, limit);
}

/** Trova nel codice del sito i servizi da verificare. Usa solo ciò che il sito consegna a chiunque. */
export function detectBackends(texts: string[]): Backend[] {
  const all = texts.join('\n');
  const backends: Backend[] = [];

  const refs = unique([...all.matchAll(SUPABASE_URL)].map((m) => m[1]), 3);
  if (refs.length) {
    const tables = unique([...all.matchAll(FROM_TABLE)].map((m) => m[1]), MAX_TABLES);
    for (const ref of refs) {
      let found: { key: string; keyType: 'jwt' | 'publishable' } | null = null;
      for (const m of all.matchAll(JWT)) {
        const payload = decodeJwtPayload(m[0]);
        // Solo la chiave pubblica: una service_role nel sito è già un errore critico (WEB004) e non va usata.
        if (payload?.role === 'anon' && (payload.ref === undefined || payload.ref === ref)) {
          found = { key: m[0], keyType: 'jwt' };
          break;
        }
      }
      if (!found) {
        const pub = all.match(PUBLISHABLE)?.[0];
        if (pub) found = { key: pub, keyType: 'publishable' };
      }
      if (found) backends.push({ kind: 'supabase', ref, ...found, tables });
    }
  }

  const apiKey = all.match(FIREBASE_API_KEY)?.[0];
  const projectId = [...all.matchAll(FIREBASE_PROJECT)][0]?.[1];
  const dbHref = all.match(FIREBASE_DB)?.[0];
  if (projectId || dbHref) {
    let databaseUrl: URL | undefined;
    try {
      databaseUrl = dbHref ? new URL(dbHref) : undefined;
    } catch {
      databaseUrl = undefined;
    }
    const collections = unique([...[...all.matchAll(COLLECTION)].map((m) => m[1]), ...COMMON_COLLECTIONS], MAX_COLLECTIONS);
    backends.push({ kind: 'firebase', projectId, databaseUrl, apiKey, collections });
  }
  return backends;
}

export function describeBackend(b: Backend): string {
  if (b.kind === 'supabase') return `Supabase (${b.ref}.supabase.co)`;
  return `Firebase (${b.projectId ?? b.databaseUrl?.hostname ?? '?'})`;
}

export interface ActiveOptions {
  userAgent: string;
  onProgress?: (message: string) => void;
  /** Solo per i test: indirizzi diversi da quelli reali di Supabase/Firestore. */
  testOverrides?: Partial<SafeClientOptions> & { supabaseOrigin?: (ref: string) => string; firestoreOrigin?: string };
}

class Budget {
  used = 0;
  take(): void {
    if (this.used >= ACTIVE_MAX_REQUESTS) {
      throw new BudgetExceededError(tr(`limit of ${ACTIVE_MAX_REQUESTS} active requests reached`, `limite di ${ACTIVE_MAX_REQUESTS} richieste attive raggiunto`));
    }
    this.used++;
  }
}

function clientFor(origin: URL, opts: ActiveOptions): SafeClient {
  return new SafeClient({
    host: origin.hostname,
    userAgent: opts.userAgent,
    maxRequests: ACTIVE_MAX_REQUESTS,
    minIntervalMs: ACTIVE_INTERVAL_MS,
    maxBytes: ACTIVE_MAX_BYTES,
    timeoutMs: ACTIVE_TIMEOUT_MS,
    ...opts.testOverrides,
  });
}

function json(res: SafeResponse): unknown {
  try {
    return JSON.parse(res.body.toString('utf8'));
  } catch {
    return null;
  }
}

function formatCount(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, tr(',', '.'));
}

function columnList(columns: string[]): string {
  const shown = columns.slice(0, 12).join(', ');
  return columns.length > 12 ? `${shown}, …` : shown;
}

function severityFor(columns: string[]): Finding['severity'] {
  return columns.some((c) => SENSITIVE_COLUMN.test(c)) ? 'critical' : 'high';
}

function finding(ruleId: string, url: URL, evidence: string, details: Record<string, string>, severity: Finding['severity']): Finding {
  // Senza query string: per Firestore contiene la chiave API.
  return makeFinding(ruleId, { file: `${url.origin}${url.pathname}`, evidence, details, severity });
}

async function probeSupabase(b: SupabaseBackend, opts: ActiveOptions, budget: Budget): Promise<{ findings: Finding[]; checked: number }> {
  const origin = new URL(opts.testOverrides?.supabaseOrigin?.(b.ref) ?? `https://${b.ref}.supabase.co`);
  const client = clientFor(origin, opts);
  const headers: Record<string, string> = { apikey: b.key, accept: 'application/json' };
  if (b.keyType === 'jwt') headers.authorization = `Bearer ${b.key}`;

  // Elenco delle tabelle esposte dall'API (se l'API lo concede) più quelle usate nel codice del sito.
  const tables = new Set(b.tables);
  budget.take();
  const root = await client.get(new URL('/rest/v1/', origin), 0, { ...headers, accept: 'application/openapi+json' });
  const spec = root.status === 200 ? json(root) : null;
  if (spec && typeof spec === 'object' && 'paths' in spec && spec.paths && typeof spec.paths === 'object') {
    for (const p of Object.keys(spec.paths as Record<string, unknown>)) {
      const name = /^\/([A-Za-z_][A-Za-z0-9_]{0,62})$/.exec(p)?.[1];
      if (name) tables.add(name);
    }
  }

  const findings: Finding[] = [];
  let checked = 0;
  for (const table of [...tables].slice(0, MAX_TABLES)) {
    budget.take();
    const url = new URL(`/rest/v1/${encodeURIComponent(table)}?select=*&limit=1`, origin);
    const res = await client.get(url, 0, { ...headers, prefer: 'count=exact' });
    checked++;
    if (res.status !== 200 && res.status !== 206) continue;
    const rows = json(res);
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const total = Number(/\/(\d+)\s*$/.exec(String(res.headers['content-range'] ?? ''))?.[1] ?? NaN);
    const first = rows[0];
    const columns = first && typeof first === 'object' ? Object.keys(first as Record<string, unknown>) : [];
    const count = Number.isFinite(total) ? formatCount(total) : tr('at least 1', 'almeno 1');
    findings.push(
      finding(
        'ACT001',
        url,
        tr(`${count} rows readable without login · columns: ${columnList(columns)}`, `${count} righe leggibili senza login · colonne: ${columnList(columns)}`),
        { table, rows: count, columns: columnList(columns), project: `${b.ref}.supabase.co` },
        severityFor(columns),
      ),
    );
  }
  return { findings, checked };
}

async function probeFirebase(b: FirebaseBackend, opts: ActiveOptions, budget: Budget): Promise<{ findings: Finding[]; checked: number }> {
  const findings: Finding[] = [];
  let checked = 0;

  if (b.databaseUrl) {
    const client = clientFor(b.databaseUrl, opts);
    budget.take();
    const url = new URL('/.json?shallow=true', b.databaseUrl);
    const res = await client.get(url, 0);
    checked++;
    const data = res.status === 200 ? json(res) : null;
    if (data !== null && data !== undefined) {
      const keys = typeof data === 'object' ? Object.keys(data as Record<string, unknown>) : [];
      findings.push(
        finding(
          'ACT002',
          url,
          tr(`The database root is readable without login · ${keys.length} top-level keys: ${columnList(keys)}`, `La radice del database è leggibile senza login · ${keys.length} chiavi principali: ${columnList(keys)}`),
          { database: b.databaseUrl.hostname, keys: columnList(keys) },
          'critical',
        ),
      );
    }
  }

  if (b.projectId) {
    const origin = new URL(opts.testOverrides?.firestoreOrigin ?? 'https://firestore.googleapis.com');
    const client = clientFor(origin, opts);
    for (const collection of b.collections) {
      budget.take();
      const path = `/v1/projects/${encodeURIComponent(b.projectId)}/databases/(default)/documents/${encodeURIComponent(collection)}`;
      const url = new URL(`${path}?pageSize=1${b.apiKey ? `&key=${encodeURIComponent(b.apiKey)}` : ''}`, origin);
      const res = await client.get(url, 0, { accept: 'application/json' });
      checked++;
      if (res.status !== 200) continue;
      const body = json(res) as { documents?: Array<{ fields?: Record<string, unknown> }> } | null;
      const doc = body?.documents?.[0];
      if (!doc) continue;
      const fields = Object.keys(doc.fields ?? {});
      findings.push(
        finding(
          'ACT003',
          url,
          tr(`Documents readable without login · fields: ${columnList(fields)}`, `Documenti leggibili senza login · campi: ${columnList(fields)}`),
          { collection, fields: columnList(fields), project: b.projectId },
          severityFor(fields),
        ),
      );
    }
  }
  return { findings, checked };
}

export interface ActiveResult {
  findings: Finding[];
  warnings: ScanWarning[];
  requests: number;
}

export async function runActiveChecks(backends: Backend[], opts: ActiveOptions): Promise<ActiveResult> {
  const budget = new Budget();
  const findings: Finding[] = [];
  const warnings: ScanWarning[] = [];
  const progress = opts.onProgress ?? (() => {});
  for (const b of backends) {
    progress(tr(`Active check of ${describeBackend(b)} (read-only, values are never shown)…`, `Verifica attiva di ${describeBackend(b)} (solo lettura, i valori non vengono mai mostrati)…`));
    try {
      const r = b.kind === 'supabase' ? await probeSupabase(b, opts, budget) : await probeFirebase(b, opts, budget);
      findings.push(...r.findings);
      if (r.checked > 0 && r.findings.length === 0) {
        warnings.push({
          code: 'active-clean',
          message: tr(`${describeBackend(b)}: ${r.checked} reads tried, no data readable without login.`, `${describeBackend(b)}: ${r.checked} letture provate, nessun dato leggibile senza login.`),
        });
      }
    } catch (err) {
      if (err instanceof BudgetExceededError) {
        warnings.push({ code: 'active-budget', message: tr(`Reached the limit of ${ACTIVE_MAX_REQUESTS} active requests: some tables were not checked.`, `Raggiunto il limite di ${ACTIVE_MAX_REQUESTS} richieste attive: alcune tabelle non sono state controllate.`) });
        break;
      }
      warnings.push({ code: 'active-error', message: tr(`${describeBackend(b)}: active check stopped (${err instanceof Error ? err.message : String(err)}).`, `${describeBackend(b)}: verifica attiva interrotta (${err instanceof Error ? err.message : String(err)}).`) });
    }
  }
  return { findings, warnings, requests: budget.used };
}
