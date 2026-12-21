// Read-only internet access for the assistant (Electron main process only).
//  - web:search  DuckDuckGo HTML endpoint, top results as {title,url,snippet}
//  - web:fetch   one public http(s) page as plain text (no scripts, capped)
// Limits: http(s) only, no localhost/private networks (checked after DNS and
// on every redirect), 15 s timeout, 2 MB download, ~6000 characters returned.
// Both handlers refuse to work when the user switched internet access off.

import type { IpcMain } from 'electron';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { checkFetchUrl, htmlToText, isPrivateAddress, parseDuckDuckGo, type SearchResult } from '../src/ai/webparse';

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_CHARS = 6000;
const MAX_REDIRECTS = 4;
const UA = 'Mozilla/5.0 (compatible; NOVA/0.1; +read-only)';

const searchBase = () => process.env.NOVA_SEARCH_URL || 'https://html.duckduckgo.com/html/';

async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < max) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, max);
  return buf.toString('utf8');
}

export async function webSearch(query: string): Promise<SearchResult[]> {
  const q = String(query ?? '').trim().slice(0, 300);
  if (!q) throw new Error('Leere Suchanfrage');
  const base = searchBase();
  const url = `${base}${base.includes('?') ? '&' : '?'}q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Websuche fehlgeschlagen: HTTP ${res.status}`);
  return parseDuckDuckGo(await readCapped(res, MAX_BYTES), 6);
}

async function assertPublicHost(host: string) {
  const h = host.replace(/^\[|\]$/g, '');
  if (isPrivateAddress(h)) throw new Error('Lokale oder private Adressen sind gesperrt');
  if (isIP(h)) return;
  const addrs = await lookup(h, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new Error('Lokale oder private Adressen sind gesperrt');
}

export async function webFetch(raw: string): Promise<{ url: string; title: string; text: string }> {
  let current = String(raw ?? '');
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const chk = checkFetchUrl(current);
    if (!chk.ok) throw new Error(chk.error);
    await assertPublicHost(chk.url.hostname);
    const res = await fetch(chk.url, {
      redirect: 'manual',
      headers: { 'user-agent': UA, accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, chk.url).toString();
      continue;
    }
    if (!res.ok) throw new Error(`Seite nicht lesbar: HTTP ${res.status}`);
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > MAX_BYTES * 4) throw new Error('Seite ist zu groß');
    const type = (res.headers.get('content-type') ?? '').toLowerCase();
    if (type && !/text\/|json|xml/.test(type)) throw new Error(`Kein Text (${type.split(';')[0]})`);
    const body = await readCapped(res, MAX_BYTES);
    if (/html|xml/.test(type) || /^\s*</.test(body)) {
      const { title, text } = htmlToText(body, MAX_CHARS);
      return { url: chk.url.toString(), title, text };
    }
    return { url: chk.url.toString(), title: '', text: body.length > MAX_CHARS ? body.slice(0, MAX_CHARS) + ' …' : body };
  }
  throw new Error('Zu viele Weiterleitungen');
}

/** Registers web:search and web:fetch. `allowed` reflects the user's internet switch. */
export function registerWebIpc(ipcMain: IpcMain, allowed: () => boolean) {
  const guard = () => {
    if (!allowed()) throw new Error('Internetzugriff ist in den Einstellungen ausgeschaltet.');
  };
  ipcMain.handle('web:search', async (_e, query: string) => {
    guard();
    return webSearch(query);
  });
  ipcMain.handle('web:fetch', async (_e, url: string) => {
    guard();
    return webFetch(url);
  });
}
