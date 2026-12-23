// Lista d'attesa di VibeWarden Pro: riceve l'email dal modulo del sito e la salva in Workers KV.
// Pubblicato come Worker "vibewarden-waitlist" sulla rotta vibewarden.app/api/waitlist.
// Salva solo email, lingua, piano e data. Niente IP in chiaro: per il limite di richieste se ne usa un'impronta che scade in un'ora.
const ORIGINS = new Set(['https://vibewarden.app', 'https://www.vibewarden.app', 'https://vibewarden.pages.dev']);
const EMAIL = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,189}\.[A-Za-z]{2,24}$/;
const PER_HOUR = 5;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}

async function hash(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/waitlist') return json({ error: 'not_found' }, 404);
    if (request.method !== 'POST') return json({ error: 'method' }, 405);
    const origin = request.headers.get('origin');
    if (!origin || !ORIGINS.has(origin)) return json({ error: 'origin' }, 403);
    if (Number(request.headers.get('content-length') || 0) > 2048) return json({ error: 'too_large' }, 413);

    let data;
    try {
      data = await request.json();
    } catch {
      return json({ error: 'json' }, 400);
    }
    // Campo nascosto: lo compilano solo i bot.
    if (data && data.website) return json({ ok: true });
    const email = String((data && data.email) || '').trim().toLowerCase();
    if (!EMAIL.test(email)) return json({ error: 'email' }, 400);

    const hour = new Date().toISOString().slice(0, 13);
    const rateKey = `rate:${await hash(`${request.headers.get('cf-connecting-ip') || ''}|${hour}`)}`;
    const used = Number((await env.WAITLIST.get(rateKey)) || 0);
    if (used >= PER_HOUR) return json({ error: 'rate' }, 429);
    await env.WAITLIST.put(rateKey, String(used + 1), { expirationTtl: 3600 });

    const lang = data.lang === 'it' ? 'it' : 'en';
    const plan = ['agency', 'report'].includes(data.plan) ? data.plan : 'pro';
    const key = `email:${email}`;
    if (!(await env.WAITLIST.get(key))) {
      // I dati anche come metadati: la dashboard li legge con un solo elenco delle chiavi.
      const record = { date: new Date().toISOString(), lang, plan };
      await env.WAITLIST.put(key, JSON.stringify(record), { metadata: record });
    }
    return json({ ok: true });
  },
};
