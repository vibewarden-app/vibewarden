# Guida alla pubblicazione

Questa guida porta VibeWarden da `C:\dev\vibewarden` a un prodotto pubblicato: pacchetto su npm, repository e Action su GitHub, sito su Cloudflare Pages, licenze Pro su Polar. Tutti i comandi sono per **PowerShell**.

**Costi ricorrenti: zero.** npm, GitHub (repository pubblico), Cloudflare Pages (sottodominio `pages.dev`) e Polar non hanno canoni. Polar trattiene una commissione solo sulle vendite.

> **Aggiornamento 16/12/2026: distribuzione da GitHub.** L'account npm che ha pubblicato la 0.1.0 non è accessibile, quindi dalla 0.1.1 VibeWarden si installa direttamente da GitHub: `npx github:vibewarden-app/vibewarden scan` (o `#vX.Y.Z` per una versione precisa). Per pubblicare una versione basta il tag `vX.Y.Z` sul repository: lo script `prepare` compila il pacchetto sul computer di chi lo installa. Il workflow `publish.yml` verso npm fallirà finché non si configura un account npm: è normale. Le sezioni 4 e 7 restano valide se un giorno torni su npm.

---

## 0. Prima di iniziare

Ti servono quattro account gratuiti: **GitHub**, **npm**, **Cloudflare**, **Polar**. Attiva l'autenticazione a due fattori su tutti, e su npm e GitHub è obbligatoria per pubblicare.

Da sapere prima di vendere:

- **Età.** Per ricevere i pagamenti con Polar il titolare deve essere **maggiorenne**. Se hai meno di 18 anni il negozio va intestato a un genitore o tutore.
- **Tasse.** Polar fa da rivenditore (*merchant of record*): incassa e versa l'IVA al posto tuo nei vari paesi. Quello che ricevi è comunque un tuo reddito da dichiarare. Chiedi a un commercialista come inquadrarlo (per esempio come prestazione occasionale) prima delle prime vendite.
- **Licenza.** Dalla 0.4.0 il codice è sotto PolyForm Noncommercial 1.0.0 (file `LICENSE`, spiegata in `LICENSING.it.md`): gratis per uso personale e non commerciale, mentre l'uso commerciale richiede Pro. Le versioni fino alla 0.3.0 restano MIT. Quando apri il negozio su Polar, nella descrizione del prodotto scrivi che Pro include la licenza per uso commerciale.

## 1. Controlla che tutto funzioni

```powershell
cd C:\dev\vibewarden
npm ci
npm run typecheck
npm test
npm run build
npm run demo
node dist/cli.js scan demo/vulnerable-app
```

## 2. Inserisci i tuoi dati

```powershell
npm run configure -- --github-user <tuo-utente-github> --owner-name "<Nome Cognome>" --contact-email <tua-email>
```

Mette il tuo nome utente GitHub al posto del segnaposto in README, guide, plugin e sito, e compila titolare e contatto nell'informativa privacy. Puoi rieseguirlo quando vuoi. Gli ID di Polar li aggiungi al passo 5.

In qualsiasi momento `npm run check:release` ti dice cosa manca. Anche `npm publish` lo esegue e **si rifiuta di pubblicare** se ci sono segnaposto o versioni non allineate.

## 3. GitHub: repository, Action e plugin

