# Regole di VibeWarden

<!-- File generato da `npm run docs:rules`: non modificarlo a mano. English version: [rules.md](rules.md). -->

VibeWarden controlla 55 problemi, tutti inclusi nella versione gratuita.
Le regole "da verificare" sono euristiche: il prompt di correzione chiede prima all'AI di confermare che il problema esista davvero.

Gravità: **critica** (da correggere subito), **alta**, **media**, **bassa**. Il punteggio è spiegato in [scoring.it.md](scoring.it.md).

## Segreti

| ID | Problema | Gravità | Cosa può fare un malintenzionato |
|---|---|---|---|
| SEC001 | Chiave API Anthropic nel codice | critica | Chiunque veda il codice può usare la tua chiave per far lavorare Claude a tue spese. Il conto può arrivare a centinaia di euro in poche ore e te ne accorgi solo dalla fattura. |
| SEC002 | Chiave API OpenAI nel codice | critica | Chiunque veda il codice può usare la tua chiave OpenAI a tue spese. Spesso le chiavi rubate vengono rivendute e consumate nel giro di poche ore. |
| SEC003 | Chiave segreta Stripe (live) nel codice | critica | Con la chiave segreta di Stripe un malintenzionato può leggere i dati dei tuoi clienti, fare rimborsi o creare pagamenti dal tuo account. È come lasciare le chiavi della cassa sul bancone. |
| SEC004 | Chiave Stripe di test nel codice | media | È una chiave di test e non muove soldi veri, ma rivela come è configurato il tuo account Stripe. Di solito significa che anche la chiave reale è gestita nello stesso modo. |
| SEC005 | Chiave Supabase service_role nel codice | critica | La chiave service_role ignora tutte le regole di sicurezza del database (RLS). Chi la trova può leggere, modificare o cancellare i dati di tutti i tuoi utenti. |
| SEC006 | Credenziali AWS nel codice | critica | Con le credenziali AWS un malintenzionato può entrare nei tuoi servizi cloud e rubare file. Spesso le usa anche per accendere server che minano criptovalute, e il conto arriva a te. |
| SEC007 | Token GitHub nel codice | critica | Un token GitHub permette di leggere, e spesso modificare, i tuoi repository, anche quelli privati. Un malintenzionato potrebbe rubare codice o inserirne di malevolo. |
| SEC008 | Chiave privata nel codice | critica | Una chiave privata serve a dimostrare la tua identità a server e servizi. Chi la possiede può farsi passare per te o per il tuo server. |
| SEC009 | Chiave segreta di un servizio esterno nel codice | critica | Chiunque veda il codice può usare questa chiave a tuo nome: consumare i tuoi crediti AI, mandare email o messaggi dal tuo account, leggere i dati del servizio collegato. Il conto o il danno ricade su di te. |
| SEC010 | Segreto in una variabile visibile dal browser | critica | Le variabili che iniziano con NEXT_PUBLIC_, VITE_, EXPO_PUBLIC_ e simili vengono copiate nel codice che arriva al browser. Chiunque apra il tuo sito può leggerle in pochi clic e usare il segreto a tuo nome. |
| SEC011 | Password del database scritta nell'indirizzo di connessione | critica | L'indirizzo contiene utente e password di un database raggiungibile da internet. Chi lo legge può collegarsi direttamente e leggere, modificare o cancellare tutti i dati, senza passare dalla tua app. |
| SEC015 | Possibile segreto in una variabile dal nome sensibile _(da verificare)_ | media | Un valore lungo e casuale è assegnato a una variabile come JWT_SECRET, apiKey o password. Se è davvero un segreto, chi legge il codice può usarlo: per esempio firmare token di accesso falsi o entrare in un servizio a tuo nome. |
| SEC020 | Segreto ancora presente nella cronologia git | alta | Il segreto non c'è più nei file attuali, ma è ancora nei commit passati. Chi ha accesso al repository può recuperarlo facilmente: va considerato compromesso e rigenerato. |

