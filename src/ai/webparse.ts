// Pure helpers for the read-only internet tools (used by electron/web.ts).
// String parsing only, no DOM: runs in the Electron main process and in tests.

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", '#x2F': '/' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+|#39|#x27|#x2F);/g, (m, e: string) => {
    if (ENTITIES[e] !== undefined) return ENTITIES[e];
    if (e.startsWith('#x')) return safeChar(parseInt(e.slice(2), 16), m);
    if (e.startsWith('#')) return safeChar(parseInt(e.slice(1), 10), m);
    return m;
  });
}

function safeChar(code: number, fallback: string) {
  try {
    return Number.isFinite(code) ? String.fromCodePoint(code) : fallback;
  } catch {
    return fallback;
  }
}

const stripTags = (s: string) => decodeEntities(s.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

/** DuckDuckGo wraps result links in a redirect (…/l/?uddg=<encoded url>). */
function resolveDdgHref(href: string): string | null {
  const h = decodeEntities(href);
  const m = h.match(/[?&]uddg=([^&]+)/);
  let url = m ? safeDecode(m[1]) : h;
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^https?:\/\//i.test(url)) return null;
  // Ads go through duckduckgo.com/y.js.
  if (/^https?:\/\/(www\.)?duckduckgo\.com\/y\.js/i.test(url)) return null;
  return url;
}

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Parses the DuckDuckGo HTML endpoint (html.duckduckgo.com/html/). */
export function parseDuckDuckGo(html: string, limit = 6): SearchResult[] {
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  // Each result: <a … class="result__a" href="…">Title</a> … <a class="result__snippet" …>Snippet</a>
  const parts = html.split(/<a\b(?=[^>]*class="[^"]*\bresult__a\b)/i).slice(1);
  for (const part of parts) {
    if (out.length >= limit) break;
    const href = part.match(/href="([^"]*)"/i)?.[1];
    const title = stripTags(part.slice(part.indexOf('>') + 1, part.search(/<\/a>/i)));
    const url = href ? resolveDdgHref(href) : null;
    if (!url || !title || seen.has(url)) continue;
    const sn = part.match(/class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td|span)>/i);
    seen.add(url);
    out.push({ title: title.slice(0, 200), url, snippet: sn ? stripTags(sn[1]).slice(0, 300) : '' });
  }
  return out;
}

/** Reduces an HTML page to readable text: no scripts, styles or tags. */
export function htmlToText(html: string, maxChars = 6000): { title: string; text: string } {
  const title = stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').slice(0, 200);
  let s = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/header|\/footer)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s)
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text: s.length > maxChars ? s.slice(0, maxChars) + ' …' : s };
}

/** True for loopback, private, link-local and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  const a = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (a === 'localhost' || a.endsWith('.localhost') || a === '::' || a === '::1' || a === '0.0.0.0') return true;
  const v4 = a.replace(/^::ffff:/, '');
  const m = v4.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [o1, o2] = [Number(m[1]), Number(m[2])];
    return (
      o1 === 0 || o1 === 10 || o1 === 127 || (o1 === 169 && o2 === 254) || (o1 === 172 && o2 >= 16 && o2 <= 31) ||
      (o1 === 192 && o2 === 168) || (o1 === 100 && o2 >= 64 && o2 <= 127) || o1 >= 224
    );
  }
  if (a.includes(':')) return /^(fc|fd|fe8|fe9|fea|feb)/.test(a) || a.startsWith('::ffff:');
  return false;
}

/** Validates a URL for web_fetch (scheme and literal host only; DNS is checked by the caller). */
export function checkFetchUrl(raw: string): { ok: true; url: URL } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(String(raw).trim());
  } catch {
    return { ok: false, error: 'Ungültige URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, error: 'Nur http(s)-Adressen sind erlaubt' };
  if (url.username || url.password) return { ok: false, error: 'URLs mit Zugangsdaten sind nicht erlaubt' };
  if (isPrivateAddress(url.hostname)) return { ok: false, error: 'Lokale oder private Adressen sind gesperrt' };
  return { ok: true, url };
}

export function formatSearchResults(query: string, results: SearchResult[]): string {
  if (!results.length) return `Keine Treffer für „${query}“.`;
  return results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${r.snippet}` : ''}`).join('\n');
}
