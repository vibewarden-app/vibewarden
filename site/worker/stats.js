// Statistiche di VibeWarden: ogni 6 ore salva in Workers KV i numeri del repository GitHub,
// perché GitHub conserva il traffico solo per 14 giorni. La dashboard li legge da KV.
// Senza il secret GITHUB_TOKEN salva solo stelle, fork e osservatori (dati pubblici).
// Con GITHUB_TOKEN (token di sola lettura sul repository) salva anche download (clone) e visite.
const REPO = 'vibewarden-app/vibewarden';

async function gh(path, env) {
  const headers = { 'user-agent': 'vibewarden-stats', accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  const r = await fetch(`https://api.github.com${path}`, { headers });
  if (!r.ok) return { error: r.status };
  return r.json();
}

async function collect(env) {
  const at = new Date().toISOString();
  const repo = await gh(`/repos/${REPO}`, env);
  if (!repo.error) {
    const snap = { at, stars: repo.stargazers_count, forks: repo.forks_count, watchers: repo.subscribers_count, issues: repo.open_issues_count };
    await env.STATS.put(`repo:${at.slice(0, 10)}`, JSON.stringify(snap), { metadata: snap });
  }
  if (!env.GITHUB_TOKEN) return;
  const [clones, views, refs] = await Promise.all([
    gh(`/repos/${REPO}/traffic/clones`, env),
    gh(`/repos/${REPO}/traffic/views`, env),
    gh(`/repos/${REPO}/traffic/popular/referrers`, env),
  ]);
  const days = {};
  for (const c of clones.clones || []) Object.assign((days[c.timestamp.slice(0, 10)] ??= {}), { clones: c.count, cloners: c.uniques });
  for (const v of views.views || []) Object.assign((days[v.timestamp.slice(0, 10)] ??= {}), { views: v.count, visitors: v.uniques });
  for (const [day, d] of Object.entries(days)) {
    const record = { day, clones: d.clones ?? 0, cloners: d.cloners ?? 0, views: d.views ?? 0, visitors: d.visitors ?? 0, at };
    await env.STATS.put(`traffic:${day}`, JSON.stringify(record), { metadata: record });
  }
  if (Array.isArray(refs)) await env.STATS.put('referrers:latest', JSON.stringify({ at, referrers: refs }));
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(collect(env));
  },
  async fetch() {
    return new Response('not found', { status: 404 });
  },
};
