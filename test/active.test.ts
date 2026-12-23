import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { detectBackends, runActiveChecks, type FirebaseBackend } from '../src/pro/scan-url/active.ts';
import { runUrlScan } from '../src/pro/scan-url/index.ts';
import { verificationLine } from '../src/pro/scan-url/site-key.ts';

const REF = 'abcdefghijklmnopqrst';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.${'s'.repeat(43)}`;
}

const ANON = jwt({ iss: 'supabase', ref: REF, role: 'anon', iat: 1700000000, exp: 2000000000 });
const SERVICE = jwt({ iss: 'supabase', ref: REF, role: 'service_role', iat: 1700000000, exp: 2000000000 });

interface Server {
  port: number;
  hits: Array<{ method: string; url: string; headers: http.IncomingHttpHeaders }>;
  close: () => void;
}

const open: Server[] = [];
afterEach(() => {
  while (open.length) open.pop()?.close();
});

async function serve(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<Server> {
  const hits: Server['hits'] = [];
  const server = http.createServer((req, res) => {
    hits.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    handler(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const s = { port: (server.address() as AddressInfo).port, hits, close: () => server.close() };
  open.push(s);
  return s;
}

const local = { allowPrivateNetwork: true, allowHttp: true, allowAnyPort: true, minIntervalMs: 0 };

describe('detectBackends', () => {
  it('finds a Supabase project with its anon key and the tables the code uses', () => {
    const code = `const s=createClient("https://${REF}.supabase.co","${ANON}");s.from("orders").select();s.from('profiles')`;
    const [b] = detectBackends([code]);
    expect(b).toMatchObject({ kind: 'supabase', ref: REF, key: ANON, keyType: 'jwt', tables: ['orders', 'profiles'] });
  });

  it('never uses a service_role key, even when it is the only one', () => {
    expect(detectBackends([`createClient("https://${REF}.supabase.co","${SERVICE}")`])).toEqual([]);
  });

  it('accepts the new publishable keys', () => {
    const [b] = detectBackends([`createClient("https://${REF}.supabase.co","sb_publishable_${'A'.repeat(30)}")`]);
    expect(b).toMatchObject({ kind: 'supabase', keyType: 'publishable' });
  });

  it('finds a Firebase configuration and the collections the code uses', () => {
    const code = `initializeApp({apiKey:"AIza${'B'.repeat(35)}",projectId:"shop-app-123",databaseURL:"https://shop-app-123-default-rtdb.firebaseio.com"});collection(db,"invoices")`;
    const [b] = detectBackends([code]) as FirebaseBackend[];
    expect(b.kind).toBe('firebase');
    expect(b.projectId).toBe('shop-app-123');
    expect(b.databaseUrl?.hostname).toBe('shop-app-123-default-rtdb.firebaseio.com');
    expect(b.collections[0]).toBe('invoices');
    expect(b.collections).toContain('users');
  });

  it('finds nothing on a site without Supabase or Firebase', () => {
    expect(detectBackends(['<html>hello</html>', 'console.log(1)'])).toEqual([]);
  });
});

async function supabase(): Promise<Server> {
  return serve((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    if (req.headers.apikey !== ANON) {
      res.statusCode = 401;
      return res.end('{}');
    }
    if (u.pathname === '/rest/v1/') {
      return res.end(JSON.stringify({ paths: { '/': {}, '/users': {}, '/posts': {}, '/rpc/do_thing': {} } }));
    }
    if (u.pathname === '/rest/v1/users') {
      res.setHeader('content-range', '0-0/1240');
      return res.end(JSON.stringify([{ id: 1, email: 'mario.rossi@example.com', name: 'Mario', phone: '+39 333 0000000' }]));
    }
    if (u.pathname === '/rest/v1/posts') {
      res.setHeader('content-range', '*/0');
      return res.end('[]');
    }
    res.statusCode = 401;
    res.end('{"message":"permission denied"}');
  });
}

describe('active check through scan-url', () => {
  const siteKey = randomBytes(32).toString('hex');

  async function siteWithSupabase(): Promise<Server> {
    const bundle = `const c=createClient("https://${REF}.supabase.co","${ANON}");c.from("orders")`;
    return serve((req, res) => {
      if (req.url === '/.well-known/vibewarden.txt') return res.end(verificationLine(siteKey));
      if (req.url === '/app.js') return res.end(bundle);
      res.end('<!doctype html><html><head><script src="/app.js"></script></head></html>');
    });
  }

  it('proves which tables are readable, without ever showing the values', async () => {
    const site = await siteWithSupabase();
    const db = await supabase();
    const r = await runUrlScan({
      url: `http://127.0.0.1:${site.port}/`,
      siteKey,
      userAgent: 't',
      active: true,
      testOverrides: local,
      activeTestOverrides: { ...local, supabaseOrigin: () => `http://127.0.0.1:${db.port}` },
    });

    const act = r.findings.filter((f) => f.ruleId === 'ACT001');
    expect(act).toHaveLength(1);
    expect(act[0]?.details?.table).toBe('users');
    expect(act[0]?.severity).toBe('critical');
    expect(act[0]?.evidence).toMatch(/1[.,]240/);
    expect(act[0]?.evidence).toContain('email');
    const everything = JSON.stringify(r);
    expect(everything).not.toContain('mario.rossi@example.com');
    expect(everything).not.toContain('333 0000000');
    expect(everything).not.toContain(ANON);

    expect(db.hits.every((h) => h.method === 'GET')).toBe(true);
    expect(db.hits.some((h) => h.url.startsWith('/rest/v1/orders'))).toBe(true);
    expect(db.hits.some((h) => h.url.includes('rpc'))).toBe(false);
    expect(db.hits.length).toBeLessThanOrEqual(25);
  });

  it('without --active only says that Pro can verify, and sends nothing to the database', async () => {
    const site = await siteWithSupabase();
    const db = await supabase();
    const r = await runUrlScan({
      url: `http://127.0.0.1:${site.port}/`,
      siteKey,
      userAgent: 't',
      testOverrides: local,
      activeTestOverrides: { ...local, supabaseOrigin: () => `http://127.0.0.1:${db.port}` },
    });
    expect(db.hits).toHaveLength(0);
    expect(r.findings.some((f) => f.ruleId.startsWith('ACT'))).toBe(false);
    expect(r.warnings.some((w) => w.code === 'active-available')).toBe(true);
  });

  it('does nothing active when the ownership proof fails', async () => {
    const site = await serve((req, res) => res.end(req.url === '/app.js' ? `createClient("https://${REF}.supabase.co","${ANON}")` : '<script src="/app.js"></script>'));
    const db = await supabase();
    await expect(
      runUrlScan({
        url: `http://127.0.0.1:${site.port}/`,
        siteKey,
        userAgent: 't',
        active: true,
        testOverrides: local,
        activeTestOverrides: { ...local, supabaseOrigin: () => `http://127.0.0.1:${db.port}` },
      }),
    ).rejects.toThrow();
    expect(db.hits).toHaveLength(0);
  });
});