## File .env

| ID | Problema | Gravità | Cosa può fare un malintenzionato |
|---|---|---|---|
| ENV001 | File .env salvato nel repository | alta | Il file .env di solito contiene password e chiavi. Essendo nel repository, chiunque vi abbia accesso (tutto il mondo, se il repo è pubblico) può leggerle. |
| ENV002 | File .env non protetto da .gitignore | media | Il file .env non è escluso da git: al prossimo "git add ." finirà nel repository insieme alle chiavi che contiene. Basta un attimo di distrazione per pubblicarle. |

## File di debug e dati

| ID | Problema | Gravità | Cosa può fare un malintenzionato |
|---|---|---|---|
| DBG001 | Dump o file di database nel progetto | media | Un dump del database può contenere email, password cifrate e dati personali dei tuoi utenti. Se il repository viene condiviso o pubblicato, quei dati diventano di tutti. |
| DBG002 | File di log o di debug nel progetto | bassa | I file di log e di debug possono contenere percorsi interni, errori dettagliati o dati degli utenti. Aiutano un malintenzionato a capire come è fatta la tua app. |
| DBG003 | Source map nella cartella pubblica | bassa | Le source map permettono di ricostruire il codice sorgente originale del frontend, commenti compresi. Rendono molto più facile cercare punti deboli. |

## CORS

| ID | Problema | Gravità | Cosa può fare un malintenzionato |
|---|---|---|---|
| COR001 | CORS aperto a tutti insieme ai cookie di login | media | Il server vuole accettare richieste da qualsiasi sito con i cookie di login. I browser bloccano questa combinazione, ma il passo tipico successivo (accettare qualsiasi origine) permette a un sito malevolo di agire a nome dei tuoi utenti. |
| COR002 | CORS che accetta qualsiasi sito insieme ai cookie di login | alta | Il server dice "sì" a qualunque sito che lo chieda, cookie compresi. Un sito malevolo visitato dai tuoi utenti può leggere i loro dati privati dalla tua API. |
| COR003 | CORS aperto a qualsiasi sito | bassa | Qualsiasi sito web può chiamare la tua API dal browser dei visitatori. Per dati pubblici va bene, ma va limitato se l'API restituisce informazioni non destinate a tutti. |

## Dipendenze

| ID | Problema | Gravità | Cosa può fare un malintenzionato |
|---|---|---|---|
| DEP001 | Dipendenza con vulnerabilità nota | alta | Una delle librerie che usi ha una falla di sicurezza pubblica e documentata. I malintenzionati cercano proprio le app con versioni vecchie, perché sanno già come attaccarle. |
| DEP002 | Dipendenze Python senza versione fissa | bassa | Senza una versione precisa ogni installazione può scaricare una versione diversa della libreria, anche una compromessa. Non puoi sapere con certezza cosa gira in produzione. |
| DEP003 | Progetto senza lockfile | bassa | Senza lockfile ogni installazione può prendere versioni diverse delle dipendenze. Non puoi controllare quali versioni usi, né accorgerti se ne arriva una compromessa. |

## Supabase

