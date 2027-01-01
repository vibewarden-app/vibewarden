import { tr } from '../../core/i18n.ts';
import { entropy, stripKnownPrefix } from '../../core/mask.ts';

export interface PatternContext {
  /** Testo della riga prima del match. */
  before: string;
  /** Resto della riga dopo il match. */
  rest: string;
  nextLine: string;
}

export interface SecretPattern {
  type: string;
  ruleId: string;
  /**
   * Sempre con flag g e quantificatori limitati ({n,m}, mai .* annidati):
   * il tempo resta lineare anche su input ostili.
   */
  regex: RegExp;
  /** Decide il ruleId finale, oppure null per scartare il match. */
  classify?: (value: string, ctx: PatternContext) => string | null;
  mask?: (value: string) => string;
  /** Tipo leggibile quando dipende dal contesto (es. Clerk usa lo stesso formato di Stripe). */
  describe?: (value: string, ctx: PatternContext) => string;
  /** Valore da cui calcolare l'impronta, se non è il match stesso. */
  fingerprintSource?: (value: string, ctx: PatternContext) => string;
  /** JWT e PEM hanno struttura propria: il filtro segnaposto/entropia non si applica. */
  skipPlaceholderCheck?: boolean;
}

const PEM_BODY = /^(?:\\n|\s)*[A-Za-z0-9+/]{40}/;

function jwtRole(token: string): string | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const json: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (json !== null && typeof json === 'object' && 'role' in json) {
      return typeof json.role === 'string' ? json.role : null;
    }
  } catch {
    // non è un JWT decodificabile
  }
  return null;
}

/** "CLERK_SECRET_KEY=sk_live_…" o "createClerkClient({ secretKey: 'sk_…' })": stesso formato di Stripe, altro servizio. */
function isClerk(ctx: PatternContext): boolean {
  return /clerk/i.test(ctx.before) || /clerk/i.test(ctx.rest.slice(0, 80));
}

/** Le chiavi Google (AIza…) sono anche quelle di Firebase e Maps, pubbliche: segnaliamo solo quelle di Gemini. */
const GEMINI_CONTEXT = /gemini|generative|genai|google[_-]?ai|aistudio/i;

/** Lettere, cifre, _ e -: un carattere "di parola" esteso, per chiudere i token che finiscono con - o _. */
const END = '(?![A-Za-z0-9_-])';

function service(type: string, regex: string, classify?: SecretPattern['classify']): SecretPattern {
  return { type, ruleId: 'SEC009', regex: new RegExp(regex, 'g'), classify };
}

/**
 * Servizi molto usati nelle app fatte con l'AI. Solo formati con un prefisso distintivo:
 * un token senza prefisso lo trova (da verificare) il controllo sul nome della variabile.
 */
