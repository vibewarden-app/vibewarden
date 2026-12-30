#!/usr/bin/env node
// Genera il report di esempio del sito (site/public/sample-report.html e it/report-esempio.html):
// una scansione vera di un'app inventata, con lo stesso report che Pro prepara per il cliente.
// I segreti sono finti, composti a runtime, e nel report compaiono solo mascherati.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setLang } from '../dist/core/i18n.js';
import { renderHtmlReport } from '../dist/pro/html-report.js';
import { runScan } from '../dist/scan.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const rand = (n) => randomBytes(n * 2).toString('base64url').replace(/[-_]/g, 'x').slice(0, n);
const stripe = ['sk', 'live', rand(24)].join('_');

const FILES = {
  'package.json': JSON.stringify({ name: 'marios-pizzeria-booking', private: true, dependencies: { next: '16.0.0' } }, null, 2),
  'package-lock.json': JSON.stringify({ name: 'marios-pizzeria-booking', lockfileVersion: 3, requires: true, packages: { '': { name: 'marios-pizzeria-booking', dependencies: { next: '16.0.0' } }, 'node_modules/next': { version: '16.0.0' } } }, null, 2),
  '.gitignore': 'node_modules\n.next\n.env\n',
  'src/lib/payments.ts': `import Stripe from 'stripe';\n\n// Deposit for large tables\nexport const stripe = new Stripe('${stripe}');\n`,
  'src/app/page.tsx': `export default function Home() {\n  return <main>Mario's Pizzeria</main>;\n}\n`,
  'src/app/api/bookings/export/route.ts': `import { db } from '@/lib/db';\n\nexport async function GET() {\n  const rows = await db.from('bookings').select('*');\n  return Response.json(rows);\n}\n`,
  'supabase/migrations/20261120090000_init.sql': `create table public.bookings (\n  id uuid primary key default gen_random_uuid(),\n  user_id uuid not null,\n  guest_name text,\n  phone text,\n  day date\n);\n\ncreate table public.reviews (id uuid primary key, user_id uuid not null, body text);\nalter table public.reviews enable row level security;\ncreate policy "logged in users edit reviews" on public.reviews\n  for update to authenticated using (auth.uid() is not null);\n`,
};

const NOTE = {
  en: ['Sample report. The studio, the client and the app are invented; the scan and the results are real.', 'Back to vibewarden.app', '/'],
  it: ['Report di esempio. Lo studio, il cliente e l\'app sono inventati; la scansione e i risultati sono veri.', 'Torna a vibewarden.app', '/it/'],
};

const dir = mkdtempSync(path.join(tmpdir(), 'vw-sample-'));
const app = path.join(dir, 'booking-app');
for (const [file, text] of Object.entries(FILES)) {
  mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
  writeFileSync(path.join(app, file), text);
}
const git = (...args) => execFileSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.com', ...args], { cwd: app, stdio: 'ignore' });
git('init', '-q');
git('add', '-A');
git('commit', '-qm', 'First version');


const TITLE = {"en": "Sample security report for an AI-built app | VibeWarden", "it": "Report di sicurezza di esempio per app AI | VibeWarden"};
const esc = (t) => t.replace(/&/g, '&amp;').replace(/'/g, '&#39;');
for (const [lang, client, out] of [['en', "Mario's Pizzeria", 'sample-report.html'], ['it', 'Pizzeria da Mario', 'it/report-esempio.html']]) {
  setLang(lang);
  const result = await runScan({ root: app, history: true, offline: true, userAgent: `vibewarden/${version}` });
  // Senza rete il controllo dei pacchetti non gira: l'avviso resta nel report, com'e' giusto.
  const [note, back, href] = NOTE[lang];
  const html = renderHtmlReport(result, version, { name: 'Rossi Studio', client }, { owasp: true })
    .replace('<main>', `<main>\n<p class="noprint" style="margin:0 0 28px;padding:12px 16px;border-radius:10px;background:#0f3a2a;color:#e8eeea">${esc(note)} <a href="${href}" style="color:#3ee6a3;white-space:nowrap">${back}</a></p>`)
    .replace(/<title>.*?<\/title>/, `<title>${TITLE[lang]}</title>`)
    .replace('</title>', `</title>\n<link rel="canonical" href="https://vibewarden.app/${out.replace(/\.html$/, '')}">\n<link rel="alternate" hreflang="en" href="https://vibewarden.app/sample-report">\n<link rel="alternate" hreflang="it" href="https://vibewarden.app/it/report-esempio">\n<link rel="alternate" hreflang="x-default" href="https://vibewarden.app/sample-report">\n<meta name="description" content="${esc(note)}">`);
  if (html.includes(stripe)) throw new Error('A secret is not masked');
  writeFileSync(path.join(root, 'site/public', out), html);
  console.log(`${out}: ${result.score}/100, ${result.findings.length} problems (${result.findings.map((f) => f.ruleId).join(', ')}), warnings: ${result.warnings.map((w) => w.message).join(' | ') || 'none'}`);
}
rmSync(dir, { recursive: true, force: true });
