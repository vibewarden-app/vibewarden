# VibeWarden nella GitHub Action

*English version: [github-action.md](github-action.md)*

L'Action esegue la scansione a ogni push e pull request, **nel runner del tuo repository**: il codice non viene inviato a nessun servizio di VibeWarden. Tutto quello che trovi qui è gratuito.

## Configurazione minima

Crea `.github/workflows/vibewarden.yml`:

```yaml
name: Sicurezza
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  vibewarden:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 21 # serve al controllo degli ultimi 20 commit
      - uses: vibewarden-app/vibewarden@v0.6.0
        with:
          lang: it
```

Il job fallisce se trova problemi di gravità **alta** o **critica**. Puoi cambiare la soglia con `fail-on`.

## Code Scanning e commento sulla pull request

Aggiungi i permessi e attiva le due uscite:

```yaml
permissions:
  contents: read
  security-events: write # caricamento SARIF in Code Scanning
  pull-requests: write   # commento riassuntivo sulla PR

jobs:
  vibewarden:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 21
      - uses: vibewarden-app/vibewarden@v0.6.0
        with:
          lang: it
          upload-sarif: 'true'
          pr-comment: 'true'
```

## Opzioni

| Input | Default | Significato |
|---|---|---|
| `path` | `.` | Cartella da analizzare |
| `fail-on` | `high` | `critical`, `high`, `medium`, `low` oppure `none` (non fallisce mai); valgono anche `critica`, `alta`, `media`, `bassa`, `nessuna` |
| `upload-sarif` | `false` | Carica i risultati in Code Scanning |
| `pr-comment` | `false` | Commento riassuntivo sulla PR |
| `lang` | `en` | Lingua del commento e dei messaggi (`en` o `it`) |
| `issue` | `false` | Pro: tiene aggiornata una issue con i problemi trovati e ti avvisa di quelli nuovi (serve `issues: write`) |
| `license` | | Chiave della licenza Pro, da un secret: `${{ secrets.VIBEWARDEN_LICENSE }}` |
| `version` | `0.6.0` | Versione di VibeWarden da eseguire (un tag di questo repository) |

## Sorveglianza settimanale (Pro)

`npx github:vibewarden-app/vibewarden monitor-setup --lang it` scrive `.github/workflows/vibewarden-weekly.yml`: ogni lunedì la Action controlla il repository con `issue: 'true'` e tiene aggiornata **una** issue con l'etichetta `vibewarden`. Scrive un commento quando compaiono problemi nuovi (così ricevi una notifica) e chiude la issue da sola quando è tutto risolto. Aggiungi la chiave come secret del repository con il nome `VIBEWARDEN_LICENSE`.

Con Pro il commento sulla pull request elenca anche i problemi **aggiunti da quella pull request** (sulle sue righe nuove), separati da quelli già presenti nel repository.

## Da sapere

- **Repository privati:** il caricamento in Code Scanning richiede GitHub Code Security (servizio GitHub a pagamento). Senza, quel passaggio fallisce senza bloccare il job e il commento sulla PR funziona comunque.
- **PR da fork:** GitHub dà loro un token in sola lettura, quindi la scansione gira ma senza commento.
- **Cosa compare nel commento:** solo titoli e posizioni dei problemi. Estratti e anteprime dei segreti non vengono pubblicati, perché nei repository pubblici il commento è visibile a tutti.
- **Licenza:** nei repository di un'azienda, o di lavori fatti per dei clienti, la Action conta come uso commerciale e richiede una licenza Pro. Vedi [LICENSING.it.md](../LICENSING.it.md).
- **Rete:** dal runner partono solo le richieste a GitHub (per scaricare VibeWarden e pubblicare il commento) e a OSV.dev (nomi e versioni dei pacchetti).
