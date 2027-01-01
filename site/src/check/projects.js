// "Le mie app": voto e storia di ogni progetto, salvati solo in questo browser (IndexedDB). Niente codice, chiavi o nomi di file.
const MAX_CHECKS = 24;

// ---------- solo dati ----------

/** Un controllo ridotto a numeri. */
export function snapshot(result, now) {
  const open = result.findings.filter((f) => !f.dismissed);
  const serious = open.filter((f) => f.severity === 'critical' || f.severity === 'high');
  const urgent = serious.filter((f) => !f.needsReview).length;
  return { at: now, score: result.score, urgent, unsure: serious.length - urgent, total: open.length };
}

/** keys sono le impronte dei problemi: bastano per dire cosa è stato risolto, non per capire cos'erano. */
const memory = (result) => ({ keys: result.findings.map((f) => f.key), dismissed: result.findings.filter((f) => f.dismissed).map((f) => f.key) });

export function addCheck(project, result, now) {
  return { ...project, ...memory(result), checks: [...project.checks, snapshot(result, now)].slice(-MAX_CHECKS) };
}

/** Dopo "non è un problema" il voto cambia, ma il controllo è sempre lo stesso. */
export function amendLast(project, result) {
  const last = project.checks.at(-1);
  return { ...project, ...memory(result), checks: [...project.checks.slice(0, -1), snapshot(result, last.at)] };
}

/** L'ultimo controllo salvato, nella forma che serve al confronto con quello nuovo. */
export function lastResult(project) {
  const last = project.checks.at(-1);
  const dismissed = new Set(project.dismissed);
  return { at: last.at, score: last.score, findings: project.keys.map((key) => ({ key, dismissed: dismissed.has(key) })) };
}

/** Prima chi ha qualcosa di grave, poi il più recente. */
export function sorted(projects) {
  const rank = (p) => (p.checks.at(-1).urgent ? 0 : 1);
  return [...projects].sort((a, b) => rank(a) - rank(b) || b.checks.at(-1).at - a.checks.at(-1).at);
}

export const canRepeat = (source) => source.kind === 'handle' || source.kind === 'github';

/** Il progetto salvato che corrisponde a questa scelta, oppure uno nuovo. target: l'app scelta a mano con "Scegli la versione nuova". */
export async function match(projects, source, name, target) {
  const chosen = target && projects.find((p) => p.id === target);
  if (chosen) return chosen;
  if (source.kind === 'github') {
    const { owner, repo, ref } = source.repo;
    const id = `github:${owner}/${repo}@${ref}`.toLowerCase();
    return projects.find((p) => p.id === id) ?? { id, kind: 'github', name, repo: source.repo, checks: [] };
  }
  if (source.kind === 'handle') {
    for (const p of projects) if (p.handle && (await p.handle.isSameEntry(source.handle))) return p;
    return { id: `folder:${crypto.randomUUID()}`, kind: 'handle', name, handle: source.handle, checks: [] };
  }
  const id = `file:${name}`;
  return projects.find((p) => p.id === id) ?? { id, kind: source.kind, name, checks: [] };
}

// ---------- salvataggio ----------

let opening;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('vibewarden', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}
async function store(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', mode);
    const request = action(tx.objectStore('projects'));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

/** In navigazione privata il salvataggio può mancare: il controllo funziona lo stesso, senza lista. */
export const all = () => store('readonly', (s) => s.getAll()).catch(() => []);
export const save = (project) => store('readwrite', (s) => s.put(project)).then(() => true, () => false);
export const remove = (id) => store('readwrite', (s) => s.delete(id)).catch(() => undefined);