1. Su github.com crea un repository **pubblico** chiamato `vibewarden`, senza README (c'è già).
2. Collega e invia il codice:

   ```powershell
   git remote add origin https://github.com/<tuo-utente-github>/vibewarden.git
   git push -u origin main
   ```

3. Crea il tag di versione: serve per `uses: <utente>/vibewarden@v0.7.0` nella GitHub Action.

   ```powershell
   git tag v0.1.0
   git push origin v0.1.0
   ```

4. Nel repository, **Settings → Code security**: attiva *Secret scanning*, *Push protection* e *Private vulnerability reporting* (gratis sui repository pubblici).
5. La CI (`.github/workflows/ci.yml`) parte da sola a ogni push: controlla in **Actions** che sia verde.
6. Facoltativo: **Releases → Draft a new release** sul tag `v0.1.0` e spunta *Publish this Action to the GitHub Marketplace*.

Il **plugin per Claude Code** è già pubblicato: chi vuole usarlo esegue `/plugin marketplace add <tuo-utente>/vibewarden`. Puoi verificarlo con:

```powershell
claude plugin validate C:\dev\vibewarden
claude plugin validate C:\dev\vibewarden\plugin
```

## 4. npm: il pacchetto

1. Accedi (si apre il browser):

   ```powershell
   npm login
   ```

2. Guarda **esattamente** cosa verrebbe pubblicato: devono esserci solo `dist/`, `templates/`, `LICENSE`, `README.md` e `package.json`, e niente test, demo o sito.

   ```powershell
   npm publish --dry-run
   ```

3. Pubblica (ti chiederà il codice a due fattori):

   ```powershell
   npm publish
   ```

4. Verifica da un'altra cartella: `npx github:vibewarden-app/vibewarden#v0.7.0 --version`.

Il nome `vibewarden` era libero al 27/11/2026. Se npm lo rifiuta perché nel frattempo è stato preso, scegli un altro nome e cambialo in `package.json`, nel README e nelle skill del plugin.

## 5. Polar: le licenze Pro

**Costi.** Nessun canone. Polar trattiene il 5% + 0,50 $ per vendita, più l'1,5% sulle carte emesse fuori dagli Stati Uniti (verificato il 24/12/2026 su [polar.sh/docs/merchant-of-record/fees](https://polar.sh/docs/merchant-of-record/fees)). La parte fissa pesa molto sul mensile da 14,99 €: per questo il sito mette in evidenza l'annuale. Se rimborsi un acquisto, le commissioni non tornano indietro; una contestazione costa 15 $.

1. Crea l'account su [polar.sh](https://polar.sh) e l'organizzazione **VibeWarden**. Copia l'**Organization ID** da *Settings → General*. In *Settings → Payments* imposta subito la valuta predefinita su **EUR** e *Default tax behavior* su **Inclusive**: così il cliente paga esattamente il prezzo scritto sul sito.
2. **Benefits → New benefit → License Keys**, uno per piano. Prefisso `VIBEWARDEN` per tutti e *Enable user to deactivate instances* attivo, così i clienti possono liberare un computer da soli.

   | Benefit | Limite attivazioni | Scadenza |
   |---|---|---|
   | VibeWarden Pro | 3 | nessuna (segue l'abbonamento) |
   | VibeWarden Agency | 10 | nessuna (segue l'abbonamento) |
   | VibeWarden Client Report | 1 | 30 giorni |

   Il limite va **sempre** impostato: senza limite Polar rifiuta l'attivazione.
3. **Products**: cinque prodotti, ognuno collegato al benefit del suo piano. Prezzi in **EUR**, IVA inclusa.

   | Prodotto | Prezzo | Benefit | Nome per `--checkout` |
   |---|---|---|---|
   | Pro annuale | 149 € all'anno | Pro | `pro-year` |
   | Pro mensile | 14,99 € al mese | Pro | `pro-month` |
   | Agency annuale | 399 € all'anno | Agency | `agency-year` |
   | Agency mensile | 39,99 € al mese | Agency | `agency-month` |
   | Report cliente | 9,99 € una volta | Client Report | `report` |

4. **Prezzo founding**: crea uno sconto di 10 €, valido solo per il primo pagamento, solo su Pro annuale e fino al 31/01/2027. Poi collegalo al link di pagamento di Pro annuale.
5. **Checkout Links**: crea un link per ogni prodotto (`https://buy.polar.sh/...`).
6. Inserisci tutto. Gli ID **non sono segreti**. I pulsanti compaiono sul sito solo quando ci sono tutti e cinque i link:

   ```powershell
   npm run configure -- --polar-org <uuid> --polar-benefit pro=<uuid>,agency=<uuid>,report=<uuid> --checkout pro-year=<link> --checkout pro-month=<link> --checkout agency-year=<link> --checkout agency-month=<link> --checkout report=<link>
   npm run build
   npm run check:release
   ```

7. **Prova con una chiave vera, prima di mettere online il sito.** Crea uno sconto del 100% solo per te, compra Pro annuale e lancia:

   ```powershell
   node scripts/test-polar.mjs <chiave>
   ```

   Attiva, riconvalida, prova la modalità GitHub e libera il posto. Devono uscire quattro **OK**. Il codice segue la documentazione e il sorgente di Polar, ma questa è la prima prova sul servizio reale.
8. Pubblica una nuova versione della CLI e dell'estensione: quelle già installate non conoscono gli ID e rispondono "non sono ancora attive". Solo dopo pubblica il sito.

## 6. Cloudflare Pages: il sito

1. Dashboard Cloudflare → **Workers & Pages → Create → Pages → Connect to Git**, poi scegli il repository `vibewarden`.
2. Impostazioni di build:

   | Campo | Valore |
   |---|---|
   | Project name | `vibewarden` (diventa `https://vibewarden.pages.dev`) |
   | Framework preset | None |
   | Build command | `npm ci && npm run site:build` |
   | Build output directory | `site/public` |
   | Variabile d'ambiente | `NODE_VERSION` = `22` |

3. **Save and Deploy**. Da quel momento ogni push su `main` aggiorna il sito.
4. Dominio attuale: dal dicembre 2026 il sito risponde su `https://vibewarden.app` (comprato su Cloudflare Registrar e collegato al progetto Pages in Custom domains); `vibewarden.pages.dev` rimanda lì.
5. Se `vibewarden.pages.dev` era già preso e Cloudflare ti ha dato un altro indirizzo, aggiorna tutti i riferimenti (User-Agent del bot, link, plugin):

   ```powershell
   npm run configure -- --homepage https://<il-tuo-progetto>.pages.dev
   ```

5. Un dominio personalizzato è facoltativo e **costa ogni anno**: per restare a zero costi usa `pages.dev`.
6. Prova il sito con VibeWarden stesso (serve Pro):

   ```powershell
   node dist/cli.js init site
   git add site/public/.well-known/vibewarden.txt; git commit -m "verifica sito"; git push
   # aspetta il deploy, poi:
   node dist/cli.js scan-url https://vibewarden.app --key-dir site
   ```

   La chiave resta in `site/.vibewarden/`, che è esclusa da git.

## 7. Ogni nuova versione

Dalla 0.2.0 la pubblicazione la fa GitHub, con il workflow `.github/workflows/publish.yml`: niente più `npm publish` dal tuo computer, e su npm compare la **provenance** (la prova verificabile che il pacchetto è stato costruito da questo repository).

```powershell
npm run configure -- --version 0.2.0       # aggiorna pacchetto, plugin, Action e documentazione insieme
npm run check:release
git commit -am "release 0.2.0"
git push
git tag v0.2.0; git push origin v0.2.0     # parte la pubblicazione su npm
git tag -f v1; git push -f origin v1       # sposta il tag "principale" della GitHub Action
```

Il workflow controlla che il tag coincida con la versione di `package.json`, esegue test e build e pubblica. Lo segui in **Actions → Pubblica su npm**.

Configurazione da fare **una volta sola** su npmjs.com: pacchetto `vibewarden` → **Settings → Trusted Publisher → GitHub Actions**, con organizzazione `vibewarden-app`, repository `vibewarden` (il nome esatto del repository su GitHub), workflow `publish.yml`, environment `npm`. Poi, nella stessa pagina, scegli **"Require two-factor authentication and disallow tokens"**: da quel momento si può pubblicare solo dal workflow.

Cloudflare aggiorna il sito da solo. Chi usa il plugin riceve la nuova versione con `/plugin marketplace update vibewarden`.

## 8. Facoltativo: una GIF della demo

Il sito mostra già un terminale animato fatto in CSS, più leggero di una GIF. Se vuoi anche una GIF per il README o i social, registra il terminale mentre esegui `node dist/cli.js scan demo/vulnerable-app` con [ScreenToGif](https://www.screentogif.com) (gratuito, per Windows) e salvala in `site/public/demo.gif`.

## Riepilogo dei costi

| Servizio | Costo fisso | Note |
|---|---|---|
| npm | 0 | pacchetti pubblici gratuiti |
| GitHub | 0 | repository pubblico, Actions gratuite |
| Cloudflare Pages | 0 | sottodominio `pages.dev` |
| Dominio vibewarden.app | circa 14 $ l'anno (8,20 $ il primo anno) | Cloudflare Registrar, rinnovo automatico |
| Polar | 0 | commissione solo sulle vendite |
| Dominio personalizzato | facoltativo | a pagamento ogni anno, non necessario |
