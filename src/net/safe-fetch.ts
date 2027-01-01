import { tr } from '../core/i18n.ts';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import type { TLSSocket } from 'node:tls';

/**
 * Client HTTP per i controlli passivi su un sito: un solo host consentito, solo GET, nessun indirizzo
 * privato (anche dopo la risoluzione DNS), limite di richieste e di velocità, risposte di dimensione limitata.
 */
export interface SafeClientOptions {
  /** Unico hostname a cui si possono fare richieste (quello verificato). */
  host: string;
  userAgent: string;
  maxRequests: number;
  minIntervalMs: number;
  maxBytes: number;
  timeoutMs: number;
  /** Solo per i test automatici, mai esposto dalla CLI. */
  allowPrivateNetwork?: boolean;
  allowHttp?: boolean;
  allowAnyPort?: boolean;
  ca?: string;
}

export interface SafeResponse {
  url: URL;
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  truncated: boolean;
  certificate: { validTo: Date; subject: string } | null;
  /** Il server ha reindirizzato verso un altro host: il redirect NON è stato seguito. */
  redirectedOffHost: boolean;
}

export class NetworkPolicyError extends Error {}
export class BudgetExceededError extends Error {}
export class TlsCertificateError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, metadati cloud
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4],
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  // NIENTE regola ::ffff:0:0/96: BlockList la applica anche agli indirizzi IPv4 e li bloccherebbe tutti.
  // Gli IPv4-mapped vengono convertiti e controllati con le regole IPv4 (vedi isBlockedAddress).
  ['64:ff9b::', 96], // NAT64
  ['100::', 64],
  ['2001::', 32], // Teredo
  ['2001:db8::', 32],
  ['2002::', 16], // 6to4
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv6');
}

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  if (family === 4) return BLOCKED.check(address, 'ipv4');
  const mapped = mappedIPv4(address);
  return mapped ? BLOCKED.check(mapped, 'ipv4') : BLOCKED.check(address, 'ipv6');
}

/** "::ffff:127.0.0.1" o "::ffff:7f00:1" -> "127.0.0.1"; null se non è un IPv4-mapped. */
function mappedIPv4(address: string): string | null {
  const lower = address.toLowerCase();
  const dotted = /^(?:0{0,4}:){0,5}:?ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted?.[1] && isIP(dotted[1]) === 4) return dotted[1];
  const groups = expandIPv6(lower);
  if (!groups || groups.slice(0, 5).some((g) => g !== 0) || groups[5] !== 0xffff) return null;
  const hi = groups[6] ?? 0;
  const lo = groups[7] ?? 0;
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

function expandIPv6(address: string): number[] | null {
  if (address.includes('.')) return null;
  const [head = '', tail = ''] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = address.includes('::') ? (tail ? tail.split(':') : []) : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (!address.includes('::') && left.length !== 8)) return null;
  const groups = [...left, ...Array<string>(address.includes('::') ? missing : 0).fill('0'), ...right].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

/** Risolve il nome e rifiuta la connessione se ANCHE UNO degli indirizzi è privato: niente DNS rebinding. */
function guardedLookup(allowPrivate: boolean): LookupFunction {
  return ((hostname: string, options: dns.LookupOptions, callback: (...args: unknown[]) => void) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) {
        callback(err);
        return;
      }
      const list = addresses as dns.LookupAddress[];
      const bad = allowPrivate ? undefined : list.find((a) => isBlockedAddress(a.address));
      const first = list[0];
      if (bad || !first) {
        callback(new NetworkPolicyError(tr(`network address not allowed (${bad?.address ?? 'no address'})`, `indirizzo di rete non consentito (${bad?.address ?? 'nessun indirizzo'})`)));
        return;
      }
      if (options.all) callback(null, list);
      else callback(null, first.address, first.family);
    });
  }) as LookupFunction;
}

const REDIRECT = new Set([301, 302, 303, 307, 308]);
const TLS_ERROR = /CERT|SELF_SIGNED|UNABLE_TO|ALTNAME/;

export class SafeClient {
  private readonly options: SafeClientOptions;
  private count = 0;
  private lastStart = 0;

  constructor(options: SafeClientOptions) {
    this.options = options;
  }

  get requestsMade(): number {
    return this.count;
  }