describe('active check of Firebase', () => {
  it('reports a readable Realtime Database and Firestore collection, with key and field names only', async () => {
    const rtdb = await serve((req, res) => res.end(req.url?.startsWith('/.json') ? '{"users":true,"orders":true}' : 'null'));
    const firestore = await serve((req, res) => {
      if (req.url?.includes('/documents/users')) {
        return res.end(JSON.stringify({ documents: [{ name: 'x', fields: { email: { stringValue: 'luca@example.com' }, plan: { stringValue: 'pro' } } }] }));
      }
      res.statusCode = 403;
      res.end('{"error":{"status":"PERMISSION_DENIED"}}');
    });
    const backend: FirebaseBackend = {
      kind: 'firebase',
      projectId: 'shop-app-123',
      databaseUrl: new URL(`http://127.0.0.1:${rtdb.port}`),
      apiKey: `AIza${'B'.repeat(35)}`,
      collections: ['users', 'orders'],
    };
    const r = await runActiveChecks([backend], { userAgent: 't', testOverrides: { ...local, firestoreOrigin: `http://127.0.0.1:${firestore.port}` } });
    expect(r.findings.map((f) => f.ruleId).sort()).toEqual(['ACT002', 'ACT003']);
    const fs = r.findings.find((f) => f.ruleId === 'ACT003');
    expect(fs?.details?.collection).toBe('users');
    expect(fs?.file).not.toContain('AIza');
    expect(JSON.stringify(r)).not.toContain('luca@example.com');
    expect(r.requests).toBe(3);
  });

  it('says so when nothing is readable', async () => {
    const rtdb = await serve((_req, res) => {
      res.statusCode = 401;
      res.end('{"error":"Permission denied"}');
    });
    const backend: FirebaseBackend = { kind: 'firebase', databaseUrl: new URL(`http://127.0.0.1:${rtdb.port}`), collections: [] };
    const r = await runActiveChecks([backend], { userAgent: 't', testOverrides: local });
    expect(r.findings).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(['active-clean']);
  });
});