const SERVICE_PATTERNS: SecretPattern[] = [
  service('Google Gemini API key', `\\bAIza[0-9A-Za-z_-]{35}${END}`, (_v, ctx) => (GEMINI_CONTEXT.test(ctx.before) ? 'SEC009' : null)),
  // Da maggio 2026 AI Studio crea solo chiavi "AQ.": sono sempre segrete, non serve il contesto.
  service('Google Gemini API key', `\\bAQ\\.[A-Za-z0-9_-]{40,120}${END}`),
  service('Google OAuth client secret', `\\bGOCSPX-[A-Za-z0-9_-]{28}${END}`),
  service('DeepSeek API key', '\\bsk-[a-f0-9]{32}\\b', (_v, ctx) => (/deepseek/i.test(ctx.before) ? 'SEC009' : null)),
  service('Perplexity API key', '\\bpplx-[A-Za-z0-9]{48}\\b'),
  service('ElevenLabs API key', '\\bsk_[a-f0-9]{48}\\b'),
  service('Tavily API key', `\\btvly-(?:dev-|prod-)?[A-Za-z0-9_-]{32,64}${END}`),
  service('Firecrawl API key', '\\bfc-[a-f0-9]{32}\\b'),
  service('GitLab token', `\\bglpat-[A-Za-z0-9_.-]{20,300}${END}`),
  service('PostHog personal API key', '\\bphx_[A-Za-z0-9]{43,48}\\b'),
  service('Airtable token', '\\bpat[A-Za-z0-9]{14}\\.[a-f0-9]{64}\\b'),
  service('Databricks token', '\\bdapi[a-f0-9]{32}\\b'),
  service('Sentry token', '\\bsntryu_[a-f0-9]{64}\\b'),
  service('Groq API key', '\\bgsk_[A-Za-z0-9]{52}\\b'),
  service('OpenRouter API key', '\\bsk-or-v1-[a-f0-9]{64}\\b'),
  service('xAI API key', '\\bxai-[A-Za-z0-9]{80}\\b'),
  service('Hugging Face token', '\\bhf_[A-Za-z]{34}\\b'),
  service('Replicate API token', '\\br8_[A-Za-z0-9]{37}\\b'),
  service('Slack token', `\\bxox[abposr]-[0-9A-Za-z-]{10,250}${END}`),
  service('Slack webhook', '\\bhttps://hooks\\.slack\\.com/services/T[A-Z0-9]{8,12}/B[A-Z0-9]{8,12}/[A-Za-z0-9]{24}\\b'),
  service('Discord bot token', `\\b[MNO][A-Za-z0-9_-]{23,27}\\.[A-Za-z0-9_-]{6}\\.[A-Za-z0-9_-]{27,40}${END}`),
  service('Discord webhook', `\\bhttps://(?:ptb\\.|canary\\.)?discord(?:app)?\\.com/api/webhooks/\\d{17,20}/[A-Za-z0-9_-]{60,68}${END}`),
  service('Telegram bot token', `\\b\\d{8,10}:AA[A-Za-z0-9_-]{33}${END}`),
  service('SendGrid API key', `\\bSG\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}${END}`),
  service('Resend API key', '\\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{20,32}\\b'),
  service('Mailgun API key', '\\bkey-[a-f0-9]{32}\\b'),
  service('Twilio API key', '\\bSK[a-f0-9]{32}\\b'),
  service('Stripe webhook secret', '\\bwhsec_[A-Za-z0-9+/=]{32,100}'),
  service('Supabase access token', '\\bsbp_[a-f0-9]{40}\\b'),
  service('npm token', '\\bnpm_[A-Za-z0-9]{36}\\b'),
  service('Shopify access token', '\\bshp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}\\b'),
  service('Mapbox secret token', `\\bsk\\.eyJ[A-Za-z0-9_-]{40,300}\\.[A-Za-z0-9_-]{20,100}${END}`),
  service('DigitalOcean token', '\\bdop_v1_[a-f0-9]{64}\\b'),
  service('Linear API key', '\\blin_api_[A-Za-z0-9]{40}\\b'),
  service('Notion token', '\\bntn_[A-Za-z0-9]{40,60}\\b'),
];

