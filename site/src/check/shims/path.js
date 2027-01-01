// node:path in versione POSIX, solo le funzioni usate dallo scanner.
function normalize(p) {
  const out = [];
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && out.length && out.at(-1) !== '..') out.pop();
    else out.push(part);
  }
  return `${p.startsWith('/') ? '/' : ''}${out.join('/')}` || (p.startsWith('/') ? '/' : '.');
}
const join = (...parts) => normalize(parts.filter(Boolean).join('/'));
const resolve = (...parts) => parts.reduce((a, p) => (p.startsWith('/') ? normalize(p) : join(a, p)), '/');
const basename = (p) => p.replace(/\/+$/, '').split('/').pop() ?? '';
const dirname = (p) => {
  const i = p.replace(/\/+$/, '').lastIndexOf('/');
  return i === -1 ? '.' : i === 0 ? '/' : p.slice(0, i);
};
const extname = (p) => /[^/.](\.[^./]*)$/.exec(p)?.[1] ?? '';
const relative = (from, to) => (to === from ? '' : to.startsWith(`${from}/`) ? to.slice(from.length + 1) : to);
const path = { sep: '/', join, resolve, basename, dirname, extname, relative, normalize, isAbsolute: (p) => p.startsWith('/') };
path.posix = path;
export default path;
