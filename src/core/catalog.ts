import { RULES_EN } from './catalog-en.ts';
import { getLang } from './i18n.ts';
import type { RuleMeta } from './types.ts';

const RULES: RuleMeta[] = [
  {
    id: 'SEC001',
    title: 'Chiave API Anthropic nel codice',
    severity: 'critical',
    category: 'secrets',
    risk: 'Chiunque veda il codice può usare la tua chiave per far lavorare Claude a tue spese. Il conto può arrivare a centinaia di euro in poche ore e te ne accorgi solo dalla fattura.',
  },
  {
    id: 'SEC002',
    title: 'Chiave API OpenAI nel codice',
    severity: 'critical',
    category: 'secrets',
    risk: 'Chiunque veda il codice può usare la tua chiave OpenAI a tue spese. Spesso le chiavi rubate vengono rivendute e consumate nel giro di poche ore.',
  },
  {
    id: 'SEC003',
    title: 'Chiave segreta Stripe (live) nel codice',
    severity: 'critical',
    category: 'secrets',
    risk: 'Con la chiave segreta di Stripe un malintenzionato può leggere i dati dei tuoi clienti, fare rimborsi o creare pagamenti dal tuo account. È come lasciare le chiavi della cassa sul bancone.',
  },
  {
    id: 'SEC004',
    title: 'Chiave Stripe di test nel codice',
    severity: 'medium',
    category: 'secrets',
    risk: 'È una chiave di test e non muove soldi veri, ma rivela come è configurato il tuo account Stripe. Di solito significa che anche la chiave reale è gestita nello stesso modo.',
  },
  {
    id: 'SEC005',
    title: 'Chiave Supabase service_role nel codice',
    severity: 'critical',
    category: 'secrets',
    risk: 'La chiave service_role ignora tutte le regole di sicurezza del database (RLS). Chi la trova può leggere, modificare o cancellare i dati di tutti i tuoi utenti.',
  },
  {
    id: 'SEC006',
    title: 'Credenziali AWS nel codice',
    severity: 'critical',
    category: 'secrets',
    risk: 'Con le credenziali AWS un malintenzionato può entrare nei tuoi servizi cloud e rubare file. Spesso le usa anche per accendere server che minano criptovalute, e il conto arriva a te.',
  },
  {
    id: 'SEC007',
    title: 'Token GitHub nel codice',
    severity: 'critical',
    category: 'secrets',
    risk: 'Un token GitHub permette di leggere, e spesso modificare, i tuoi repository, anche quelli privati. Un malintenzionato potrebbe rubare codice o inserirne di malevolo.',
  },
  {
    id: 'SEC008',
    title: 'Chiave privata nel codice',
    severity: 'critical',
    category: 'secrets',
    risk: 'Una chiave privata serve a dimostrare la tua identità a server e servizi. Chi la possiede può farsi passare per te o per il tuo server.',
  },
  {
    id: 'SEC009',
    title: 'Chiave segreta di un servizio esterno nel codice',
    severity: 'critical',
    category: 'secrets',
    risk: 'Chiunque veda il codice può usare questa chiave a tuo nome: consumare i tuoi crediti AI, mandare email o messaggi dal tuo account, leggere i dati del servizio collegato. Il conto o il danno ricade su di te.',
  },
  {
    id: 'SEC010',
    title: 'Segreto in una variabile visibile dal browser',
    severity: 'critical',
    category: 'secrets',
    risk: 'Le variabili che iniziano con NEXT_PUBLIC_, VITE_, EXPO_PUBLIC_ e simili vengono copiate nel codice che arriva al browser. Chiunque apra il tuo sito può leggerle in pochi clic e usare il segreto a tuo nome.',
  },
  {
    id: 'SEC011',
    title: 'Password del database scritta nell\'indirizzo di connessione',
    severity: 'critical',
    category: 'secrets',
    risk: 'L\'indirizzo contiene utente e password di un database raggiungibile da internet. Chi lo legge può collegarsi direttamente e leggere, modificare o cancellare tutti i dati, senza passare dalla tua app.',
  },
  {
    id: 'SEC015',
    title: 'Possibile segreto in una variabile dal nome sensibile',
    severity: 'medium',
    category: 'secrets',
    needsReview: true,
    risk: 'Un valore lungo e casuale è assegnato a una variabile come JWT_SECRET, apiKey o password. Se è davvero un segreto, chi legge il codice può usarlo: per esempio firmare token di accesso falsi o entrare in un servizio a tuo nome.',
  },
  {
    id: 'SEC020',
    title: 'Segreto ancora presente nella cronologia git',
    severity: 'high',
    category: 'secrets',
    risk: 'Il segreto non c\'è più nei file attuali, ma è ancora nei commit passati. Chi ha accesso al repository può recuperarlo facilmente: va considerato compromesso e rigenerato.',
  },
  {
    id: 'ENV001',
    title: 'File .env salvato nel repository',
    severity: 'high',
    category: 'config',
    risk: 'Il file .env di solito contiene password e chiavi. Essendo nel repository, chiunque vi abbia accesso (tutto il mondo, se il repo è pubblico) può leggerle.',
  },
  {
    id: 'ENV002',
    title: 'File .env non protetto da .gitignore',
    severity: 'medium',
    category: 'config',
    risk: 'Il file .env non è escluso da git: al prossimo "git add ." finirà nel repository insieme alle chiavi che contiene. Basta un attimo di distrazione per pubblicarle.',
  },
  {
    id: 'DBG001',
    title: 'Dump o file di database nel progetto',
    severity: 'medium',
    category: 'debug',
    risk: 'Un dump del database può contenere email, password cifrate e dati personali dei tuoi utenti. Se il repository viene condiviso o pubblicato, quei dati diventano di tutti.',
  },
  {
    id: 'DBG002',
    title: 'File di log o di debug nel progetto',
    severity: 'low',
    category: 'debug',
    risk: 'I file di log e di debug possono contenere percorsi interni, errori dettagliati o dati degli utenti. Aiutano un malintenzionato a capire come è fatta la tua app.',
  },
  {
    id: 'DBG003',
    title: 'Source map nella cartella pubblica',
    severity: 'low',
    category: 'debug',
    risk: 'Le source map permettono di ricostruire il codice sorgente originale del frontend, commenti compresi. Rendono molto più facile cercare punti deboli.',
  },
  {
    id: 'COR001',
    title: 'CORS aperto a tutti insieme ai cookie di login',
    severity: 'medium',
    category: 'cors',
    risk: 'Il server vuole accettare richieste da qualsiasi sito con i cookie di login. I browser bloccano questa combinazione, ma il passo tipico successivo (accettare qualsiasi origine) permette a un sito malevolo di agire a nome dei tuoi utenti.',
  },
  {
    id: 'COR002',
    title: 'CORS che accetta qualsiasi sito insieme ai cookie di login',
    severity: 'high',
    category: 'cors',
    risk: 'Il server dice "sì" a qualunque sito che lo chieda, cookie compresi. Un sito malevolo visitato dai tuoi utenti può leggere i loro dati privati dalla tua API.',
  },
  {
    id: 'COR003',
    title: 'CORS aperto a qualsiasi sito',
    severity: 'low',
    category: 'cors',
    risk: 'Qualsiasi sito web può chiamare la tua API dal browser dei visitatori. Per dati pubblici va bene, ma va limitato se l\'API restituisce informazioni non destinate a tutti.',
  },
  {
    id: 'DEP001',
    title: 'Dipendenza con vulnerabilità nota',
    severity: 'high',
    category: 'deps',
    risk: 'Una delle librerie che usi ha una falla di sicurezza pubblica e documentata. I malintenzionati cercano proprio le app con versioni vecchie, perché sanno già come attaccarle.',
  },
  {
    id: 'DEP002',
    title: 'Dipendenze Python senza versione fissa',
    severity: 'low',
    category: 'deps',
    risk: 'Senza una versione precisa ogni installazione può scaricare una versione diversa della libreria, anche una compromessa. Non puoi sapere con certezza cosa gira in produzione.',
  },
  {
    id: 'DEP003',
    title: 'Progetto senza lockfile',
    severity: 'low',
    category: 'deps',
    risk: 'Senza lockfile ogni installazione può prendere versioni diverse delle dipendenze. Non puoi controllare quali versioni usi, né accorgerti se ne arriva una compromessa.',
  },
  {
    id: 'SUP001',
    title: 'Tabella Supabase senza Row Level Security',
    severity: 'critical',
    category: 'supabase',
    risk: 'Senza RLS chiunque abbia la chiave pubblica, che è nel codice del tuo sito, può leggere e modificare tutta la tabella direttamente dal browser. Bastano gli strumenti per sviluppatori.',
  },
  {
    id: 'SUP002',
    title: 'Policy Supabase che lascia scrivere chiunque',
    severity: 'high',
    category: 'supabase',
    risk: 'La regola "using (true)" o "with check (true)" su inserimento, modifica o cancellazione lascia passare tutti. Un malintenzionato può alterare o cancellare i dati degli altri utenti.',
  },
  {
    id: 'SUP003',
    title: 'Chiave service_role usata nel codice del browser',
    severity: 'critical',
    category: 'supabase',
    risk: 'Questo file gira nel browser dei visitatori, quindi tutto ciò che contiene è leggibile. Chi estrae la chiave service_role ha accesso completo al database, senza alcuna regola.',
  },
  {
    id: 'FIR001',
    title: 'Regole Firebase aperte a tutti',
    severity: 'critical',
    category: 'firebase',
    risk: 'Le regole permettono a chiunque, anche senza login, di leggere o scrivere i dati. Un malintenzionato può scaricare l\'intero database o riempirlo di dati falsi in pochi minuti.',
  },
  {
    id: 'API001',
    title: 'API che modifica dati senza controllo di login visibile',
    severity: 'medium',
    category: 'api',
    needsReview: true,
    risk: 'Non abbiamo trovato un controllo di autenticazione in questa API che modifica dati. Se manca davvero, chiunque conosca l\'indirizzo può creare, modificare o cancellare dati al posto dei tuoi utenti.',
  },
  {
    id: 'API002',
    title: 'API senza controllo di login visibile',
    severity: 'low',
    category: 'api',
    needsReview: true,
    risk: 'Non abbiamo trovato un controllo di autenticazione in questa API. Se restituisce dati privati, chiunque conosca l\'indirizzo può leggerli.',
  },
  // --- Regole Pro ---
  {
    id: 'SUP101',
    title: 'Policy Supabase che non controlla il proprietario',
    severity: 'medium',
    category: 'supabase',
    needsReview: true,
    risk: 'La tabella ha una colonna che indica il proprietario (es. user_id), ma nessuna policy la confronta con l\'utente collegato (auth.uid()). Probabilmente ogni utente loggato può vedere o modificare i dati degli altri.',
  },
  {
    id: 'SUP102',
    title: 'Bucket Supabase Storage pubblico',
    severity: 'medium',
    category: 'supabase',
    risk: 'Tutti i file di questo bucket sono scaricabili da chiunque abbia il link, senza login. Va bene per immagini pubbliche, non per documenti, avatar privati o allegati degli utenti.',
  },
  {
    id: 'SUP103',
    title: 'Funzione security definer senza search_path',
    severity: 'medium',
    category: 'supabase',
    risk: 'La funzione gira con i permessi di chi l\'ha creata, di solito l\'amministratore. Senza un search_path fisso, un utente può farle usare oggetti del database creati da lui, con privilegi che non dovrebbe avere.',
  },
  {
    id: 'SUP104',
    title: 'Vista Supabase che aggira la Row Level Security',
    severity: 'high',
    category: 'supabase',
    risk: 'Una vista nello schema public senza security_invoker legge le tabelle con i permessi del proprietario e ignora la RLS. Chiunque abbia la chiave pubblica può leggere dalla vista anche i dati che le policy dovrebbero nascondere.',
  },
  {
    id: 'FIR101',
    title: 'Regole Firebase in "modalità test"',
    severity: 'high',
    category: 'firebase',
    risk: 'Le regole permettono a chiunque di leggere e scrivere fino a una certa data: è la configurazione di prova creata da Firebase. Fino alla scadenza il database è aperto a tutti, dopo l\'app smette di funzionare.',
  },
  {
    id: 'FIR102',
    title: 'Regola Firebase che permette di scrivere ovunque',
    severity: 'high',
    category: 'firebase',
    risk: 'La regola con {document=**} vale per tutti i documenti di tutte le collezioni. Permettere la scrittura lì rende inutili le condizioni scritte per le singole collezioni, perché in Firebase basta una regola che dice sì.',
  },
  {
    id: 'FIR103',
    title: 'Regola Firebase che si fida di qualsiasi utente loggato',
    severity: 'medium',
    category: 'firebase',
    needsReview: true,
    risk: 'La regola controlla solo che l\'utente abbia fatto login, non chi è. Chiunque crei un account sulla tua app (spesso basta un\'email) può leggere o modificare i dati di tutti.',
  },
  // --- Sito (scan-url, Pro) ---
  {
    id: 'WEB001',
    title: 'File .env scaricabile dal sito',
    severity: 'critical',
    category: 'web',
    risk: 'Chiunque può scaricare il file .env dal tuo sito digitando l\'indirizzo. Di solito contiene chiavi e password, che un malintenzionato usa subito per entrare nei tuoi servizi.',
  },
  {
    id: 'WEB002',
    title: 'Cartella .git scaricabile dal sito',
    severity: 'high',
    category: 'web',
    risk: 'Dal tuo sito si può scaricare la cartella .git. Con strumenti gratuiti si ricostruisce tutto il codice sorgente, cronologia compresa, insieme a eventuali segreti dimenticati.',
  },
  {
    id: 'WEB003',
    title: 'config.json pubblico con dati sensibili',
    severity: 'high',
    category: 'web',
    risk: 'Il file config.json è scaricabile da chiunque e contiene campi che sembrano chiavi o password. Un malintenzionato può usarli per accedere ai servizi collegati.',
  },
  {
    id: 'WEB004',
    title: 'Segreto nel JavaScript del sito',
    severity: 'critical',
    category: 'web',
    risk: 'Il codice JavaScript scaricato dai visitatori contiene una chiave segreta. Chiunque apra il sito può trovarla con gli strumenti per sviluppatori e usarla a tuo nome.',
  },
  {
    id: 'WEB005',
    title: 'Source map pubblica sul sito',
    severity: 'low',
    category: 'web',
    risk: 'Il sito pubblica le source map, che permettono di ricostruire il codice sorgente originale del frontend. Rendono molto più facile cercare punti deboli.',
  },
  {
    id: 'WEB010',
    title: 'Manca la Content-Security-Policy',
    severity: 'medium',
    category: 'web',
    risk: 'Senza CSP il browser esegue qualsiasi script finisca nella pagina. Se un malintenzionato riesce a inserire codice (per esempio in un commento non filtrato), può rubare sessioni e dati degli utenti.',
  },
  {
    id: 'WEB011',
    title: 'Manca HSTS (Strict-Transport-Security)',
    severity: 'medium',
    category: 'web',
    risk: 'Senza HSTS il browser accetta di aprire il sito anche senza cifratura. Su un Wi-Fi pubblico un malintenzionato può dirottare l\'utente sulla versione non protetta e leggere o modificare ciò che invia.',
  },
  {
    id: 'WEB012',
    title: 'Il sito può essere incorniciato da altri siti',
    severity: 'low',
    category: 'web',
    risk: 'Senza X-Frame-Options o frame-ancestors un altro sito può mostrare il tuo dentro un riquadro invisibile. Così può far cliccare gli utenti su pulsanti a loro insaputa (clickjacking).',
  },
  {
    id: 'WEB013',
    title: 'Manca X-Content-Type-Options',
    severity: 'low',
    category: 'web',
    risk: 'Senza questa intestazione il browser prova a indovinare il tipo dei file. Un file caricato dagli utenti può così essere eseguito come script nella tua pagina.',
  },
  {
    id: 'WEB014',
    title: 'Manca Referrer-Policy',
    severity: 'low',
    category: 'web',
    risk: 'Senza Referrer-Policy l\'indirizzo completo delle tue pagine viene inviato ai siti esterni collegati. Se contiene token o dati personali nei parametri, finiscono a terzi.',
  },
  {
    id: 'WEB020',
    title: 'Cookie di sessione senza protezioni',
    severity: 'medium',
    category: 'web',
    risk: 'Il cookie che tiene l\'utente collegato non ha tutte le protezioni (Secure, HttpOnly, SameSite). Può essere letto da script iniettati, viaggiare su connessioni non cifrate o essere usato da altri siti a nome dell\'utente.',
  },
  {
    id: 'WEB030',
    title: 'Certificato HTTPS non valido',
    severity: 'critical',
    category: 'web',
    risk: 'Il browser mostra un avviso di sicurezza e la connessione non è garantita. Gli utenti potrebbero parlare con un impostore senza accorgersene, e molti abbandonano il sito.',
  },
  {
    id: 'WEB031',
    title: 'Certificato HTTPS in scadenza',
    severity: 'high',
    category: 'web',
    risk: 'Il certificato scade a breve. Se non viene rinnovato in tempo, i browser mostreranno un avviso di sicurezza e il sito diventerà di fatto irraggiungibile.',
  },
  {
    id: 'ACT001',
    title: 'Tabella Supabase leggibile da chiunque (verificato)',
    severity: 'critical',
    category: 'supabase',
    risk: 'Non è un sospetto: VibeWarden ha letto davvero questa tabella usando solo la chiave pubblica del tuo sito, senza login. Chiunque può fare lo stesso dal browser e scaricarla tutta. Se è pubblica di proposito (per esempio gli articoli di un blog) puoi ignorarlo.',
  },
  {
    id: 'ACT002',
    title: 'Realtime Database Firebase leggibile da chiunque (verificato)',
    severity: 'critical',
    category: 'firebase',
    risk: 'Non è un sospetto: VibeWarden ha letto davvero la radice del database senza login. Chiunque conosca l\'indirizzo, che è nel codice del tuo sito, può scaricare l\'intero database con una sola richiesta.',
  },
  {
    id: 'ACT003',
    title: 'Raccolta Firestore leggibile da chiunque (verificato)',
    severity: 'critical',
    category: 'firebase',
    risk: 'Non è un sospetto: VibeWarden ha letto davvero documenti di questa raccolta senza login, con la sola configurazione pubblica del sito. Chiunque può scaricarli tutti. Se la raccolta è pubblica di proposito puoi ignorarlo.',
  },
];

const BY_ID = new Map(RULES.map((rule) => [rule.id, rule]));

/** La regola con titolo e spiegazione nella lingua attiva (l'italiano è qui sopra, l'inglese in catalog-en.ts). */
function localized(rule: RuleMeta): RuleMeta {
  if (getLang() === 'it') return rule;
  const en = RULES_EN[rule.id];
  return en ? { ...rule, title: en.title, risk: en.risk } : rule;
}

export function getRule(id: string): RuleMeta {
  const rule = BY_ID.get(id);
  if (!rule) throw new Error(`Unknown rule: ${id}`);
  return localized(rule);
}

export function allRules(): readonly RuleMeta[] {
  return RULES.map(localized);
}
