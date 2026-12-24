#!/usr/bin/env node
// Prova una chiave VERA su Polar: attiva, convalida, controlla la modalità GitHub, poi libera il posto.
//   npm run build && node scripts/test-polar.mjs <chiave> [--sandbox --org <uuid> --benefit <uuid>]
// Senza opzioni usa gli ID scritti in src/pro/config.ts. Non tocca la licenza di questo computer.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { POLAR } from '../dist/pro/config.js';
import { activateLicense, deactivateLicense, getLicenseState } from '../dist/pro/license.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { sandbox: { type: 'boolean', default: false }, org: { type: 'string' }, benefit: { type: 'string' } },
});
const key = positionals[0];
if (!key) {
  console.error('Uso: node scripts/test-polar.mjs <chiave> [--sandbox --org <uuid> --benefit <uuid>]');
  process.exit(2);
}
const dir = mkdtempSync(path.join(os.tmpdir(), 'vibewarden-polar-'));
const env = { VIBEWARDEN_CONFIG_DIR: dir };
const deps = {
  env,
  product: values.org ? { organizationId: values.org, benefits: { pro: values.benefit }, buyUrl: '' } : POLAR,
  ...(values.sandbox ? { api: 'https://sandbox-api.polar.sh/v1/customer-portal/license-keys' } : {}),
};
let failed = false;
const step = async (name, run) => {
  try {
    console.log(`OK    ${name}: ${await run()}`);
  } catch (err) {
    failed = true;
    console.log(`ERRORE ${name}: ${err.message}`);
  }
};
const pro = (state) => {
  if (!state.pro) throw new Error(state.reason);
  return `${state.productName}, ${state.expiresAt ? `scade il ${state.expiresAt.slice(0, 10)}` : 'senza scadenza'}`;
};
await step('attivazione', async () => (await activateLicense(key, deps)).productName);
if (!failed) {
  await step('riconvalida dopo 31 giorni', async () => pro(await getLicenseState({ offline: false }, { ...deps, now: () => Date.now() + 31 * 86_400_000 })));
  await step('chiave nei secret di GitHub', async () => pro(await getLicenseState({ offline: false }, { ...deps, env: { ...env, VIBEWARDEN_LICENSE: key } })));
  await step('disattivazione', () => deactivateLicense(deps));
}
rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
