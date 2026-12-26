// Contatore anonimo di The Break-in: somma soltanto, per giorno, quante volte succede ogni cosa.
// Pubblicato come Worker "vibewarden-count" sulla rotta vibewarden.app/api/count, con un database D1 (binding DB).
// Non legge e non salva IP, browser, paese o identificativi: resta solo "giorno, evento, lingua, quanti".
const ORIGINS = new Set(['https://vibewarden.app', 'https://www.vibewarden.app']);
const EVENTS = new Set(['play', 'end', 'fixed', 'install', 'report']);
const DAY_MAX = 5000;
const reply = (status) => new Response(null, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/api/count') return reply(404);
    if (request.method !== 'POST') return reply(405);
    if (!ORIGINS.has(request.headers.get('origin'))) return reply(403);
    if (Number(request.headers.get('content-length') || 0) > 32) return reply(413);
    const [event, lang] = (await request.text()).slice(0, 32).split(' ');
    if (!EVENTS.has(event) || (lang !== 'en' && lang !== 'it')) return reply(400);
    await env.DB.prepare('INSERT INTO counts (day, event, lang, n) VALUES (?1, ?2, ?3, 1) ON CONFLICT (day, event, lang) DO UPDATE SET n = n + 1 WHERE n < ?4')
      .bind(new Date().toISOString().slice(0, 10), event, lang, DAY_MAX).run();
    return reply(204);
  },
};
