#!/usr/bin/env node
// Imposta in un colpo solo i valori che dipendono da te. Esempio:
//   npm run configure -- --polar-org <uuid> --polar-benefit pro=<uuid>,agency=<uuid>,report=<uuid> \
//     --checkout pro-year=https://buy.polar.sh/… --checkout pro-month=https://buy.polar.sh/… \
//     --owner-name "Mario Rossi" --contact-email info@esempio.it
// Si può rieseguire quando vuoi: ogni valore viene sostituito, non duplicato.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
  options: {
    'github-user': { type: 'string' },
    homepage: { type: 'string' },
    'polar-org': { type: 'string' },
    'polar-benefit': { type: 'string' },
    checkout: { type: 'string', multiple: true },
    'waitlist-url': { type: 'string' },
    'owner-name': { type: 'string' },
    'contact-email': { type: 'string' },
    version: { type: 'string' },
  },
});

const fail = (message) => {
  console.error(`Errore: ${message}`);
  process.exit(2);
};
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
let changed = 0;
const edit = (rel, transform) => {
  const before = read(rel);
  const after = transform(before);
  if (after !== before) {
    writeFileSync(path.join(ROOT, rel), after, 'utf8');
    changed++;
    console.log(`aggiornato ${rel}`);
  }
};
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const DOCS = [
  'README.md',
  'README.it.md',
  'plugin/README.md',
  'vscode/README.md',
  'docs/github-action.md',
  'docs/github-action.it.md',
  'docs/pubblicazione.md',
  'site/public/index.html',
  'site/public/it/index.html',
  'site/public/bot.html',
  'site/public/it/bot.html',
];
const LANDINGS = ['site/public/index.html', 'site/public/it/index.html'];
const PRIVACY = ['site/public/privacy.html', 'site/public/it/privacy.html'];

const user = values['github-user'];
if (user !== undefined) {
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(user)) fail(`nome utente GitHub non valido: ${user}`);
  for (const rel of [...DOCS, 'package.json']) {
    edit(rel, (text) =>
      text
        .replace(/<utente-github>|&lt;utente-github&gt;/g, user)
        .replace(/(github\.com\/|marketplace add |uses: )[A-Za-z0-9-]+(\/vibewarden)/g, `$1${user}$2`),
    );
  }
}

const homepage = values.homepage;
if (homepage !== undefined) {
  if (!/^https:\/\/[a-z0-9.-]+(?:\/[\w./-]*)?$/i.test(homepage) || homepage.endsWith('/')) {
    fail('homepage deve essere un indirizzo https:// senza "/" finale');
  }
  const current = /HOMEPAGE = '([^']+)'/.exec(read('src/core/util.ts'))?.[1];
  if (!current) fail('HOMEPAGE non trovato in src/core/util.ts');
  const files = [
    'src/core/util.ts',
    '.claude-plugin/marketplace.json',
    'plugin/.claude-plugin/plugin.json',
    ...LANDINGS,
    'site/public/bot.html',
    'site/public/it/bot.html',
  ];
  for (const rel of files) edit(rel, (text) => text.replace(new RegExp(escapeRegExp(current), 'g'), homepage));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PLANS = ['pro', 'agency', 'report'];
const pair = (text, what) => {
  const at = text.indexOf('=');
  if (at < 1) fail(`${what}: scrivi nome=valore, non "${text}"`);
  return [text.slice(0, at).trim(), text.slice(at + 1).trim()];
};

const org = values['polar-org']?.trim().toLowerCase();
if (org !== undefined) {
  if (!UUID.test(org)) fail('polar-org deve essere l\'Organization ID di Polar (un UUID)');
  edit('src/pro/config.ts', (t) => t.replace(/organizationId: '[^']*',/, `organizationId: '${org}',`));
}

if (values['polar-benefit'] !== undefined) {
  const benefits = values['polar-benefit'].split(',').map((x) => pair(x, 'polar-benefit'));
  for (const [plan, id] of benefits) {
    if (!PLANS.includes(plan)) fail(`polar-benefit: piano sconosciuto "${plan}" (usa ${PLANS.join(', ')})`);
    if (!UUID.test(id.toLowerCase())) fail(`polar-benefit ${plan}: l'ID deve essere un UUID`);
  }
  if (new Set(benefits.map(([, id]) => id.toLowerCase())).size !== benefits.length) fail('polar-benefit: due piani hanno lo stesso ID');
  edit('src/pro/config.ts', (t) => t.replace(/benefits: \{[^}]*\},/, `benefits: { ${benefits.map(([p, id]) => `${p}: '${id.toLowerCase()}'`).join(', ')} },`));
}

