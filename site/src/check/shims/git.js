// Al posto di src/core/git.ts: nel browser git non c'è. Quali file sono nel repository lo dicono GitHub, lo ZIP di GitHub
// o l'indice della cartella .git; cosa è escluso lo dicono i .gitignore.
import { gitignoreMatcher } from '../../../../src/core/gitignore.ts';
import { readFileSync } from './fs.js';

let tracked = null;
let matcher = null;

export function setTracked(set) {
  tracked = set;
  matcher = null;
}

export async function getGitInfo(root, candidates) {
  if (!tracked) return null;
  matcher = gitignoreMatcher(candidates.map((path) => ({ path })), (p) => {
    try {
      return readFileSync(`${root}/${p}`, 'utf8');
    } catch {
      return null;
    }
  });
  return { tracked, ignored: new Set(candidates.filter((p) => !tracked.has(p) && matcher(p))) };
}

export const ignoredDirectories = async (_root, dirs) => new Set(dirs.filter((d) => matcher?.(`${d}/x`)));
export const runGit = async () => null;
export const runGitRaw = async () => null;
export const streamGitLines = async () => 'failed';
