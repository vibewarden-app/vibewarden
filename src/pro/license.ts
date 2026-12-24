import { tr } from '../core/i18n.ts';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isObject } from '../core/util.ts';
import { isConfigured, PLAN_LABEL, POLAR, type PlanName, type ProductConfig } from './config.ts';

// Endpoint pubblici di Polar per i client: non richiedono chiavi nostre, nessun server di VibeWarden.
// https://polar.sh/docs/features/benefits/validate-license-keys
const API = 'https://api.polar.sh/v1/customer-portal/license-keys';
const CACHE_DAYS = 30;
const DAY_MS = 86_400_000;
const TIMEOUT_MS = 15_000;
const KEY_FORMAT = /^[A-Za-z0-9_-]{16,80}$/;

export class LicenseError extends Error {}
class LicenseNetworkError extends Error {}
/** Polar ha risposto che la chiave (o la sua attivazione) non è utilizzabile. */
class LicenseRefusedError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface StoredLicense {
  key: string;
  instanceId: string;
  instanceName: string;
  productName: string;
  validatedAt: string;
  expiresAt: string | null;
}

export type LicenseState =
  | { pro: true; source: 'cache' | 'online' | 'env'; productName: string; expiresAt: string | null }
  | { pro: false; reason: string };

export interface LicenseDeps {
  fetcher?: typeof fetch;
  product?: ProductConfig;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  /** Solo per le prove sulla sandbox di Polar. */
  api?: string;
}

