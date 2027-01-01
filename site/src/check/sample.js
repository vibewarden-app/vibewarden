// Un'app inventata con i problemi più comuni, per vedere come funziona senza usare la propria. La chiave è finta, creata al momento.
const random = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'[b % 55]).join('');

export function sample() {
  const text = {
    'package.json': '{\n  "name": "pizzeria-booking",\n  "dependencies": {\n    "next": "15.1.0",\n    "@supabase/supabase-js": "2.47.0"\n  }\n}\n',
    'package-lock.json': JSON.stringify({ name: 'pizzeria-booking', lockfileVersion: 3, packages: { '': {}, 'node_modules/next': { version: '15.1.0' }, 'node_modules/@supabase/supabase-js': { version: '2.47.0' } } }, null, 2),
    '.gitignore': 'node_modules\n.next\n',
    '.env': `NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co\nRESEND_API_KEY=${['re', random(8), random(24)].join('_')}\n`,
    'src/lib/payments.ts': `import Stripe from 'stripe';\n\n// Deposit for large tables\nexport const stripe = new Stripe('${['sk', 'live', random(24)].join('_')}');\n`,
    'src/app/actions.ts': `'use server';\nimport { db } from '@/lib/db';\n\nexport async function cancelBooking(id: string) {\n  await db.booking.delete({ where: { id } });\n}\n`,
    'supabase/migrations/20260310090000_init.sql': 'create table public.bookings (\n  id uuid primary key,\n  user_id uuid not null,\n  guest_name text,\n  phone text\n);\n',
  };
  const files = new Map(Object.entries(text).map(([path, t]) => [path, new TextEncoder().encode(t)]).map(([path, data]) => [path, { size: data.length, data }]));
  return { name: 'pizzeria-booking', files, tracked: new Set(files.keys()) };
}
