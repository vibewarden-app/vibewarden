import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activateLicense, deactivateLicense, getLicenseState, readStored, type LicenseDeps } from '../src/pro/license.ts';

const KEY = 'VIBEWARDEN-ABCDEF12-3456-4890-ABCD-EF1234567890';
const ORG = '11111111-1111-4111-8111-111111111111';
const PRO = '22222222-2222-4222-8222-222222222222';
const AGENCY = '33333333-3333-4333-8333-333333333333';
const product = { organizationId: ORG, benefits: { pro: PRO, agency: AGENCY }, buyUrl: '' };
const DAY = 86_400_000;

/** Polar simulato: percorsi, stati HTTP e messaggi presi dal loro codice (server/polar/license_key). */
function polar() {
  const state = { benefit: PRO, active: true, limitReached: false, down: false, http: 0, activationGone: false, expires: null as string | null, calls: [] as string[], bodies: [] as Array<Record<string, string>> };
  const refuse = (status: number, error: string, detail: string) => Response.json({ error, detail }, { status });
  const fetcher = (async (url: string, init?: RequestInit) => {
    if (state.down) throw new Error('getaddrinfo ENOTFOUND api.polar.sh');
    if (state.http) return new Response('<html>bad gateway</html>', { status: state.http });
    if (!url.startsWith('https://api.polar.sh/v1/customer-portal/license-keys/')) throw new Error(`indirizzo inatteso: ${url}`);
    const body = JSON.parse(String(init?.body)) as Record<string, string>;
    const endpoint = url.split('/').pop() ?? '';
    state.calls.push(endpoint);
    state.bodies.push(body);
    if (body.key !== KEY || body.organization_id !== ORG) return refuse(404, 'ResourceNotFound', 'Not found');
    const license = { id: 'lk', organization_id: ORG, benefit_id: state.benefit, status: 'granted', limit_activations: 3, expires_at: state.expires };
    if (endpoint === 'activate') {
      if (!state.active) return refuse(403, 'NotPermitted', 'License key is no longer active. This license key can not be activated.');
      if (state.limitReached) return refuse(403, 'NotPermitted', 'License key activation limit already reached');
      return Response.json({ id: 'act-1', license_key_id: 'lk', label: body.label, meta: {}, license_key: license });
    }
    if (body.activation_id && state.activationGone) return refuse(404, 'ResourceNotFound', 'Not found');
    if (endpoint === 'deactivate') return new Response(null, { status: 204 });
    if (!state.active) return refuse(404, 'ResourceNotFound', 'License key is no longer active.');
    return Response.json({ ...license, activation: null });
  }) as typeof fetch;
  return { state, fetcher };
}