/** Utente, password e host in un indirizzo di database o di coda: postgres://utente:password@host. */
const DB_URL =
  /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql|sqlserver|cockroachdb)(?:\+[a-z0-9]{1,20})?:\/\/[^\s:@/'"`]{1,100}:[^\s@'"`]{1,200}@[^\s/:'"`?]{1,253}/g;
const DB_URL_PARTS = /^([^:]+:\/\/)([^:]*):(.*)@([^@]+)$/;
/** Host di sviluppo: un database sul proprio computer o in un container della stessa rete. */
const LOCAL_HOST = /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|host\.docker\.internal|db|database|postgres|postgresql|mysql|mariadb|mongo|mongodb|redis|rabbitmq)$/i;

/** Parti di esempio della documentazione: someuser, somepassword, myhost, your_db… */
const EXAMPLE_PART = /^(?:some|my|your|the)[_-]?(?:user(?:name)?|pass(?:word)?|pwd|host(?:name)?|server|db|database)\d*$/i;

function dbUrlHasRealPassword(value: string): boolean {
  const m = DB_URL_PARTS.exec(value);
  if (!m) return false;
  const password = m[3] ?? '';
  const host = m[4] ?? '';
  if (LOCAL_HOST.test(host) || PLACEHOLDER.test(host) || EXAMPLE_PART.test(host) || EXAMPLE_PART.test(m[2] ?? '')) return false;
  // Variabili e modelli: ${DB_PASS}, $PASSWORD, {password}, %s, [YOUR-PASSWORD].
  if (/^[$%{[]/.test(password) || /[{}]/.test(password)) return false;
  return !PLACEHOLDER.test(password) && !EXAMPLE_PART.test(password) && !/^(?:password|pass|pwd|secret)$/i.test(password);
}

function maskDbUrl(value: string): string {
  const m = DB_URL_PARTS.exec(value);
  return m ? `${m[1]}${m[2]}:****@${m[4]}` : '****';
}

export const SECRET_PATTERNS: SecretPattern[] = [
  {
    type: 'Anthropic API key',
    ruleId: 'SEC001',
    regex: /\bsk-ant-(?:api|admin|oat|ort)\d{2}-[A-Za-z0-9_-]{32,200}/g,
  },
  {
    type: 'OpenAI API key',
    ruleId: 'SEC002',
    regex: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,200}/g,
  },
  {
    type: 'OpenAI API key',
    ruleId: 'SEC002',
    regex: /\bsk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}\b/g,
  },
  {
    type: 'Stripe secret key',
    ruleId: 'SEC003',
    regex: /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,247}\b/g,
    classify: (value, ctx) => (isClerk(ctx) ? 'SEC009' : value.includes('_live_') ? 'SEC003' : 'SEC004'),
    describe: (_value, ctx) => (isClerk(ctx) ? 'Clerk secret key' : 'Stripe secret key'),
  },
  {
    type: 'Supabase secret key',
    ruleId: 'SEC005',
    regex: /\bsb_secret_[A-Za-z0-9_-]{20,200}/g,
  },
  {
    type: 'Supabase service_role key',
    ruleId: 'SEC005',
    regex: /\beyJ[A-Za-z0-9_-]{8,2000}\.eyJ[A-Za-z0-9_-]{8,4000}\.[A-Za-z0-9_-]{8,1000}/g,
    // La anon key è pubblica per design: segnaliamo solo la service_role.
    classify: (value) => (jwtRole(value) === 'service_role' ? 'SEC005' : null),
    skipPlaceholderCheck: true,
  },
  {
    type: 'AWS access key',
    ruleId: 'SEC006',
    regex: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  },
  {
    type: 'GitHub token',
    ruleId: 'SEC007',
    regex: /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g,
  },
  {
    type: 'GitHub token',
    ruleId: 'SEC007',
    regex: /\bgithub_pat_[A-Za-z0-9_]{22,255}\b/g,
  },
  {
    type: 'Chiave privata',
    ruleId: 'SEC008',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g,
    // Solo se segue davvero il corpo della chiave: un'intestazione da sola (es. in un template) non basta.
    classify: (_value, ctx) => (PEM_BODY.test(ctx.rest) || PEM_BODY.test(ctx.nextLine) ? 'SEC008' : null),
    mask: () => '-----BEGIN … PRIVATE KEY-----',
    describe: (_value, ctx) =>
      /"private_key"\s{0,5}:/.test(ctx.before)
        ? tr('Private key of a Google/Firebase service account', 'Chiave privata di un service account Google/Firebase')
        : tr('Private key', 'Chiave privata'),
    fingerprintSource: (value, ctx) => `${value}${ctx.rest}${ctx.nextLine}`.slice(0, 200),
    skipPlaceholderCheck: true,
  },
  ...SERVICE_PATTERNS,
  {
    type: 'Database password',
    ruleId: 'SEC011',
    describe: () => tr('Password in the database connection string', 'Password nell\'indirizzo del database'),
    regex: DB_URL,
    classify: (value) => (dbUrlHasRealPassword(value) ? 'SEC011' : null),
    mask: maskDbUrl,
    // L'indirizzo intero ha molta entropia anche con una password banale: il controllo lo fa classify.
    skipPlaceholderCheck: true,
  },
];

const PLACEHOLDER =
  /x{5,}|example|your[_-]|placeholder|dummy|redacted|replace|changeme|insert|\.{3}|[<>]|\*{3}|0{8,}|1234567890|abcdef/i;

/** Valori come "sk_live_xxxxxxxx", "your-key-here" o "AKIAIOSFODNN7EXAMPLE" non sono segreti reali. */
export function looksLikePlaceholder(value: string): boolean {
  if (PLACEHOLDER.test(value)) return true;
  const body = stripKnownPrefix(value);
  // Sui corpi corti (le access key AWS ne hanno 16) una chiave casuale vera scende sotto 3 circa una volta su 280:
  // lì la soglia è 2,5, che scarta comunque "AAAA…", "ABAB…" e "1111222233334444".
  return body.length >= 16 && entropy(body) < (body.length < 24 ? 2.5 : 3);
}
