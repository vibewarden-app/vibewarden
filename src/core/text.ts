/** Restituisce una funzione che converte una posizione nel testo nel numero di riga (da 1). */
export function makeLineLocator(text: string): (index: number) => number {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** Codice JS/TS senza commenti, con le stesse righe: un "// TODO: add auth" non è un controllo di accesso. */
export function stripJsComments(code: string): string {
  let out = '';
  let last = 0;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(code); m; m = TOKEN.exec(code)) {
    const start = m.index;
    const token = m[0];
    let end: number;
    if (token === '//' || token === '/*') {
      // "https://..." fuori da una stringa (testo JSX) non è un commento.
      if (token === '//' && code[start - 1] === ':') continue;
      end = token === '//' ? code.indexOf('\n', start) : code.indexOf('*/', start + 2);
      end = end === -1 ? code.length : token === '//' ? end : end + 2;
      out += code.slice(last, start) + code.slice(start, end).replace(/[^\n]/g, ' ');
      last = end;
    } else {
      end = endOfString(code, start, token);
    }
    TOKEN.lastIndex = end;
  }
  return out + code.slice(last);
}

const TOKEN = /\/\/|\/\*|["'`]/g;

/** La posizione dopo la stringa. Virgolette non chiuse sulla riga (un apostrofo nel testo) si saltano. */
function endOfString(code: string, start: number, quote: string): number {
  for (let i = start + 1; i < code.length; i++) {
    const ch = code[i];
    if (ch === '\\') i++;
    else if (ch === quote) return i + 1;
    else if (ch === '\n' && quote !== '`') return start + 1;
  }
  // Nessuna chiusura fino in fondo: il resto si legge come codice, una volta sola.
  return quote === '`' ? code.length : start + 1;
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