let dir: string;
let now: number;
let ls: ReturnType<typeof polar>;
let deps: LicenseDeps;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'vibewarden-license-'));
  now = Date.parse('2026-11-27T10:00:00Z');
  ls = polar();
  deps = { fetcher: ls.fetcher, product, env: { VIBEWARDEN_CONFIG_DIR: dir }, now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('attivazione', () => {
  it('chiave valida: salvata con un nome di istanza anonimo', async () => {
    const stored = await activateLicense(KEY, deps);
    expect(stored.instanceId).toBe('act-1');
    expect(stored.instanceName).toMatch(/^vibewarden-[a-z0-9]+-[0-9a-f]{8}$/);
    expect(stored.instanceName).not.toContain(os.hostname());
    expect(readStored(deps.env)?.key).toBe(KEY);
  });
  it('chiave inesistente rifiutata, niente salvato', async () => {
    await expect(activateLicense('ZZZZZZZZ-0000-0000-0000-000000000000', deps)).rejects.toThrow('non trovata');
    expect(readStored(deps.env)).toBeNull();
  });
  it('chiave Agency: riconosce il piano', async () => {
    ls.state.benefit = AGENCY;
    expect((await activateLicense(KEY, deps)).productName).toBe('VibeWarden Agency');
  });
  it('chiave di un ALTRO prodotto rifiutata, e il posto occupato viene liberato', async () => {
    ls.state.benefit = '99999999-9999-4999-8999-999999999999';
    await expect(activateLicense(KEY, deps)).rejects.toThrow('non è una licenza di VibeWarden');
    expect(ls.state.calls).toEqual(['activate', 'deactivate']);
    expect(readStored(deps.env)).toBeNull();
  });
  it('troppi computer: dice come liberarne uno', async () => {
    ls.state.limitReached = true;
    await expect(activateLicense(KEY, deps)).rejects.toThrow('vibewarden deactivate');
  });
  it('abbonamento finito: motivo chiaro', async () => {
    ls.state.active = false;
    await expect(activateLicense(KEY, deps)).rejects.toThrow('abbonamento è terminato');
  });
  it('rete assente: messaggio chiaro, niente salvato', async () => {
    ls.state.down = true;
    await expect(activateLicense(KEY, deps)).rejects.toThrow('non è cambiato nulla');
    expect(readStored(deps.env)).toBeNull();
  });
  it('formato non valido rifiutato senza chiamate di rete', async () => {
    await expect(activateLicense('abc', deps)).rejects.toThrow('formato');
    expect(ls.state.calls).toEqual([]);
  });
  it('negozio non ancora configurato: attivazione disabilitata', async () => {
    await expect(activateLicense(KEY, { ...deps, product: { organizationId: '', benefits: {}, buyUrl: '' } })).rejects.toThrow('non sono ancora attive');
  });
});

describe('cache di 30 giorni', () => {
  beforeEach(async () => {
    await activateLicense(KEY, deps);
    ls.state.calls.length = 0;
  });

  it('entro 30 giorni: Pro senza rete', async () => {
    now += 10 * DAY;
    expect((await getLicenseState({ offline: false }, deps)).pro).toBe(true);
    expect(ls.state.calls).toEqual([]);
  });
  it('oltre 30 giorni e --offline: Pro sospeso', async () => {
    now += 31 * DAY;
    expect((await getLicenseState({ offline: true }, deps)).pro).toBe(false);
  });
  it('oltre 30 giorni e rete giù: Pro sospeso, licenza conservata', async () => {
    now += 31 * DAY;
    ls.state.down = true;
    expect((await getLicenseState({ offline: false }, deps)).pro).toBe(false);
    expect(readStored(deps.env)).not.toBeNull();
  });
  it('oltre 30 giorni e online: riconvalida e rinnova la cache', async () => {
    now += 31 * DAY;
    const state = await getLicenseState({ offline: false }, deps);
    expect(state).toMatchObject({ pro: true, source: 'online' });
    expect(readStored(deps.env)?.validatedAt).toBe(new Date(now).toISOString());
  });
  it.each([429, 500, 502])('oltre 30 giorni e Polar risponde %i: la licenza NON va persa', async (status) => {
    now += 31 * DAY;
    ls.state.http = status;
    expect((await getLicenseState({ offline: false }, deps)).pro).toBe(false);
    expect(readStored(deps.env)).not.toBeNull();
    ls.state.http = 0;
    expect((await getLicenseState({ offline: false }, deps)).pro).toBe(true);
  });
  it('passaggio da Pro ad Agency: il nome si aggiorna da solo', async () => {
    now += 31 * DAY;
    ls.state.benefit = AGENCY;
    expect(await getLicenseState({ offline: false }, deps)).toMatchObject({ pro: true, productName: 'VibeWarden Agency' });
  });
  it('chiave scaduta secondo Polar: Pro off', async () => {
    now += 31 * DAY;
    ls.state.expires = new Date(now - DAY).toISOString();
    expect((await getLicenseState({ offline: false }, deps)).pro).toBe(false);
  });
  it('licenza revocata: Pro off e file rimosso', async () => {
    now += 31 * DAY;
    ls.state.active = false;
    expect((await getLicenseState({ offline: false }, deps)).pro).toBe(false);
    expect(readStored(deps.env)).toBeNull();
  });
  it('deactivate libera l\'attivazione e cancella il file', async () => {
    expect(await deactivateLicense(deps)).toContain('disattivata');
    expect(ls.state.calls).toEqual(['deactivate']);
    expect(readStored(deps.env)).toBeNull();
  });
  it('deactivate con il posto già liberato dal portale: va a buon fine lo stesso', async () => {
    ls.state.activationGone = true;
    expect(await deactivateLicense(deps)).toContain('disattivata');
    expect(readStored(deps.env)).toBeNull();
  });
});

describe('CI', () => {
  it('VIBEWARDEN_LICENSE viene solo validata, mai attivata', async () => {
    const state = await getLicenseState({ offline: false }, { ...deps, env: { ...deps.env, VIBEWARDEN_LICENSE: KEY } });
    expect(state).toMatchObject({ pro: true, source: 'env' });
    expect(ls.state.calls).toEqual(['validate']);
    // Senza activation_id: Polar non occupa un posto.
    expect(ls.state.bodies[0]).toEqual({ key: KEY, organization_id: ORG });
  });
  it('nessuna licenza: motivo chiaro', async () => {
    const state = await getLicenseState({ offline: false }, deps);
    expect(state.pro).toBe(false);
    if (!state.pro) expect(state.reason).toContain('activate');
  });
});
