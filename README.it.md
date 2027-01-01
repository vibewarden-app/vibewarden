# VibeWarden

*Read in English: [README.md](README.md)*

**Trova i problemi di sicurezza nelle app create con l'AI, te li spiega in parole semplici e ti dà il prompt per correggerli.**

Claude Code, Cursor, Lovable e Bolt ti fanno costruire un'app in un pomeriggio. Ogni tanto però lasciano una chiave API nel codice, una tabella Supabase aperta a tutti o un file `.env` nel repository. VibeWarden li trova in pochi secondi e, per ogni problema, scrive il prompt da incollare nel tuo assistente AI per sistemarlo.

```bash
npx github:vibewarden-app/vibewarden scan --lang it
```

Oppure provalo **nel browser**, senza installare niente: [vibewarden.app/it/controlla](https://vibewarden.app/it/controlla). Trascina la cartella, uno ZIP o incolla un link GitHub pubblico: il codice resta nel browser.

> **Il tuo codice non lascia mai il tuo computer.** Niente server, niente account, niente telemetria. L'unica chiamata di rete va a [OSV.dev](https://osv.dev), con solo nomi e versioni dei pacchetti, e si spegne con `--offline`.

**Ogni funzione è gratuita per uso personale e non commerciale**: i 55 controlli, i report HTML e SARIF, i commenti sulle pull request, il controllo del sito pubblicato. Per usarlo al lavoro, in un'azienda o per dei clienti serve [Pro](#free-e-pro).

I messaggi seguono la lingua del computer: se è in italiano VibeWarden parla italiano da solo, altrimenti usa `--lang it`.

**Prima volta?** Leggi la [guida completa (PDF)](https://vibewarden.app/it/guida-vibewarden.pdf): prima scansione, correzione con l'AI, hook pre-commit, GitHub Action, controllo del sito e Pro.

## Cosa controlla

| Area | Esempi | Regole |
|---|---|---|
| **Segreti** | Chiavi Anthropic, OpenAI, Stripe, Supabase `service_role`, AWS, GitHub, chiavi private. Anche nella **cronologia git** e nelle variabili `NEXT_PUBLIC_` / `VITE_` / `EXPO_PUBLIC_` | SEC001-SEC020 |
| **Servizi esterni** | Gemini (chiavi vecchie e nuove), Google OAuth, DeepSeek, Perplexity, ElevenLabs, Tavily, Firecrawl, GitLab, PostHog, Airtable, Databricks, Sentry, Groq, OpenRouter, xAI, Hugging Face, Replicate, Slack, Discord, Telegram, SendGrid, Resend, Mailgun, Twilio, Clerk, Stripe webhook, npm, Shopify, Mapbox, DigitalOcean, Linear, Notion | SEC009 |
| **Database** | Password scritta nell'indirizzo di connessione (Postgres, Supabase, MongoDB, MySQL, Redis) | SEC011 |
| **Segreti senza formato noto** | Valori casuali assegnati a `JWT_SECRET`, `apiKey`, `password`… *(da verificare)* | SEC015 |
| **File `.env`** | `.env` salvato nel repository o non escluso da `.gitignore` | ENV001-002 |
| **Supabase** | Tabelle senza RLS, policy `using (true)`, `service_role` nel browser, policy che non controllano il proprietario, bucket pubblici, funzioni `security definer` insicure, viste che aggirano la RLS | SUP001-003, SUP101-104 |
| **Firebase** | Regole aperte a tutti, "modalità test", scrittura ovunque, regole che si fidano di qualsiasi utente loggato | FIR001, FIR101-103 |
| **Dipendenze** | Pacchetti con vulnerabilità note (npm, pnpm, yarn, bun, pip) tramite OSV.dev | DEP001-003 |
| **API** | Route Next.js ed Express senza controllo di login visibile *(da verificare)* | API001-002 |
| **CORS** | Qualsiasi origine accettata insieme ai cookie | COR001-003 |
| **File di debug** | Dump del database, log, source map pubbliche | DBG001-003 |
| **Sito pubblicato** | `.env` o `.git` scaricabili, segreti nel JavaScript, intestazioni di sicurezza, cookie di sessione, certificato HTTPS | WEB001-031 |

L'elenco completo delle 55 regole è in **[docs/rules.it.md](docs/rules.it.md)**; il punteggio da 0 a 100 è spiegato in **[docs/scoring.it.md](docs/scoring.it.md)**.

VibeWarden è pensato per dare **pochi falsi allarmi**: la anon key di Supabase, la `apiKey` di Firebase e le chiavi pubblicabili non vengono segnalate, e nemmeno i database locali, gli indirizzi con variabili, i segnaposto e le chiavi nel tuo `.env.local` ignorato da git.

### Quanto è accurato

Il banco di prova incluso nel repository (`npm run bench`) contiene 81 casi tra segreti veri di 37 servizi e trappole tipiche.

| Versione | Segreti trovati (richiamo) | Segnalazioni corrette (precisione) |
|---|---|---|
| 0.1.1 | 22,7% | 90,9% |
| 0.2.0 | 100% | 100% |

Il banco è scritto insieme al motore, quindi la 0.2.0 è stata provata anche su 26.693 file reali di 30 librerie molto usate: i nuovi controlli non hanno aggiunto nessun falso allarme. Su un progetto reale qualche falso allarme è sempre possibile, e lo puoi zittire con `vibewarden-ignore`.

## Correggere con l'AI

Apri `fix-prompts.md`, copia il prompt del problema e incollalo in Claude Code o Cursor. Ogni prompt spiega il problema con l'estratto già mascherato, elenca i passi per correggerlo, ti dice cosa fare a mano (per esempio rigenerare una chiave) e vieta all'AI di stampare segreti. I prompt sono modelli scritti a mano, **senza nessuna AI dal nostro lato**.

## VS Code e Cursor

L'estensione controlla il progetto mentre lo costruisci. Senza terminale e senza Node.js: lo scanner è incluso.

1. **VS Code:** installala dal [Marketplace di VS Code](https://marketplace.visualstudio.com/items?itemName=vibewarden.vibewarden).
2. **Cursor (ora Grok Build):** apri l'editor di codice con il pulsante **IDE**, scarica [vibewarden.vsix](https://vibewarden.app/vibewarden.vsix), premi `Ctrl+Shift+P` (`Cmd+Shift+P` su Mac), scrivi **VSIX**, scegli il comando per installare da file e seleziona il file.
3. Apri il tuo progetto: lo scudo di lato mostra il punteggio e i problemi.

Ricontrolla a ogni salvataggio, sottolinea il problema nel codice e ti avvisa se hai appena aggiunto una chiave. Per ogni problema mandi il prompt di correzione alla chat AI con un clic. L'estensione segue la lingua dell'editor, italiano compreso.

## Plugin per Claude Code

```text
/plugin marketplace add vibewarden-app/vibewarden
/plugin install vibewarden@vibewarden
```

`/vibewarden:scan` riassume i problemi in parole semplici; `/vibewarden:fix [numero]` li corregge uno alla volta, chiedendo conferma. Claude risponde nella lingua in cui scrivi.

## Blocca i segreti prima del commit

```bash
npx github:vibewarden-app/vibewarden install-hook
```

Ogni `git commit` che contiene un segreto o un file `.env` viene fermato. Il controllo guarda solo i file in stage, non usa la rete ed è istantaneo. Un hook già esistente resta com'è; con husky ti viene mostrata la riga da aggiungere.

## GitHub Action

```yaml
# .github/workflows/vibewarden.yml
name: Sicurezza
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
        with:
          lang: it
```

Gratis anche il caricamento in **GitHub Code Scanning** e il **commento sulla pull request**: tutti i dettagli in [docs/github-action.it.md](docs/github-action.it.md).

## Controllo del tuo sito pubblicato

```bash
npx github:vibewarden-app/vibewarden init          # nella cartella del progetto
# pubblica il sito con il file public/.well-known/vibewarden.txt appena creato
npx github:vibewarden-app/vibewarden scan-url https://ilmiosito.it
```

Solo siti tuoi (verificati con un file che solo il tuo computer può generare), solo richieste GET, al massimo 50 e una al secondo, un solo dominio, nessun indirizzo di rete privato.

## Free e Pro

Tutti i 55 controlli e tutti i report sono gratuiti per uso personale e non commerciale, senza limiti. Pro è la licenza per l'**uso commerciale** (al lavoro, in azienda, per i clienti) e aggiunge gli strumenti che fanno risparmiare tempo: la prova che i dati sono davvero esposti, la sorveglianza settimanale, le correzioni automatiche, lo storico e il report per i clienti.

| | Free | Pro | Agency |
|---|:---:|:---:|:---:|
| Tutti i 55 controlli (codice, Supabase, Firebase, dipendenze, sito pubblicato) | ✅ | ✅ | ✅ |
| Report nel terminale, JSON, HTML e SARIF, `fix-prompts.md`, badge del punteggio | ✅ | ✅ | ✅ |
| Plugin per Claude Code, hook pre-commit, GitHub Action, commenti sulle PR | ✅ | ✅ | ✅ |
| Progetti personali, studio, hobby, associazioni no profit, scuole | ✅ | ✅ | ✅ |
| **Uso commerciale**: al lavoro, in azienda, per clienti paganti | | ✅ | ✅ |
| **Verifica attiva** (`scan-url --active`): dimostra quali tabelle Supabase e raccolte Firebase chiunque può leggere | | ✅ | ✅ |
| **Sorveglianza settimanale** (`monitor-setup`): una issue su GitHub, una notifica quando compare un problema nuovo | | ✅ | ✅ |
| **Correzione automatica** (`fix`): `.env` fuori da git, `.gitignore`, segreti in variabili d'ambiente, migrazione RLS | | ✅ | ✅ |
| **Storico** (`history`) e i problemi **aggiunti da ogni pull request** nel commento della PR | | ✅ | ✅ |
| Report per i clienti con **il tuo marchio**, **il nome del cliente** e la mappa **OWASP Top 10**, pronto da stampare in PDF | | ✅ | ✅ |
| Fino a 5 persone | | | ✅ |
| Supporto prioritario via email | | ✅ | ✅ |
| Prezzo | 0 € | 14,99 €/mese o 149 €/anno | 39,99 €/mese o 399 €/anno |

Pro e Agency arrivano all'inizio del 2027: [lascia la tua email](https://vibewarden.app/it/#prezzi) per essere avvisato una volta sola quando escono.

### Le funzioni Pro

```bash
# Verifica attiva: legge solo con la chiave pubblica del sito, non scrive mai, non mostra mai i valori
npx github:vibewarden-app/vibewarden scan-url https://miosito.it --active --lang it
#   CRITICA ACT001 Tabella Supabase leggibile da chiunque (verificato)
#   1.240 righe leggibili senza login · colonne: id, email, name, phone

# Correzioni sicure, ognuna mostrata prima e applicata dopo la tua conferma (--dry-run per elencarle soltanto)
npx github:vibewarden-app/vibewarden fix --lang it

# Sorveglianza settimanale: scrive .github/workflows/vibewarden-weekly.yml
npx github:vibewarden-app/vibewarden monitor-setup --lang it

# Cosa è cambiato tra una scansione e l'altra
npx github:vibewarden-app/vibewarden history --lang it

# Report per i clienti con il tuo marchio e la mappa OWASP Top 10
npx github:vibewarden-app/vibewarden scan --html --brand "Studio Rossi" --brand-logo logo.png --client "Pizzeria Mario" --lang it
```

Il codice è pubblico ma non open source: vedi [Licenza](#licenza). Pro si attiva con una chiave di licenza (`vibewarden activate <chiave>`) e poi funziona **offline per 30 giorni**; in GitHub Actions la chiave va in un secret chiamato `VIBEWARDEN_LICENSE`.

## Riferimento dei comandi

Con npx anteponi `npx github:vibewarden-app/vibewarden` al posto di `vibewarden`, oppure installalo una volta con `npm install -g github:vibewarden-app/vibewarden`. L'elenco completo delle opzioni è in `vibewarden help --lang it`.

**Codici di uscita:** `0` ok, `1` problemi sopra la soglia di `--fail-on`, `2` errore, `3` commit da bloccare (solo con `--staged`).

Requisiti: **Node.js 22** o successivo e **git**. Funziona su Windows, macOS e Linux.

## Privacy e rete

Le uniche chiamate di rete: api.osv.dev (nomi e versioni dei pacchetti, si spegne con `--offline`), il servizio delle licenze (solo con Pro), le API di GitHub (solo con `--pr-comment` o `--issue` in GitHub Actions), il tuo sito verificato (solo con `scan-url`) e, con `--active`, il progetto Supabase o Firebase che il tuo sito usa, con la sua chiave pubblica e in sola lettura. Nessuna telemetria, nessun server di VibeWarden.

## Domande frequenti

**È un falso allarme, come lo zittisco?** Aggiungi un commento `vibewarden-ignore` sulla riga o su una riga di solo commento appena sopra; con `vibewarden-ignore SEC001` escludi una sola regola.

**Ho tolto la chiave dal codice: sono a posto?** No: una chiave finita in un commit o in una build pubblicata va **rigenerata** dal pannello del servizio.

**Sostituisce un penetration test?** No. Trova gli errori più comuni delle app fatte in fretta: un punteggio alto è un buon segno, non una certificazione.

## Licenza

VibeWarden è source-available con licenza [PolyForm Noncommercial 1.0.0](LICENSE): gratuito per uso personale e non commerciale, mentre l'uso commerciale richiede una licenza Pro. [LICENSING.it.md](LICENSING.it.md) la spiega in parole semplici. Le versioni fino alla 0.3.0 sono uscite con licenza MIT e restano MIT.
