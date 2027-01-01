import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Severity } from '../../core/types.ts';
import { asArray, isObject } from '../../core/util.ts';
import { cvss3BaseScore, severityFromScore } from './cvss.ts';
import { normalizePythonName, type Dependency } from './parsers.ts';

// Unico servizio di rete usato da `scan`: riceve SOLO nomi e versioni dei pacchetti, mai codice.
const API = 'https://api.osv.dev/v1';
const TIMEOUT_MS = 15_000;
const BATCH_SIZE = 500;
const MAX_DETAILS = 300;
const MAX_PAGES = 5;
const CONCURRENCY = 6;

export interface Vulnerability {
  id: string;
  aliases: string[];
  severity: Severity;
  /** Versioni correttive per pacchetto (nome normalizzato). */
  fixed: Map<string, string[]>;
  /** Pacchetto creato o modificato apposta per fare danni (id MAL-...), non una falla per sbaglio. */
  malicious?: boolean;
  withdrawn?: boolean;
}

export function depKey(dep: Pick<Dependency, 'ecosystem' | 'name' | 'version'>): string {
  return `${dep.ecosystem}|${normalizeName(dep.name, dep.ecosystem)}|${dep.version}`;
}

export function normalizeName(name: string, ecosystem: unknown): string {
  return ecosystem === 'PyPI' ? normalizePythonName(name) : name;
}

export async function queryOsv(deps: Dependency[], userAgent: string): Promise<Map<string, Vulnerability[]>> {
  const unique = [...new Map(deps.map((d) => [depKey(d), d])).values()];
  const idsByDep = new Map<string, string[]>();

  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const batch = unique.slice(i, i + BATCH_SIZE);
    const body = {
      queries: batch.map((d) => ({ package: { name: d.name, ecosystem: d.ecosystem }, version: d.version })),
    };
    // OSV divide in pagine gli elenchi lunghi: senza seguirle, i pacchetti con più falle sembrerebbero più sicuri.
    let pending = batch.map((dep, j) => ({ dep, query: body.queries[j] as Record<string, unknown> }));
    for (let page = 0; pending.length > 0 && page < MAX_PAGES; page++) {
      const res = await fetchJson(`${API}/querybatch`, userAgent, { queries: pending.map((p) => p.query) });
      const results = isObject(res) ? asArray(res.results) : [];
      const more: typeof pending = [];
      pending.forEach(({ dep, query }, j) => {
        const r = results[j];
        if (!isObject(r)) return;
        const ids = asArray(r.vulns).flatMap((v) => (isObject(v) && typeof v.id === 'string' ? [v.id] : []));
        if (ids.length > 0) idsByDep.set(depKey(dep), [...(idsByDep.get(depKey(dep)) ?? []), ...ids]);
        if (typeof r.next_page_token === 'string' && r.next_page_token) more.push({ dep, query: { ...query, page_token: r.next_page_token } });
      });
      pending = more;
    }
  }

  // I pacchetti malevoli per primi: se si supera il limite, sono gli ultimi a dover restare senza dettagli.
  const toFetch = [...new Set([...idsByDep.values()].flat())].sort((a, b) => Number(isMalicious(b)) - Number(isMalicious(a))).slice(0, MAX_DETAILS);
  const details = new Map<string, Vulnerability>();
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < toFetch.length) {
      const id = toFetch[next++];
      if (!id) continue;
      try {
        const raw = await fetchJson(`${API}/vulns/${encodeURIComponent(id)}`, userAgent);
        if (isObject(raw)) details.set(id, parseVulnerability(id, raw));
      } catch {
        // dettaglio non disponibile: resta la gravità di default
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const out = new Map<string, Vulnerability[]>();
  for (const [key, ids] of idsByDep) {
    const list = ids.map((id): Vulnerability => details.get(id) ?? { id, aliases: [], severity: isMalicious(id) ? 'critical' : 'medium', fixed: new Map(), malicious: isMalicious(id) });
    const valid = list.filter((v) => !v.withdrawn);
    if (valid.length > 0) out.set(key, valid);
  }
  return out;
}

/**
 * Con VIBEWARDEN_CACHE_DIR (lo imposta l'estensione dell'editor, che analizza a ogni salvataggio) le risposte valgono
 * 12 ore: OSV viene interrogato di nuovo solo se cambiano i pacchetti o passa il tempo.
 */
const CACHE_MS = 12 * 60 * 60 * 1000;

async function fetchJson(url: string, userAgent: string, body?: unknown): Promise<unknown> {
  const dir = process.env.VIBEWARDEN_CACHE_DIR;
  if (!dir) return requestJson(url, userAgent, body);
  const file = path.join(dir, `${createHash('sha256').update(`${url}\n${JSON.stringify(body ?? null)}`).digest('hex')}.json`);
  try {
    if (Date.now() - statSync(file).mtimeMs < CACHE_MS) return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch {
    // non in cache o illeggibile: si chiede a OSV
  }
  const data = await requestJson(url, userAgent, body);
  try {
    mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, file);
  } catch {
    // la cache è un di più
  }
  return data;
}

async function requestJson(url: string, userAgent: string, body?: unknown): Promise<unknown> {
  // Nel browser lo user-agent lo mette il browser: aggiungerlo farebbe rifiutare la richiesta.
  const headers: Record<string, string> = userAgent ? { 'user-agent': userAgent } : {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function parseVulnerability(id: string, raw: Record<string, unknown>): Vulnerability {
  const aliases = asArray(raw.aliases).filter((a): a is string => typeof a === 'string');
  const fixed = new Map<string, string[]>();
  for (const affected of asArray(raw.affected)) {
    if (!isObject(affected) || !isObject(affected.package) || typeof affected.package.name !== 'string') continue;
    const name = normalizeName(affected.package.name, affected.package.ecosystem);
    const list = fixed.get(name) ?? [];
    for (const range of asArray(affected.ranges)) {
      if (!isObject(range)) continue;
      for (const event of asArray(range.events)) {
        if (isObject(event) && typeof event.fixed === 'string') list.push(event.fixed);
      }
    }
    fixed.set(name, list);
  }
  const malicious = isMalicious(id) || aliases.some(isMalicious);
  return { id, aliases, severity: malicious ? 'critical' : severityOf(raw), fixed, malicious, withdrawn: typeof raw.withdrawn === 'string' };
}

/** https://github.com/ossf/malicious-packages: l'elenco pubblico dei pacchetti malevoli, che OSV include con id "MAL-". */
function isMalicious(id: string): boolean {
  return id.startsWith('MAL-');
}

const LABELS: Record<string, Severity> = {
  CRITICAL: 'critical',
  HIGH: 'high',
  MODERATE: 'medium',
  MEDIUM: 'medium',
  LOW: 'low',
};

function severityOf(raw: Record<string, unknown>): Severity {
  const label = labelSeverity(raw.database_specific);
  if (label) return label;
  for (const s of asArray(raw.severity)) {
    if (!isObject(s) || typeof s.score !== 'string') continue;
    const score = cvss3BaseScore(s.score);
    if (score !== null) return severityFromScore(score);
  }
  for (const affected of asArray(raw.affected)) {
    if (!isObject(affected)) continue;
    const fromAffected = labelSeverity(affected.database_specific) ?? labelSeverity(affected.ecosystem_specific);
    if (fromAffected) return fromAffected;
  }
  // Vettori CVSS v4 o nessuna informazione: gravità prudente di default.
  return 'medium';
}

function labelSeverity(obj: unknown): Severity | undefined {
  if (!isObject(obj) || typeof obj.severity !== 'string') return undefined;
  return LABELS[obj.severity.toUpperCase()];
}
