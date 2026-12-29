// Script del sito: copia del comando, anno nel footer, movimento leggero. La casa in 3D (breakin/breakin.js) si scarica solo premendo play. Nessun tracciamento: si contano solo totali anonimi del giorno (worker/count.js).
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

// Dal telefono: ci si manda il link per aprirlo al computer (menu di condivisione, oppure copia).
document.addEventListener('click', async (event) => {
  const share = event.target.closest('[data-share]');
  if (!share) return;
  const url = `https://vibewarden.app/${IT ? 'it/' : ''}`;
  try {
    if (navigator.share) await navigator.share({ title: 'VibeWarden', url });
    else {
      await navigator.clipboard.writeText(url);
      share.textContent = t('Link copied', 'Link copiato');
    }
  } catch {
    // condivisione annullata: non serve fare nulla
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

// Totali anonimi di The Break-in: si manda solo il nome dell'evento e la lingua, una volta per pagina aperta. Niente cookie né identificativi.
const counted = new Set();
const count = (event) => {
  if (counted.has(event) || navigator.webdriver) return;
  counted.add(event);
  navigator.sendBeacon?.('/api/count', `${event} ${IT ? 'it' : 'en'}`);
};
document.addEventListener('breakin', (event) => count(event.detail));
document.querySelector('.bi-own')?.addEventListener('click', () => count('install'));

// The Break-in: la scena 3D si carica solo quando uno preme play.
document.querySelector('[data-breakin]')?.addEventListener('click', async (event) => {
  const play = event.currentTarget;
  if (play.disabled) return;
  play.disabled = true;
  count('play');
  const label = play.querySelector('[data-breakin-label]');
  const before = label.textContent;
  label.textContent = t('Building the house…', 'Costruisco la casa…');
  const byId = (id) => document.getElementById(`bi-${id}`);
  let audio = null;
  // iPhone fa partire l'audio solo se nasce dentro il tocco.
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch { audio = null; }
  try {
    await document.fonts.load('900 40px Vw').catch(() => {});
    byId('view').hidden = false;
    const { open3d } = await import('/breakin/breakin.js?v=6');
    byId('panel').hidden = false;
    byId('tools').hidden = false;
    open3d(audio);
    play.remove();
    byId('go').focus({ preventScroll: true });
    byId('stage').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } catch (error) {
    console.error(error);
    byId('view').hidden = true;
    byId('panel').hidden = true;
    byId('tools').hidden = true;
    play.disabled = false;
    label.textContent = before;
    play.querySelector('[data-breakin-line]').textContent = t('The 3D house could not load on this device. Try again, or scroll down.', 'La casa in 3D non si è caricata su questo dispositivo. Riprova, oppure scorri in basso.');
  }
});

// Movimento leggero: ciò che sta sotto lo schermo entra mentre si scorre. Chi ha chiesto meno animazioni non vede nulla di tutto questo.
if ('IntersectionObserver' in window && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
  const countUp = (el) => {
    const end = Number(el.textContent);
    if (!Number.isInteger(end)) return;
    const start = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - start) / 1100);
      el.textContent = String(Math.round(end * (1 - (1 - p) ** 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  const seen = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target, boundingClientRect } of entries) {
      if (!isIntersecting && boundingClientRect.top > 0) continue;
      seen.unobserve(target);
      target.classList.add('in');
      target.querySelectorAll('.text-emerald-700.text-5xl').forEach(countUp);
      setTimeout(() => { target.classList.remove('rv'); target.style.transitionDelay = ''; }, 1200);
    }
  }, { rootMargin: '0px 0px -8% 0px' });
  document.querySelectorAll('main section h2, main section .grid > div, main section img[loading="lazy"], main pre').forEach((el) => {
    if (el.closest('.hero-grid') || el.parentElement.closest('.rv')) return;
    if (el.getBoundingClientRect().top < innerHeight) return;
    el.classList.add('rv');
    const place = [...el.parentElement.children].indexOf(el);
    if (el.parentElement.classList.contains('grid')) el.style.transitionDelay = `${(place % 3) * 90}ms`;
    seen.observe(el);
  });
  document.querySelectorAll('main section .grid > .border.rounded-2xl, main section .grid > .border.rounded-xl').forEach((el) => el.classList.add('lift'));
  document.querySelectorAll('main [aria-hidden="true"].text-5xl').forEach((el) => { el.classList.add('wig'); seen.observe(el); });
}
