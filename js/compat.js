// Rustines pour navigateurs un peu anciens (Safari / iPhone, vieux Chrome).
// Utilisées dans la page ET dans le « worker » du lecteur PDF (voir pdf.js).
export function installerCompat(g = globalThis) {
  if (!g.Promise.withResolvers) {
    g.Promise.withResolvers = function withResolvers() {
      let resolve; let reject;
      const promise = new this((a, b) => { resolve = a; reject = b; });
      return { promise, resolve, reject };
    };
  }
  // Safari : un ReadableStream ne se parcourt pas avec « for await » (erreur « is not async iterable »).
  if (typeof g.ReadableStream !== 'undefined' && !g.ReadableStream.prototype[Symbol.asyncIterator]) {
    const iter = async function* values() {
      const reader = this.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          yield value;
        }
      } finally { reader.releaseLock(); }
    };
    g.ReadableStream.prototype[Symbol.asyncIterator] = iter;
    if (!g.ReadableStream.prototype.values) g.ReadableStream.prototype.values = iter;
  }
  // Chrome < 98
  if (typeof g.structuredClone !== 'function') {
    g.structuredClone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  }
  // Chrome < 92
  if (!Array.prototype.at) {
    Object.defineProperty(Array.prototype, 'at', { configurable: true, writable: true, value(i) { i = Math.trunc(i) || 0; return this[i < 0 ? this.length + i : i]; } });
  }
  // Safari < 18, Chrome < 126
  if (g.URL && !g.URL.parse) {
    g.URL.parse = function parse(u, base) { try { return new g.URL(u, base); } catch { return null; } };
  }
  if (g.URL && !g.URL.canParse) {
    g.URL.canParse = function canParse(u, base) { try { new g.URL(u, base); return true; } catch { return false; } };
  }
}
installerCompat();
