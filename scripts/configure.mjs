#!/usr/bin/env node
// Imposta in un colpo solo i valori che dipendono da te. Esempio:
//   npm run configure -- --github-user mariorossi --store-id 12345 --product-id 67890 \
//     --checkout-url https://vibewarden.lemonsqueezy.com/buy/abc --owner-name "Mario Rossi" --contact-email info@esempio.it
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
    'store-id': { type: 'string' },
    'product-id': { type: 'string' },
    'checkout-url': { type: 'string' },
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

if (values['store-id'] !== undefined || values['product-id'] !== undefined) {
  const store = values['store-id'];
  const products = values['product-id'];
  if (store !== undefined && !/^\d+$/.test(store)) fail('store-id deve essere un numero');
  if (products !== undefined && !/^\d+(?:,\d+)*$/.test(products)) fail('product-id deve essere un numero (o più numeri separati da virgola)');
  edit('src/pro/config.ts', (text) => {
    let out = text;
    if (store !== undefined) out = out.replace(/storeId: \d+/, `storeId: ${store}`);
    if (products !== undefined) out = out.replace(/productIds: \[[^\]]*\]/, `productIds: [${products.split(',').join(', ')}]`);
    return out;
  });
}

const checkout = values['checkout-url'];
if (checkout !== undefined) {
  if (!/^https:\/\/[a-z0-9-]+\.lemonsqueezy\.com\/[\w./?=&-]+$/i.test(checkout)) fail('checkout-url deve essere un link https://<negozio>.lemonsqueezy.com/...');
  for (const page of LANDINGS) edit(page, (text) =>
    text
      .replace(/href="[^"]*" data-checkout/, `href="${escapeHtml(checkout)}" data-checkout`)
      // Pro ora si può comprare: compare "Acquista Pro", sparisce la lista d'attesa.
      .replace('<div data-pro="buy" hidden>', '<div data-pro="buy">')
      .replace(/<form data-pro="waitlist"(?! hidden)/, '<form data-pro="waitlist" hidden'),
  );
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
