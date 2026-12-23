import { writeFileSync } from 'node:fs';

/**
 * Badge SVG con il punteggio, da mettere nel README («![VibeWarden](vibewarden-badge.svg)»).
 * Lo genera chi esegue la scansione: dice il punteggio di quel giorno, non è una certificazione.
 */
export function renderBadge(score: number, date: Date): string {
  const color = score >= 80 ? '#0F8A5C' : score >= 50 ? '#C98A06' : '#D93A44';
  const right = `${score}/100 · ${date.toISOString().slice(0, 10)}`;
  const leftW = 92;
  const rightW = Math.round(right.length * 6.6 + 16);
  const w = leftW + rightW;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="VibeWarden: ${right}">
<title>VibeWarden: ${right}</title>
<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#fff" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>
<clipPath id="r"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath>
<g clip-path="url(#r)"><rect width="${leftW}" height="20" fill="#0F5C41"/><rect x="${leftW}" width="${rightW}" height="20" fill="${color}"/><rect width="${w}" height="20" fill="url(#s)"/></g>
<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
<text x="${leftW / 2 + 6}" y="14">VibeWarden</text>
<path d="M9 4.5l4.5 1.6v3.3c0 2.9-1.9 5-4.5 6-2.6-1-4.5-3.1-4.5-6V6.1z" fill="#fff"/>
<text x="${leftW + rightW / 2}" y="14">${right}</text>
</g>
</svg>
`;
}

export function writeBadge(file: string, svg: string): void {
  writeFileSync(file, svg, 'utf8');
}