| ID | Problema | Gravità | Cosa può fare un malintenzionato |
|---|---|---|---|
| SUP001 | Tabella Supabase senza Row Level Security | critica | Senza RLS chiunque abbia la chiave pubblica, che è nel codice del tuo sito, può leggere e modificare tutta la tabella direttamente dal browser. Bastano gli strumenti per sviluppatori. |
| SUP002 | Policy Supabase che lascia scrivere chiunque | alta | La regola "using (true)" o "with check (true)" su inserimento, modifica o cancellazione lascia passare tutti. Un malintenzionato può alterare o cancellare i dati degli altri utenti. |
| SUP003 | Chiave service_role usata nel codice del browser | critica | Questo file gira nel browser dei visitatori, quindi tutto ciò che contiene è leggibile. Chi estrae la chiave service_role ha accesso completo al database, senza alcuna regola. |
| SUP101 | Policy Supabase che non controlla il proprietario _(da verificare)_ | media | La tabella ha una colonna che indica il proprietario (es. user_id), ma nessuna policy la confronta con l'utente collegato (auth.uid()). Probabilmente ogni utente loggato può vedere o modificare i dati degli altri. |
| SUP102 | Bucket Supabase Storage pubblico | media | Tutti i file di questo bucket sono scaricabili da chiunque abbia il link, senza login. Va bene per immagini pubbliche, non per documenti, avatar privati o allegati degli utenti. |
| SUP103 | Funzione security definer senza search_path | media | La funzione gira con i permessi di chi l'ha creata, di solito l'amministratore. Senza un search_path fisso, un utente può farle usare oggetti del database creati da lui, con privilegi che non dovrebbe avere. |
| SUP104 | Vista Supabase che aggira la Row Level Security | alta | Una vista nello schema public senza security_invoker legge le tabelle con i permessi del proprietario e ignora la RLS. Chiunque abbia la chiave pubblica può leggere dalla vista anche i dati che le policy dovrebbero nascondere. |
| SUP105 | Policy Supabase che si fida di dati modificabili dall'utente | alta | La policy decide in base a user_metadata, ma ogni utente può cambiare da solo quei dati con una riga di codice nel browser. Chiunque può assegnarsi, per esempio, il ruolo di amministratore. |
| SUP106 | Policy Supabase che controlla solo l'accesso _(da verificare)_ | media | La policy controlla che l'utente abbia fatto l'accesso, non che la riga sia sua. Basta registrarsi per modificare o cancellare i dati di tutti gli altri. |
| ACT001 | Tabella Supabase leggibile da chiunque (verificato) | critica | Non è un sospetto: VibeWarden ha letto davvero questa tabella usando solo la chiave pubblica del tuo sito, senza login. Chiunque può fare lo stesso dal browser e scaricarla tutta. Se è pubblica di proposito (per esempio gli articoli di un blog) puoi ignorarlo. |

## Firebase

| ID | Problema | Gravità | Cosa può fare un malintenzionato |
|---|---|---|---|
| FIR001 | Regole Firebase aperte a tutti | critica | Le regole permettono a chiunque, anche senza login, di leggere o scrivere questi dati. Un malintenzionato può scaricarli tutti, o riempirli di dati falsi, in pochi minuti. La lettura pubblica va bene solo per contenuti che tutti devono vedere, come i post pubblici. |
| FIR101 | Regole Firebase in "modalità test" | alta | Le regole permettono a chiunque di leggere e scrivere fino a una certa data: è la configurazione di prova creata da Firebase. Fino alla scadenza il database è aperto a tutti, dopo l'app smette di funzionare. |
| FIR102 | Regola Firebase che permette di scrivere ovunque | alta | La regola con {document=**} vale per tutti i documenti di tutte le collezioni. Permettere la scrittura lì rende inutili le condizioni scritte per le singole collezioni, perché in Firebase basta una regola che dice sì. |
| FIR103 | Regola Firebase che si fida di qualsiasi utente loggato _(da verificare)_ | media | La regola controlla solo che l'utente abbia fatto login, non chi è. Chiunque crei un account sulla tua app (spesso basta un'email) può leggere o modificare i dati di tutti. |
| ACT002 | Realtime Database Firebase leggibile da chiunque (verificato) | critica | Non è un sospetto: VibeWarden ha letto davvero la radice del database senza login. Chiunque conosca l'indirizzo, che è nel codice del tuo sito, può scaricare l'intero database con una sola richiesta. |
| ACT003 | Raccolta Firestore leggibile da chiunque (verificato) | critica | Non è un sospetto: VibeWarden ha letto davvero documenti di questa raccolta senza login, con la sola configurazione pubblica del sito. Chiunque può scaricarli tutti. Se la raccolta è pubblica di proposito puoi ignorarlo. |

## API