export function licenseFile(env: NodeJS.ProcessEnv = process.env): string {
  if (env.VIBEWARDEN_CONFIG_DIR) return path.join(env.VIBEWARDEN_CONFIG_DIR, 'license.json');
  const base =
    process.platform === 'win32'
      ? (env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'))
      : (env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'));
  return path.join(base, 'vibewarden', 'license.json');
}

export async function activateLicense(key: string, deps: LicenseDeps = {}): Promise<StoredLicense> {
  const product = deps.product ?? POLAR;
  assertConfigured(product);
  const trimmed = key.trim();
  if (!KEY_FORMAT.test(trimmed)) throw new LicenseError(tr('The key is not in a valid format: copy it from the purchase email.', 'La chiave non ha un formato valido: copiala dall\'email di acquisto.'));

  // Nome anonimo: a Polar non inviamo nome del computer né dell'utente.
  const instanceName = `vibewarden-${process.platform}-${randomBytes(4).toString('hex')}`;
  let activation: Record<string, unknown>;
  try {
    activation = await callApi('activate', { key: trimmed, organization_id: product.organizationId, label: instanceName }, deps);
  } catch (err) {
    throw new LicenseError(err instanceof LicenseRefusedError ? explainRefusal(err) : unreachable(err));
  }
  const license = isObject(activation.license_key) ? activation.license_key : {};
  const instanceId = typeof activation.id === 'string' ? activation.id : '';
  const plan = planOf(license, product);
  if (!plan || !instanceId) {
    // Chiave valida ma di un altro prodotto: si libera subito il posto appena occupato.
    if (instanceId) await callApi('deactivate', { key: trimmed, organization_id: product.organizationId, activation_id: instanceId }, deps).catch(() => undefined);
    throw new LicenseError(tr('This key is not a VibeWarden licence.', 'Questa chiave non è una licenza di VibeWarden.'));
  }

  const stored: StoredLicense = {
    key: trimmed,
    instanceId,
    instanceName,
    productName: PLAN_LABEL[plan],
    validatedAt: new Date(nowOf(deps)).toISOString(),
    expiresAt: expiresAt(license),
  };
  writeStored(stored, deps.env);
  return stored;
}

export async function deactivateLicense(deps: LicenseDeps = {}): Promise<string> {
  const product = deps.product ?? POLAR;
  const stored = readStored(deps.env);
  if (!stored) return tr('No active licence on this computer.', 'Nessuna licenza attiva su questo computer.');
  try {
    await callApi('deactivate', { key: stored.key, organization_id: product.organizationId, activation_id: stored.instanceId }, deps);
  } catch (err) {
    // 404: il posto è già stato liberato (per esempio dal portale clienti) o la chiave non esiste più.
    if (!(err instanceof LicenseRefusedError)) throw new LicenseError(unreachable(err));
    if (err.status !== 404) throw new LicenseError(explainRefusal(err));
  }
  rmSync(licenseFile(deps.env), { force: true });
  return tr('Licence deactivated on this computer: you can activate it on another one.', 'Licenza disattivata su questo computer: puoi attivarla su un altro.');
}

/**
 * Stato Pro. In CI la chiave arriva da VIBEWARDEN_LICENSE e viene solo validata (non attivata,
 * per non consumare attivazioni a ogni esecuzione). In locale vale la cache per 30 giorni.
 */
export async function getLicenseState(options: { offline: boolean }, deps: LicenseDeps = {}): Promise<LicenseState> {
  const env = deps.env ?? process.env;
  const product = deps.product ?? POLAR;
  const envKey = env.VIBEWARDEN_LICENSE?.trim();

  if (envKey) {
    if (options.offline) return { pro: false, reason: tr('the licence in VIBEWARDEN_LICENSE must be validated online (--offline is on)', 'la licenza in VIBEWARDEN_LICENSE va validata online (--offline attivo)') };
    if (!isConfigured(product)) return { pro: false, reason: tr('Pro licences are not active yet in this version', 'le licenze Pro non sono ancora attive in questa versione') };
    try {
      const license = await callApi('validate', { key: envKey, organization_id: product.organizationId }, deps);
      const plan = usablePlan(license, product, nowOf(deps));
      if (plan) return { pro: true, source: 'env', productName: PLAN_LABEL[plan], expiresAt: expiresAt(license) };
      return { pro: false, reason: tr('invalid licence', 'licenza non valida') };
    } catch (err) {
      if (err instanceof LicenseRefusedError) return { pro: false, reason: explainRefusal(err) };
      return { pro: false, reason: tr(`could not validate the licence (${errorText(err)})`, `impossibile validare la licenza (${errorText(err)})`) };
    }
  }

  const stored = readStored(env);
  if (!stored) return { pro: false, reason: tr('no active licence (use "vibewarden activate <key>")', 'nessuna licenza attiva (usa "vibewarden activate <chiave>")') };
  const now = nowOf(deps);
  if (stored.expiresAt && Date.parse(stored.expiresAt) <= now) {
    return { pro: false, reason: tr('the licence has expired', 'la licenza è scaduta') };
  }
  const age = now - Date.parse(stored.validatedAt);
  if (age >= 0 && age < CACHE_DAYS * DAY_MS) {
    return { pro: true, source: 'cache', productName: stored.productName, expiresAt: stored.expiresAt };
  }
  if (options.offline) return { pro: false, reason: tr('the licence must be revalidated online (once every 30 days)', 'la licenza va riconvalidata online (una volta ogni 30 giorni)') };

  try {
    const license = await callApi('validate', { key: stored.key, organization_id: product.organizationId, activation_id: stored.instanceId }, deps);
    const plan = usablePlan(license, product, now);
    if (plan) {
      const productName = PLAN_LABEL[plan];
      writeStored({ ...stored, productName, validatedAt: new Date(now).toISOString(), expiresAt: expiresAt(license) }, env);
      return { pro: true, source: 'online', productName, expiresAt: expiresAt(license) };
    }
    rmSync(licenseFile(env), { force: true });
    return { pro: false, reason: tr('the licence is no longer valid', 'la licenza non è più valida') };
  } catch (err) {
    if (err instanceof LicenseRefusedError) {
      rmSync(licenseFile(env), { force: true });
      return { pro: false, reason: explainRefusal(err) };
    }
    return { pro: false, reason: tr(`could not revalidate the licence (${errorText(err)}); try again when you are online`, `impossibile riconvalidare la licenza (${errorText(err)}); riprova quando sei online`) };
  }
}

export function readStored(env: NodeJS.ProcessEnv = process.env): StoredLicense | null {
  const file = licenseFile(env);
  if (!existsSync(file)) return null;
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (
      isObject(data) &&
      typeof data.key === 'string' &&
      typeof data.instanceId === 'string' &&
      typeof data.validatedAt === 'string'
    ) {
      return {
        key: data.key,
        instanceId: data.instanceId,
        instanceName: typeof data.instanceName === 'string' ? data.instanceName : '',
        productName: typeof data.productName === 'string' ? data.productName : 'VibeWarden Pro',
        validatedAt: data.validatedAt,
        expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : null,
      };
    }
  } catch {
    // file danneggiato: come se non ci fosse
  }
  return null;
}

function writeStored(stored: StoredLicense, env: NodeJS.ProcessEnv = process.env): void {
  const file = licenseFile(env);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(stored, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Su Windows i permessi POSIX non si applicano: il file è nella cartella del profilo utente.
  }
}

async function callApi(
  endpoint: 'activate' | 'validate' | 'deactivate',
  params: Record<string, string>,
  deps: LicenseDeps,
): Promise<Record<string, unknown>> {
  const fetcher = deps.fetcher ?? fetch;
  let res: Response;
  try {
    res = await fetcher(`${deps.api ?? API}/${endpoint}`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new LicenseNetworkError(errorText(err));
  }
  if (res.status === 204) return {};
  const json: unknown = await res.json().catch(() => null);
  if (res.ok && isObject(json)) return json;
  // Solo 403 e 404 parlano della chiave. Tutto il resto (429, 5xx, proxy) è un guaio passeggero:
  // non deve mai far perdere la licenza a chi ha pagato.
  if ((res.status === 403 || res.status === 404) && isObject(json) && typeof json.detail === 'string') {
    throw new LicenseRefusedError(json.detail, res.status);
  }
  throw new LicenseNetworkError(tr(`invalid response (HTTP ${res.status})`, `risposta non valida (HTTP ${res.status})`));
}

/** I messaggi di Polar sono solo in inglese e parlano di "activation": qui diventano indicazioni utili. */
function explainRefusal(err: LicenseRefusedError): string {
  const detail = err.message.toLowerCase();
  if (detail.includes('limit')) {
    return tr(
      'this key is already active on the maximum number of computers: run "vibewarden deactivate" on one of them, or free a place from your Polar purchase page',
      'questa chiave è già attiva sul numero massimo di computer: esegui "vibewarden deactivate" su uno di questi, oppure libera un posto dalla pagina del tuo acquisto su Polar',
    );
  }
  if (detail.includes('expired')) return tr('the licence has expired', 'la licenza è scaduta');
  if (detail.includes('no longer active')) return tr('the subscription has ended or the licence was revoked', 'l\'abbonamento è terminato o la licenza è stata revocata');
  return tr('licence not found: copy the key from the purchase email', 'licenza non trovata: copia la chiave dall\'email di acquisto');
}

function unreachable(err: unknown): string {
  return tr(`could not reach the licence service (${errorText(err)}); nothing changed, try again in a moment`, `impossibile raggiungere il servizio delle licenze (${errorText(err)}); non è cambiato nulla, riprova tra poco`);
}

function planOf(license: Record<string, unknown>, product: ProductConfig): PlanName | null {
  if (license.organization_id !== product.organizationId || typeof license.benefit_id !== 'string') return null;
  const found = Object.entries(product.benefits).find(([, id]) => id === license.benefit_id);
  return found ? (found[0] as PlanName) : null;
}

/** Il piano, se la chiave è attiva e non scaduta. */
function usablePlan(license: Record<string, unknown>, product: ProductConfig, now: number): PlanName | null {
  if (license.status !== 'granted') return null;
  const until = expiresAt(license);
  if (until && Date.parse(until) <= now) return null;
  return planOf(license, product);
}

function assertConfigured(product: ProductConfig): void {
  if (!isConfigured(product)) throw new LicenseError(tr('Pro licences are not active yet in this version.', 'Le licenze Pro non sono ancora attive in questa versione.'));
}

function expiresAt(license: Record<string, unknown>): string | null {
  return typeof license.expires_at === 'string' ? license.expires_at : null;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : tr('unknown error', 'errore sconosciuto');
}

function nowOf(deps: LicenseDeps): number {
  return deps.now ? deps.now() : Date.now();
}
