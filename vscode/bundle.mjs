// Copia lo scanner compilato dentro l'estensione: chi la installa non ha bisogno di Node né di npx.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const root = path.join(here, '..');
const out = path.join(here, 'scanner');
if (!existsSync(path.join(root, 'dist', 'cli.js'))) throw new Error('Manca dist/: esegui prima "npm run build" nella cartella principale.');
rmSync(out, { recursive: true, force: true });
cpSync(path.join(root, 'dist'), path.join(out, 'dist'), { recursive: true });
cpSync(path.join(root, 'templates'), path.join(out, 'templates'), { recursive: true });
const { name, version, license, type } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
writeFileSync(path.join(out, 'package.json'), `${JSON.stringify({ name, version, license, type }, null, 2)}\n`);
cpSync(path.join(root, 'LICENSE'), path.join(here, 'LICENSE'));
console.log(`Scanner ${version} copiato nell'estensione.`);
