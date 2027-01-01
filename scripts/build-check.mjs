#!/usr/bin/env node
// Prepara la pagina di controllo del sito (site/public/check/): lo stesso scanner del programma, per il browser.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'site/src/check');
const shims = path.join(src, 'shims');

export function plugin() {
  const aliases = { 'node:fs': 'fs.js', 'node:path': 'path.js', 'node:crypto': 'crypto.js' };
  return {
    name: 'vibewarden-browser',
    resolveId(id, importer = '') {
      if (aliases[id]) return path.join(shims, aliases[id]);
      if (id === 'virtual:templates' || id === 'virtual:version') return `\0${id}`;
      if (/\/core\/git\.ts$|^\.\/git\.ts$/.test(id) && importer.startsWith(path.join(root, 'src'))) return path.join(shims, 'git.js');
      if (id.startsWith('node:')) throw new Error(`${id} non esiste nel browser (${importer})`);
      return null;
    },
    load(id) {
      if (id === '\0virtual:version') return `export const version = ${JSON.stringify(JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version)};`;
      if (id !== '\0virtual:templates') return null;
      const dir = path.join(root, 'templates/fix');
      const all = Object.fromEntries(readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => [f.split(path.sep).join('/'), readFileSync(path.join(dir, f), 'utf8')]));
      return `export default ${JSON.stringify(all)};`;
    },
  };
}

export async function buildCheck(outDir, entries = ['worker.js', 'page.js'], minify = true) {
  for (const entry of entries) {
    const bundle = await rolldown({ input: path.join(src, entry), plugins: [plugin()], platform: 'browser' });
    await bundle.write({ file: path.join(outDir, entry), format: 'esm', minify, codeSplitting: false });
    await bundle.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildCheck(path.join(root, 'site/public/check'));
  console.log('site/public/check pronto.');
}
