import { makeFinding } from '../core/finding.ts';
import { LIMITS } from '../core/limits.ts';
import { TEST_FILE } from '../core/paths.ts';
import type { Finding, ProjectContext, ScanFile } from '../core/types.ts';
import { evidenceFor } from './secrets/detect.ts';

// Euristica statica: ogni finding è marcato "da verificare" (needsReview nel catalogo).
const CODE_FILE = /\.[cm]?[jt]sx?$/;
const NEXT_ROUTE = /(?:^|\/)app\/(?:(.*)\/)?route\.[cm]?[jt]sx?$/;
const PAGES_API = /(?:^|\/)pages\/(api\/.+)\.[cm]?[jt]sx?$/;
const NEXT_METHOD = /^\s*export\s+(?:async\s+)?(?:function\s+|const\s+)(GET|POST|PUT|PATCH|DELETE)\b/;
const EXPRESS_ROUTE =
  /\b(?:app|router|server|api|routes?)\.(get|post|put|patch|delete)\s*\(\s*(['"`])([^'"`\n]{1,200})\2\s*,([^\n]{0,300})/;
const AUTH =
  /\b(?:auth|getUser|getSession|getServerSession|getServerAuthSession|currentUser|requireAuth|requireUser|isAuthenticated|ensureAuthenticated|ensureLoggedIn|authenticate|authorize|verifyToken|verifyJwt|jwtVerify|withAuth|protect|protected|clerkMiddleware|getAuth|validateRequest|checkAuth|session)\b|jwt\.verify|passport\.authenticate|supabase\.auth/i;
// Nomi scelti dall'app per il proprio controllo: requireAdmin, ensureLoggedIn, checkJwt, adminOnly, authMiddleware, authenticateToken...
const GUARD_NAME =
  /\b(?:(?:require|ensure|enforce|verify)_?(?:Is)?_?(?:Admin|Auth\w*|User|Login|Logged_?In|Signed_?In|Owner|Roles?|Staff|Member|Session|(?:Access|Id)?_?Token|Jwt|Permissions?|Access)|(?:check|must|only|validate|assert)_?(?:Be)?_?(?:Admin|Auth\w*|Login|Logged_?In|Signed_?In|Roles?|Session|(?:Access)?_?Token|Jwt|Permissions?)|(?:admin|auth|user|login|owner|staff|member|role|jwt|token)_?(?:Only|Guard|Required|Middleware)|(?:authenticate|authorize)_?(?:Token|User|Admin|Request|Jwt|Roles?)?)\b/i;
// "isAdmin" vale solo se chiamato o passato come middleware: da solo può essere un semplice campo dei dati.
const IS_GUARD = /\bis_?(?:Admin|Auth\w*|LoggedIn|SignedIn|Owner|Staff)\b/i;
// In un file di Next.js il controllo dev'essere chiamato: importarlo non basta.
const GUARD_CALL = new RegExp(`${GUARD_NAME.source}\\s*\\(`, 'i');
const FILE_LEVEL_AUTH = /\b(?:app|router)\.use\(\s*[^)\n]{0,100}(?:auth|requireUser|protect|passport|jwt|session)/i;
const ROUTER_USE = /\b(?:app|router)\.use\(([^)\n]{0,100})/;
const PUBLIC_ROUTE =
  /(?:^|\/)(?:auth|login|logout|signin|signup|sign-in|sign-up|register|callback|oauth|health|healthz|status|ping|webhooks?|og|robots|sitemap)(?:\/|\.|$|\[)/i;
const MUTATING_PAGES_API = /req\.method\s*[!=]==?\s*['"](?:POST|PUT|PATCH|DELETE)['"]|\breq\.body\b/;
const HANDLER_WINDOW = 15;

/** true se il middleware (o proxy) di Next.js fa un controllo auth che copre le route /api. */
export function middlewareProtectsApi(content: string): boolean {
  if (!AUTH.test(content)) return false;
  if (!/\bmatcher\b/.test(content) || /\/api/.test(content)) return true;
  // "/((?!_next/static|favicon.ico).*)": copre tutto il sito, quindi anche le route, se non esclude api e se respinge chi non è entrato.
  return /\/\(\(\?!/.test(content) && !/\(\?![^)]*\bapi\b/.test(content) && /redirect|\b40[13]\b/.test(content);
}

export function checkApiRoutes(file: ScanFile, lines: string[], content: string, ctx: ProjectContext): Finding[] {
  if (!file.exposed || !CODE_FILE.test(file.path) || TEST_FILE.test(file.path)) return [];
  const next = NEXT_ROUTE.exec(file.path);
  if (next) return nextAppRoute(file, lines, content, ctx, routeFromSegments(next[1] ?? ''));
  const pages = PAGES_API.exec(file.path);
  if (pages) return nextPagesRoute(file, lines, content, ctx, routeFromSegments((pages[1] ?? '').replace(/\/index$/, '')));
  return expressRoutes(file, lines, content);
}

function nextAppRoute(file: ScanFile, lines: string[], content: string, ctx: ProjectContext, route: string): Finding[] {
  if (PUBLIC_ROUTE.test(route) || ctx.nextMiddlewareAuth || AUTH.test(content) || GUARD_CALL.test(content)) return [];
  const findings: Finding[] = [];
  lines.forEach((line, i) => {
    const method = NEXT_METHOD.exec(line)?.[1];
    if (method) findings.push(routeFinding(file, i, line, method, route));
  });
  return findings;
}

function nextPagesRoute(file: ScanFile, lines: string[], content: string, ctx: ProjectContext, route: string): Finding[] {
  if (PUBLIC_ROUTE.test(route) || ctx.nextMiddlewareAuth || AUTH.test(content) || GUARD_CALL.test(content)) return [];
  const index = Math.max(0, lines.findIndex((l) => /\bexport\s+default\b/.test(l)));
  const method = MUTATING_PAGES_API.test(content) ? 'POST' : 'GET';
  return [routeFinding(file, index, lines[index] ?? '', method, route)];
}

function expressRoutes(file: ScanFile, lines: string[], content: string): Finding[] {
  if (FILE_LEVEL_AUTH.test(content)) return [];
  const findings: Finding[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.length > LIMITS.maxLineLength) continue;
    // "router.use(requireAdmin)" senza percorso protegge tutte le route scritte dopo.
    const used = ROUTER_USE.exec(line)?.[1];
    if (used && !/^\s*['"`]/.test(used) && (GUARD_NAME.test(used) || IS_GUARD.test(used))) break;
    const m = EXPRESS_ROUTE.exec(line);
    if (!m?.[1] || !m[3]) continue;
    const route = m[3];
    if (PUBLIC_ROUTE.test(route)) continue;
    // Middleware tra percorso e handler, oppure controlli nelle prime righe dell'handler:
    // la finestra si ferma alla route successiva, il cui controllo auth non protegge questa.
    const body: string[] = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 1 + HANDLER_WINDOW); j++) {
      const next = lines[j] ?? '';
      if (EXPRESS_ROUTE.test(next) || ROUTER_USE.test(next)) break;
      body.push(next);
    }
    const handler = [m[4] ?? '', ...body].join('\n');
    if (AUTH.test(handler) || GUARD_NAME.test(handler) || IS_GUARD.test(m[4] ?? '') || /\breq\.user\b/.test(handler)) continue;
    findings.push(routeFinding(file, i, line, m[1].toUpperCase(), route));
  }
  return findings;
}

function routeFinding(file: ScanFile, index: number, line: string, method: string, route: string): Finding {
  return makeFinding(method === 'GET' ? 'API002' : 'API001', {
    file: file.path,
    line: index + 1,
    evidence: evidenceFor(line, false),
    details: { method, route },
  });
}

/** "api/(admin)/users/[id]" -> "/api/users/[id]": i gruppi tra parentesi e gli slot @ non fanno parte dell'URL. */
function routeFromSegments(segments: string): string {
  const parts = segments.split('/').filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith('@'));
  return `/${parts.join('/')}`;
}