const CHECKOUTS = ['pro-year', 'pro-month', 'agency-year', 'agency-month', 'report'];
if (values.checkout !== undefined) {
  for (const [name, url] of values.checkout.map((x) => pair(x, 'checkout'))) {
    if (!CHECKOUTS.includes(name)) fail(`checkout: nome sconosciuto "${name}" (usa ${CHECKOUTS.join(', ')})`);
    if (!/^https:\/\/(?:buy\.)?polar\.sh\/[\w./?=&-]+$/i.test(url)) fail(`checkout ${name}: deve essere un link https://buy.polar.sh/...`);
    for (const page of LANDINGS) edit(page, (t) => t.replace(new RegExp(`href="[^"]*" data-checkout="${name}"`), `href="${escapeHtml(url)}" data-checkout="${name}"`));
  }
  // Solo quando TUTTI i link ci sono: compaiono i pulsanti di acquisto e sparisce la lista d'attesa.
  for (const page of LANDINGS) {
    edit(page, (t) => {
      if (/href="#(?:prezzi|pricing)" data-checkout/.test(t)) return t;
      return t
        .replace(/(<[a-z]+ data-pro="buy"[^>]*?) hidden>/g, '$1>')
        .replace(/data-pro="waitlist"(?! hidden)/g, 'data-pro="waitlist" hidden');
    });
  }
}

const waitlist = values['waitlist-url'];
if (waitlist !== undefined) {
  if (!/^https:\/\/[^\s"<>]+$/i.test(waitlist)) fail('waitlist-url deve essere un indirizzo https:// (es. il link di un modulo Tally)');
  for (const page of LANDINGS) edit(page, (text) => text.replace(/data-waitlist-url="[^"]*"/, `data-waitlist-url="${escapeHtml(waitlist)}"`));
}

if (values['owner-name'] !== undefined) {
  for (const page of PRIVACY) edit(page, (text) => text.replace(/(<span data-owner>)[^<]*(<\/span>)/, `$1${escapeHtml(values['owner-name'])}$2`));
}
if (values['contact-email'] !== undefined) {
  if (!/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(values['contact-email'])) fail('email non valida');
  for (const page of PRIVACY) edit(page, (text) => text.replace(/(<span data-email>)[^<]*(<\/span>)/, `$1${escapeHtml(values['contact-email'])}$2`));
  // Senza un modulo esterno, la lista d'attesa di Pro arriva a questo indirizzo via email.
  for (const page of LANDINGS) edit(page, (text) => text.replace(/data-waitlist-email="[^"]*"/, `data-waitlist-email="${escapeHtml(values['contact-email'])}"`));
}

const version = values.version;
if (version !== undefined) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/.test(version)) fail(`versione non valida: ${version}`);
  edit('package.json', (t) => t.replace(/("version": ")[^"]+(")/, `$1${version}$2`));
  edit('vscode/package.json', (t) => t.replace(/("version": ")[^"]+(")/, `$1${version}$2`));
  edit('plugin/.claude-plugin/plugin.json', (t) => t.replace(/("version": ")[^"]+(")/, `$1${version}$2`));
  edit('.claude-plugin/marketplace.json', (t) => t.replace(/("version": ")[^"]+(")/, `$1${version}$2`));
  edit('action.yml', (t) => t.replace(/(version:\n\s+description: [^\n]+\n\s+default: ')[^']+(')/, `$1${version}$2`));
  for (const rel of ['plugin/skills/scan/SKILL.md', ...DOCS]) {
    edit(rel, (t) => t.replace(/vibewarden[@#]v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?/g, (m) => (m.includes('#') ? `vibewarden#v${version}` : m.includes('@v') ? `vibewarden@v${version}` : `vibewarden@${version}`)).replace(/(\| `version` \| `)[^`]+(`)/, `$1${version}$2`));
  }
}

console.log(changed === 0 ? 'Nessuna modifica.' : `${changed} file aggiornati. Controlla con: npm run check:release`);
