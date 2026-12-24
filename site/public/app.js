// Unico script del sito: copia del comando, riavvio della demo, anno nel footer. Nessun tracciamento.
// I testi seguono la lingua della pagina (<html lang="en"> o "it").
const IT = document.documentElement.lang === 'it';
const t = (en, it) => (IT ? it : en);
document.addEventListener('click', (event) => {
  const copy = event.target.closest('[data-copy]');
  if (copy) {
    const text = document.getElementById(copy.getAttribute('data-copy'))?.textContent ?? '';
    const done = (label) => {
      const original = copy.textContent;
      copy.textContent = label;
      setTimeout(() => { copy.textContent = original; }, 2000);
    };
    navigator.clipboard?.writeText(text).then(() => done(t('Copied', 'Copiato')), () => done(t('Press Ctrl+C', 'Premi Ctrl+C')));
    const hint = document.getElementById('after-copy');
    if (hint) hint.hidden = false;
  }
  if (event.target.closest('#replay')) {
    const terminal = document.getElementById('terminal');
    if (!terminal) return;
    // Clonare il nodo fa ripartire le animazioni CSS.
    terminal.replaceWith(terminal.cloneNode(true));
  }
});

// Lista d'attesa di Pro: l'email va al nostro servizio su /api/waitlist (Cloudflare Worker); se non risponde,
// si apre un'email precompilata come riserva.
document.addEventListener('submit', async (event) => {
  const form = event.target.closest('form[data-pro="waitlist"]');
  if (!form) return;
  event.preventDefault();
  const input = form.querySelector('input[type="email"]');
  const status = form.querySelector('[data-waitlist-status]');
  const button = form.querySelector('button[type="submit"]');
  const email = input.value.trim();
  if (!email || !input.checkValidity()) {
    status.textContent = t('Enter a valid email address.', 'Inserisci un indirizzo email valido.');
    input.focus();
    return;
  }
  const url = form.dataset.waitlistUrl;
  const plan = form.querySelector('select[name="plan"]')?.value ?? 'pro';
  if (url && url.startsWith('/')) {
    button.disabled = true;
    status.textContent = t('Sending…', 'Invio in corso…');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, plan, lang: document.documentElement.lang === 'it' ? 'it' : 'en', website: form.querySelector('input[name="website"]')?.value ?? '' }),
      });
      if (res.ok) {
        status.textContent = t('Done! We will write to you once, when Pro is available.', 'Fatto! Ti scriviamo una volta sola, quando Pro sarà disponibile.');
        input.value = '';
        return;
      }
      if (res.status === 400) {
        status.textContent = t('Enter a valid email address.', 'Inserisci un indirizzo email valido.');
        return;
      }
      if (res.status === 429) {
        status.textContent = t('Too many attempts: try again in an hour.', "Troppi tentativi: riprova tra un'ora.");
        return;
      }
    } catch {
      // servizio non raggiungibile: si passa all'email
    } finally {
      button.disabled = false;
    }
  } else if (url) {
    const target = new URL(url);
    target.searchParams.set('email', email);
    window.open(target.href, '_blank', 'noopener');
    status.textContent = t('The sign-up form opened in a new tab.', 'Si è aperto il modulo di iscrizione in una nuova scheda.');
    return;
  }
  const subject = encodeURIComponent(t('Let me know when VibeWarden Pro is out', 'Avvisami quando esce VibeWarden Pro'));
  const body = encodeURIComponent(
    t(`Hi, please let me know when VibeWarden Pro is available.\nMy email: ${email}`, `Ciao, avvisatemi quando VibeWarden Pro sarà disponibile.\nLa mia email: ${email}`),
  );
  window.location.href = `mailto:${form.dataset.waitlistEmail}?subject=${subject}&body=${body}`;
  status.textContent = t('Your email app opened: send the message to sign up.', 'Si è aperto il tuo programma di posta: invia il messaggio per iscriverti.');
});

document.querySelectorAll('[data-year]').forEach((el) => {
  el.textContent = String(new Date().getFullYear());
});

// Il prezzo founding vale fino al 31 gennaio 2027: dopo sparisce da solo.
if (Date.now() >= Date.parse('2027-02-01T00:00:00+01:00')) {
  document.querySelectorAll('[data-founding]').forEach((el) => el.remove());
}
