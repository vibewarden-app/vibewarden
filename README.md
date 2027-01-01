# VibeWarden

*Leggi in italiano: [README.it.md](README.it.md)*

**Finds the security problems in apps built with AI, explains them in plain words and gives you the prompt to fix them.**

Claude Code, Cursor, Lovable and Bolt let you build an app in an afternoon. Now and then they also leave an API key in the code, a Supabase table open to everyone or a `.env` file in the repository. VibeWarden finds them in seconds and, for each problem, writes the prompt to paste into your AI assistant to fix it.

```bash
npx github:vibewarden-app/vibewarden scan
```

Or try it **in the browser**, with nothing to install: [vibewarden.app/scan](https://vibewarden.app/scan). Drop the folder, a ZIP or a public GitHub link: the code stays in your browser. The page remembers your apps and how their score changes, only on your device, and you can install it as an app on your computer or phone.

> **Your code never leaves your computer.** No servers, no account, no telemetry. The only network call goes to [OSV.dev](https://osv.dev), with just package names and versions, and `--offline` turns it off.

**Every feature is free for personal and non-commercial use**: all 55 checks, HTML and SARIF reports, pull request comments, the check of your published site. Using it at work, in a company or for clients needs [Pro](#free-and-pro).

---

## Contents

- [What you see](#what-you-see)
- [What it checks](#what-it-checks)
- [Fixing with AI](#fixing-with-ai)
- [VS Code and Cursor](#vs-code-and-cursor)
- [Claude Code plugin](#claude-code-plugin)
- [Block secrets before the commit](#block-secrets-before-the-commit)
- [GitHub Action](#github-action)
- [Checking your published site](#checking-your-published-site)
- [Free and Pro](#free-and-pro)
- [Command reference](#command-reference)
- [Privacy and network](#privacy-and-network)
- [FAQ](#faq)
- [Limits](#limits)
- [Development](#development)

---

## What you see

```text
VibeWarden 0.4.0 · project "bookit" · 32 files scanned in 0.5 s

Score: 11/100 ██░░░░░░░░░░░░░░░░░░ at risk

 CRITICAL  SEC010 Secret in a variable visible to the browser
   .env.local:2
   Secret: sk-proj-…XaoF (OpenAI API key)
   > NEXT_PUBLIC_OPENAI_API_KEY=sk-proj-…XaoF
   Variables starting with NEXT_PUBLIC_, VITE_, EXPO_PUBLIC_ and similar are copied into the code
   sent to the browser. Anyone who opens your site can read them in a few clicks and use the
   secret in your name.

 CRITICAL  SUP001 Supabase table without Row Level Security
   supabase/migrations/20240101000000_init.sql:5
   > create table public.bookings (id uuid primary key, user_id uuid, day date);
   Without RLS anyone with the public key, which is in your site's code, can read and change the
   whole table straight from the browser. The developer tools are all it takes.

Summary: 3 critical · 2 high · 1 medium · 2 low
Fix prompts ready to paste into Claude Code or Cursor: fix-prompts.md
```

Messages follow your computer's language (English or Italian); `--lang en` or `--lang it` forces one.

Secrets are **always masked** (`sk-proj-…XaoF`): the full value is never printed, saved or sent anywhere.

Every scan also produces:

| File | What it is for |
|---|---|
| `vibewarden-report.json` | All the results, for scripts and tools |
| `fix-prompts.md` | One fix prompt for each problem |

Add them to your `.gitignore`.

**New to VibeWarden?** Read the [complete guide (PDF)](https://vibewarden.app/vibewarden-guide.pdf): first scan, fixing with AI, pre-commit hook, GitHub Action, site check and Pro.

## What it checks

| Area | Examples | Rules |
|---|---|---|
| **Secrets** | Anthropic, OpenAI, Stripe, Supabase `service_role`, AWS, GitHub keys, private keys. Also in the **git history** and in `NEXT_PUBLIC_` / `VITE_` / `EXPO_PUBLIC_` variables | SEC001-SEC020 |
| **External services** | Gemini (old and new keys), Google OAuth, DeepSeek, Perplexity, ElevenLabs, Tavily, Firecrawl, GitLab, PostHog, Airtable, Databricks, Sentry, Groq, OpenRouter, xAI, Hugging Face, Replicate, Slack, Discord, Telegram, SendGrid, Resend, Mailgun, Twilio, Clerk, Stripe webhooks, npm, Shopify, Mapbox, DigitalOcean, Linear, Notion | SEC009 |
| **Databases** | Password written in the connection string (Postgres, Supabase, MongoDB, MySQL, Redis) | SEC011 |
| **Secrets with no known format** | Random values assigned to `JWT_SECRET`, `apiKey`, `password`… *(to verify)* | SEC015 |
| **`.env` files** | `.env` committed to the repository or not excluded by `.gitignore` | ENV001-002 |
| **Supabase** | Tables without RLS, `using (true)` policies, `service_role` in browser code, policies that do not check the owner, public buckets, unsafe `security definer` functions, views that bypass RLS | SUP001-003, SUP101-104 |
| **Firebase** | Firestore/Storage/Realtime DB rules open to everyone, "test mode", writes allowed everywhere, rules that trust any logged-in user | FIR001, FIR101-103 |
| **Dependencies** | Packages with known vulnerabilities (npm, pnpm, yarn, bun, pip) via OSV.dev | DEP001-003 |
| **APIs** | Next.js and Express routes without a visible login check *(to verify)* | API001-002 |
| **CORS** | Any origin accepted together with cookies | COR001-003 |
| **Debug files** | Database dumps, logs, public source maps | DBG001-003 |
| **Published site** | Downloadable `.env` or `.git`, secrets in the JavaScript, security headers, session cookies, HTTPS certificate | WEB001-031 |

The full list of the 55 rules, with severity and explanation, is in **[docs/rules.md](docs/rules.md)**. The 0-100 score is explained in **[docs/scoring.md](docs/scoring.md)**.

VibeWarden is designed to raise **few false alarms**:
- the Supabase anon key, the Firebase `apiKey` and publishable keys (Stripe `pk_`, PostHog `phc_`, Mapbox `pk.`) are public by design and are not flagged;
- local or containerised database addresses (`localhost`, `db`) and addresses built from variables (`${DB_PASS}`) are not flagged;
- placeholders like `your-key-here` or `sk_live_xxxx` are not flagged;
- a key in your `.env.local` ignored by git is in the right place and is not flagged.

### How accurate it is

Accuracy on secrets is measured with a test bench included in the repository (`npm run bench`). It holds 81 cases: real secrets of 37 services and typical traps such as Firebase's public config, `.env.example` placeholders, local databases, bcrypt hashes and interface labels. The secrets are generated on every run.

| Version | Secrets found (recall) | Correct alerts (precision) |
|---|---|---|
| 0.1.1 | 22.7% | 90.9% |
| 0.2.0 | 100% | 100% |

The bench is written together with the engine, so it mostly proves that the expected cases work. That is why 0.2.0 was also run on 26,693 real files from 30 widely used libraries (Next.js, Supabase, Firebase, Stripe, OpenAI, Discord, Telegram and others), where real secrets are practically absent: the new checks added no false alarms. These are lab numbers: on a real project some false alarm is always possible, and you can silence it with `vibewarden-ignore`.

## Fixing with AI

Open `fix-prompts.md`, copy the prompt of the problem you want to solve and paste it into Claude Code or Cursor. Each prompt:

- explains the problem and where it is to the AI, with the excerpt already masked;
- lists the concrete steps to fix it the right way for that case;
- tells you what you must do by hand, for example rotate a key from the service's dashboard;
- forbids the AI from printing secrets and makes it ask before deleting files, installing packages or rewriting the git history.

The prompts are built from templates written by hand for each rule, **with no AI on our side**: you use your own assistant and your own tokens.

## VS Code and Cursor

The extension checks the project while you build it. No terminal and no Node.js: the scanner is inside.

1. **VS Code:** install it from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=vibewarden.vibewarden).
2. **Cursor (now Grok Build):** open the code editor with the **IDE** button, download [vibewarden.vsix](https://vibewarden.app/vibewarden.vsix), press `Ctrl+Shift+P` (`Cmd+Shift+P` on Mac), choose **Extensions: Install from VSIX…** and pick the file.
3. Open your project: the shield on the side shows the score and the problems.

It scans again every time you save, underlines the problem in the code, and warns you when you have just added a key. For each problem you can send the fix prompt to the AI chat with one click. More in [vscode/README.md](vscode/README.md).

## Claude Code plugin

```text
/plugin marketplace add vibewarden-app/vibewarden
/plugin install vibewarden@vibewarden
```

| Command | What it does |
|---|---|
| `/vibewarden:scan` | Runs the scan and sums up the problems in plain words. It changes nothing. |
| `/vibewarden:fix [number]` | Fixes **one** problem at a time: explains what will change, waits for your "yes", then scans again to check. |

## Block secrets before the commit

```bash
npx github:vibewarden-app/vibewarden install-hook
```

From then on every `git commit` that contains a secret or a `.env` file is stopped. The check looks **only at staged files**, uses no network and is instant.

- If you already have a pre-commit hook, yours stays as it is: the check is added at the top and `uninstall-hook` restores it exactly.
- With husky VibeWarden changes nothing and shows you the line to add.
- If VibeWarden cannot be reached (for example offline), the commit **goes through** with a warning: better a skipped check than a commit that cannot be made.

## GitHub Action

```yaml
# .github/workflows/vibewarden.yml
name: Security
on: [push, pull_request]
permissions:
  contents: read
jobs:
  vibewarden:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 21
      - uses: vibewarden-app/vibewarden@v0.7.0
```

The job fails if it finds serious problems. It can also upload the results to **GitHub Code Scanning** and post a **summary comment on the pull request**, for free. The comment holds only titles and locations, never excerpts or secret previews. All the details are in [docs/github-action.md](docs/github-action.md).

## Checking your published site

Besides the code, VibeWarden can check the site **already online**: downloadable `.env` or `.git` files, secrets in the JavaScript, source maps, security headers, session cookies, HTTPS certificate.

```bash
npx github:vibewarden-app/vibewarden init          # in the project folder
# publish the site with the public/.well-known/vibewarden.txt file just created
npx github:vibewarden-app/vibewarden scan-url https://mysite.com
```

The rules, written in the code and impossible to switch off:

- **Only your own sites.** The scan starts only if the site exposes the verification file created by `init` on **your** computer. The site only holds a hash: whoever reads it cannot use it to scan you.
- **Only passive checks.** Only normal GET requests, no attack or login attempts, at most 50 requests and one per second, with a User-Agent pointing to a page that explains who we are.
- **One domain only.** No requests to CDNs or third-party sites, no redirects followed to other domains, no private network addresses (SSRF protection, DNS rebinding included).

## Free and Pro

All 55 checks and every report are free for personal and non-commercial use, with no limits. Pro is the licence for **commercial use** (at work, in a company, for clients) and adds the tools that save time: proof that data is really exposed, weekly monitoring, automatic fixes, history and a client report.

| | Free | Pro | Agency |
|---|:---:|:---:|:---:|
| All 55 checks (code, Supabase, Firebase, dependencies, published site) | ✅ | ✅ | ✅ |
| Terminal, JSON, HTML and SARIF reports, `fix-prompts.md`, score badge | ✅ | ✅ | ✅ |
| Claude Code plugin, pre-commit hook, GitHub Action, PR comments | ✅ | ✅ | ✅ |
| Personal projects, study, hobby, non-profits, schools | ✅ | ✅ | ✅ |
| **Commercial use**: at work, in a company, for paying clients | | ✅ | ✅ |
| **Active check** (`scan-url --active`): proves which Supabase tables and Firebase collections anyone can read | | ✅ | ✅ |
| **Weekly monitoring** (`monitor-setup`): one GitHub issue, a notification when a new problem appears | | ✅ | ✅ |
| **Automatic fixes** (`fix`): `.env` out of git, `.gitignore`, secrets moved to environment variables, RLS migration | | ✅ | ✅ |
| **History** (`history`) and the problems **added by each pull request** in the PR comment | | ✅ | ✅ |
| Client report with **your brand**, **your client's name** and the **OWASP Top 10** map, ready to print as PDF | | ✅ | ✅ |
| Up to 5 people | | | ✅ |
| Priority email support | | ✅ | ✅ |
| Price | €0 | €14.99/month or €149/year | €39.99/month or €399/year |

Pro and Agency are coming in early 2027: [leave your email](https://vibewarden.app/#pricing) to be told once when they are out.

### Pro features

```bash
# Active check: reads with the site's public key only, never writes, never shows the values
npx github:vibewarden-app/vibewarden scan-url https://mysite.com --active
#   CRITICAL ACT001 Supabase table readable by anyone (verified)
#   1,240 rows readable without login · columns: id, email, name, phone

# Safe fixes, each one shown first and applied after you confirm (--dry-run to only list them)
npx github:vibewarden-app/vibewarden fix

# Weekly monitoring: writes .github/workflows/vibewarden-weekly.yml
npx github:vibewarden-app/vibewarden monitor-setup

# What changed between scans
npx github:vibewarden-app/vibewarden history

# Client report with your brand and the OWASP Top 10 map
npx github:vibewarden-app/vibewarden scan --html --brand "Rossi Studio" --brand-logo logo.png --client "Pizzeria Mario"
```

The code is public but not open source: see [Licence](#licence). Pro is activated with a licence key (`vibewarden activate <key>`) and then works **offline for 30 days**; in GitHub Actions the key goes in a secret named `VIBEWARDEN_LICENSE`.

## Command reference

With npx, put `npx github:vibewarden-app/vibewarden` in place of `vibewarden`, or install it once with `npm install -g github:vibewarden-app/vibewarden`.

```text
vibewarden scan [folder]            Scans a project (default: the current folder)
  --fail-on <severity>               critical | high | medium | low | none (default: high)
  --offline                          No network calls
  --no-history                       Do not scan the git history (last 1,000 commits)
  --json                             Print the JSON report
  --report <file> / --no-report      Path of the JSON report, or no report
  --prompts <file> / --no-prompts    Path of fix-prompts.md, or no prompts
  --html, --sarif, --pr-comment      HTML report, SARIF file, PR comment
  --badge                            vibewarden-badge.svg with today's score
  --staged                           Staged files only (used by the hook)
  --brand, --brand-logo, --client    Your brand in the HTML report (Pro)
  --issue                            Keep a GitHub issue up to date, in Actions (Pro)

vibewarden install-hook | uninstall-hook
vibewarden init | scan-url <url> [--active]   --active: active check (Pro)
vibewarden fix [folder] [--yes] [--dry-run]   Safe automatic fixes (Pro)
vibewarden history [folder]                   Scan history (Pro)
vibewarden monitor-setup [folder]             Weekly monitoring workflow (Pro)
vibewarden activate <key> | license | deactivate

Every command: --lang en | it
```

**Exit codes:** `0` ok, `1` problems above the `--fail-on` threshold, `2` error, `3` commit to block (only with `--staged`).

Requirements: **Node.js 22** or later and **git** (VibeWarden is downloaded from GitHub: the first run takes about a minute, then it stays cached). Works on Windows, macOS and Linux.

## Privacy and network

| When | To | What is sent |
|---|---|---|
| `scan` (turn it off with `--offline`) | api.osv.dev | Package names and versions. Never code. |
| `activate`, and once every 30 days with Pro | api.polar.sh | The licence key and a random instance name |
| `--pr-comment` (only in GitHub Actions) | GitHub API | The summary, with your repository's token |
| `scan-url` | Only your verified site | GET requests, like a normal browser |
| `scan-url --active` (Pro) | The Supabase or Firebase project your site uses | Read-only GET requests with the site's public key, at most 25 |
| `--issue` (Pro, only in GitHub Actions) | GitHub API | The issue with the problems found, with your repository's token |

Nothing else. No telemetry, no VibeWarden servers. The scan history (`history`) stays in VibeWarden's settings folder on your computer.

## FAQ

**It is a false alarm, how do I silence it?**
Add a `vibewarden-ignore` comment on the line, or on a comment-only line right above it. `vibewarden-ignore SEC001` excludes a single rule. The number of excluded problems is always shown in the summary, so nobody hides them without it being visible.

**I removed the key from the code: am I safe?**
No. A key that ended up in a commit, a published build or a public repository must be considered compromised: **rotate it** from the service's dashboard. VibeWarden reminds you in every prompt.

**Why are some APIs "to verify"?**
Without running the code you cannot know for sure whether a route is protected, for example by a middleware in another file. Those problems weigh half in the score and the prompt asks the AI to verify before changing anything.

**Does it replace a penetration test?**
No. VibeWarden finds the most common mistakes of apps built in a hurry. A high score is a good sign, not a certification.

## Limits

- The analysis is static and pattern-based: it sees what is written in the files, not what happens when the app runs.
- The git history scanned is the last 1,000 commits of the current branch.
- Files over 1 MB and minified lines over 5,000 characters are skipped (lockfiles are read up to 50 MB).
- `bun.lock` is not supported yet. Vulnerabilities that only have a CVSS v4 score get "medium" severity.

## Development

```bash
npm install
npm test            # 237 tests, no network needed
npm run bench       # test bench: precision and recall on secrets
npm run build
npm run demo        # creates demo/vulnerable-app, a deliberately vulnerable app
node dist/cli.js scan demo/vulnerable-app
npm run docs:rules  # regenerates docs/rules.md and docs/rules.it.md from the catalog
```

The tests contain no real secret, not even one in a recognisable format: the fake secrets are composed at runtime. The same goes for the [demo](demo/README.md).

## Licence

VibeWarden is source-available under the [PolyForm Noncommercial 1.0.0](LICENSE) licence: free for personal and non-commercial use, while commercial use needs a Pro licence. [LICENSING.md](LICENSING.md) explains it in plain words. Versions up to 0.3.0 were released under MIT and stay MIT.