  /**
   * Solo GET. `headers` aggiunge intestazioni (per esempio la chiave pubblica di Supabase): non possono
   * sostituire user-agent, accept-encoding o host.
   */
  async get(target: URL, redirectsLeft = 3, headers: Record<string, string> = {}): Promise<SafeResponse> {
    this.assertAllowed(target);
    if (this.count >= this.options.maxRequests) {
      throw new BudgetExceededError(tr(`limit of ${this.options.maxRequests} requests reached`, `limite di ${this.options.maxRequests} richieste raggiunto`));
    }
    this.count++;
    const wait = this.lastStart + this.options.minIntervalMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.lastStart = Date.now();

    const res = await this.request(target, headers);
    const location = res.headers.location;
    if (REDIRECT.has(res.status) && typeof location === 'string' && redirectsLeft > 0) {
      let next: URL;
      try {
        next = new URL(location, target);
      } catch {
        return res;
      }
      if (next.hostname !== this.options.host || !this.protocolAllowed(next)) return { ...res, redirectedOffHost: true };
      return this.get(next, redirectsLeft - 1, headers);
    }
    return res;
  }

  private protocolAllowed(u: URL): boolean {
    return u.protocol === 'https:' || (u.protocol === 'http:' && this.options.allowHttp === true);
  }

  private assertAllowed(u: URL): void {
    if (u.hostname !== this.options.host) throw new NetworkPolicyError(tr(`host not allowed: ${u.hostname}`, `host non consentito: ${u.hostname}`));
    if (!this.protocolAllowed(u)) throw new NetworkPolicyError(tr(`protocol not allowed: ${u.protocol}`, `protocollo non consentito: ${u.protocol}`));
    if (u.username || u.password) throw new NetworkPolicyError(tr('credentials in the address are not allowed', 'credenziali nell\'indirizzo non consentite'));
    if (u.port && !this.options.allowAnyPort && u.port !== '443' && u.port !== '80') {
      throw new NetworkPolicyError(tr(`port not allowed: ${u.port}`, `porta non consentita: ${u.port}`));
    }
    // Gli IP scritti nell'URL non passano dal lookup: vanno controllati qui.
    const bare = u.hostname.replace(/^\[|\]$/g, '');
    if (isIP(bare) && !this.options.allowPrivateNetwork && isBlockedAddress(bare)) {
      throw new NetworkPolicyError(tr(`network address not allowed (${bare})`, `indirizzo di rete non consentito (${bare})`));
    }
  }

  private request(u: URL, extra: Record<string, string> = {}): Promise<SafeResponse> {
    const { maxBytes, timeoutMs } = this.options;
    return new Promise((resolve, reject) => {
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.request(
        {
          protocol: u.protocol,
          hostname: u.hostname,
          port: u.port || undefined,
          path: `${u.pathname}${u.search}`,
          method: 'GET',
          headers: { accept: '*/*', ...withoutReserved(extra), 'user-agent': this.options.userAgent, 'accept-encoding': 'identity' },
          lookup: guardedLookup(this.options.allowPrivateNetwork === true),
          agent: false,
          rejectUnauthorized: true,
          ca: this.options.ca,
        },
        (res) => {
          const socket = res.socket as TLSSocket;
          const peer = typeof socket.getPeerCertificate === 'function' ? socket.getPeerCertificate() : null;
          const certificate =
            peer && peer.valid_to ? { validTo: new Date(peer.valid_to), subject: String(peer.subject?.CN ?? '') } : null;
          const chunks: Buffer[] = [];
          let size = 0;
          let truncated = false;
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve({
              url: u,
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
              truncated,
              certificate,
              redirectedOffHost: false,
            });
          };
          res.on('data', (chunk: Buffer) => {
            if (truncated) return;
            size += chunk.length;
            if (size > maxBytes) {
              truncated = true;
              chunks.push(chunk.subarray(0, chunk.length - (size - maxBytes)));
              res.destroy();
              finish();
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', finish);
          res.on('error', finish);
        },
      );
      req.setTimeout(timeoutMs, () => req.destroy(new Error(tr('timed out', 'tempo scaduto'))));
      req.on('error', (err: NodeJS.ErrnoException) => {
        if (err instanceof NetworkPolicyError) reject(err);
        else if (TLS_ERROR.test(err.code ?? '')) reject(new TlsCertificateError(err.code ?? '', err.message));
        else reject(err);
      });
      req.end();
    });
  }
}

const RESERVED_HEADERS = new Set(['host', 'user-agent', 'accept-encoding', 'content-length', 'transfer-encoding', 'connection', 'cookie']);

function withoutReserved(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) if (!RESERVED_HEADERS.has(k.toLowerCase())) out[k.toLowerCase()] = v;
  return out;
}