| ID | Problema | Gravità | Cosa può fare un malintenzionato |
|---|---|---|---|
| API001 | API che modifica dati senza controllo di login visibile _(da verificare)_ | media | Non abbiamo trovato un controllo di autenticazione in questa API che modifica dati. Se manca davvero, chiunque conosca l'indirizzo può creare, modificare o cancellare dati al posto dei tuoi utenti. |
| API002 | API senza controllo di login visibile _(da verificare)_ | bassa | Non abbiamo trovato un controllo di autenticazione in questa API. Se restituisce dati privati, chiunque conosca l'indirizzo può leggerli. |

## Sito pubblicato (`scan-url`)

| ID | Problema | Gravità | Cosa può fare un malintenzionato |
|---|---|---|---|
| WEB001 | File .env scaricabile dal sito | critica | Chiunque può scaricare il file .env dal tuo sito digitando l'indirizzo. Di solito contiene chiavi e password, che un malintenzionato usa subito per entrare nei tuoi servizi. |
| WEB002 | Cartella .git scaricabile dal sito | alta | Dal tuo sito si può scaricare la cartella .git. Con strumenti gratuiti si ricostruisce tutto il codice sorgente, cronologia compresa, insieme a eventuali segreti dimenticati. |
| WEB003 | config.json pubblico con dati sensibili | alta | Il file config.json è scaricabile da chiunque e contiene campi che sembrano chiavi o password. Un malintenzionato può usarli per accedere ai servizi collegati. |
| WEB004 | Segreto nel JavaScript del sito | critica | Il codice JavaScript scaricato dai visitatori contiene una chiave segreta. Chiunque apra il sito può trovarla con gli strumenti per sviluppatori e usarla a tuo nome. |
| WEB005 | Source map pubblica sul sito | bassa | Il sito pubblica le source map, che permettono di ricostruire il codice sorgente originale del frontend. Rendono molto più facile cercare punti deboli. |
| WEB010 | Manca la Content-Security-Policy | media | Senza CSP il browser esegue qualsiasi script finisca nella pagina. Se un malintenzionato riesce a inserire codice (per esempio in un commento non filtrato), può rubare sessioni e dati degli utenti. |
| WEB011 | Manca HSTS (Strict-Transport-Security) | media | Senza HSTS il browser accetta di aprire il sito anche senza cifratura. Su un Wi-Fi pubblico un malintenzionato può dirottare l'utente sulla versione non protetta e leggere o modificare ciò che invia. |
| WEB012 | Il sito può essere incorniciato da altri siti | bassa | Senza X-Frame-Options o frame-ancestors un altro sito può mostrare il tuo dentro un riquadro invisibile. Così può far cliccare gli utenti su pulsanti a loro insaputa (clickjacking). |
| WEB013 | Manca X-Content-Type-Options | bassa | Senza questa intestazione il browser prova a indovinare il tipo dei file. Un file caricato dagli utenti può così essere eseguito come script nella tua pagina. |
| WEB014 | Manca Referrer-Policy | bassa | Senza Referrer-Policy l'indirizzo completo delle tue pagine viene inviato ai siti esterni collegati. Se contiene token o dati personali nei parametri, finiscono a terzi. |
| WEB020 | Cookie di sessione senza protezioni | media | Il cookie che tiene l'utente collegato non ha tutte le protezioni (Secure, HttpOnly, SameSite). Può essere letto da script iniettati, viaggiare su connessioni non cifrate o essere usato da altri siti a nome dell'utente. |
| WEB030 | Certificato HTTPS non valido | critica | Il browser mostra un avviso di sicurezza e la connessione non è garantita. Gli utenti potrebbero parlare con un impostore senza accorgersene, e molti abbandonano il sito. |
| WEB031 | Certificato HTTPS in scadenza | alta | Il certificato scade a breve. Se non viene rinnovato in tempo, i browser mostreranno un avviso di sicurezza e il sito diventerà di fatto irraggiungibile. |
