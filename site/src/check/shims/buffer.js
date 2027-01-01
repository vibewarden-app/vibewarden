// La parte di Buffer che serve allo scanner, per il browser.
const decoders = { utf8: new TextDecoder('utf-8'), utf16le: new TextDecoder('utf-16le') };

export class Buffer extends Uint8Array {
  static from(value, encoding = 'utf8') {
    if (typeof value !== 'string') return new Buffer(value);
    if (encoding === 'base64' || encoding === 'base64url') {
      const text = atob(value.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, ''));
      return new Buffer(Uint8Array.from(text, (c) => c.charCodeAt(0)));
    }
    return new Buffer(new TextEncoder().encode(value));
  }
  swap16() {
    for (let i = 0; i + 1 < this.length; i += 2) [this[i], this[i + 1]] = [this[i + 1], this[i]];
    return this;
  }
  toString(encoding = 'utf8', start = 0, end = this.length) {
    const part = start === 0 && end === this.length ? this : this.subarray(start, end);
    if (encoding === 'base64') {
      let s = '';
      for (const b of part) s += String.fromCharCode(b);
      return btoa(s);
    }
    return (decoders[encoding] ?? decoders.utf8).decode(part);
  }
}
