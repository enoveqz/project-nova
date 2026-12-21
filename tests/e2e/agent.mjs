// E2E for the NOVA 2 agent: chat-first, web_search chained through a locally
// served fake search page (NOVA_SEARCH_URL), status quo diff of hand edits,
// self-improving profile (update_profile + undo, params reach Ollama),
// Mega-Prompt reminder and the web_fetch private-address block.
// Run: npm run build && xvfb-run -a node tests/e2e/agent.mjs /tmp/e2e-ai
import { _electron as electron } from 'playwright-core';
import http from 'node:http';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? '/tmp/e2e-ai';
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), 'nova-agent-home-'));
const log = (...a) => console.log('[agent]', ...a);
let failures = 0;
const check = (name, cond, extra = '') => {
  if (!cond) failures++;
  log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
};

// ---- Fake DuckDuckGo HTML endpoint ----
const searches = [];
const search = http.createServer((req, res) => {
  const q = new URL(req.url, 'http://x').searchParams.get('q');
  searches.push(q);
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<html><body>
    <div class="result"><h2><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Feins&amp;rut=1">Fake Treffer Eins</a></h2>
    <a class="result__snippet" href="#">Ollama bringt <b>neue Modelle</b>.</a></div>
    <div class="result"><h2><a class="result__a" href="https://example.org/zwei">Fake Treffer Zwei</a></h2><div class="result__snippet">Noch ein Auszug.</div></div>
  </body></html>`);
});
await new Promise((r) => search.listen(0, '127.0.0.1', r));
const searchUrl = `http://127.0.0.1:${search.address().port}/html/`;

// ---- Fake Ollama: replies depend on the last user message ----
const block = (o) => '```nova\n' + JSON.stringify(o) + '\n```';
const seen = [];
const reply = (body) => {
  const last = body.messages.at(-1).content;
  if (last.startsWith('ERGEBNISSE')) {
    if (last.includes('web_search')) return 'Laut Suche bringt Ollama neue Modelle ([Quelle](https://example.org/eins)).';
    if (last.includes('update_profile')) return 'Erledigt: Ich antworte jetzt noch knapper.';
    return 'Fertig.';
  }
  if (last.includes('Such im Web')) return 'Ich suche kurz.\n' + block({ actions: [{ tool: 'web_search', args: { query: 'Ollama Neuigkeiten' } }] });
  if (last.includes('Optimier dich')) return block({ actions: [{ tool: 'update_profile', args: { patch: { rules: ['Antworte in höchstens zwei Sätzen.'], model: { temperature: 0.6 } }, reason: 'Nutzer will knappere Antworten' } }] });
  if (/mega/i.test(last)) return '## Rolle\nDu bist Senior Webdesigner.\n## Ziel\nEin Portfolio.\n## Kontext\n…\n## Anforderungen\n- …\n## Stil\n…\n## Einschränkungen\n…\n## Ausgabeformat\n…\n## Qualitätskriterien\n…\n## Beispiele\n…';
  return 'Alles klar, ich arbeite mit deinem Stand weiter.';
};
const ollama = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b' }] }));
    const j = JSON.parse(body);
    seen.push(j);
    res.write(JSON.stringify({ message: { content: reply(j) }, done: false }) + '\n');
    res.end(JSON.stringify({ done: true }) + '\n');
  });
});
await new Promise((r, j) => ollama.once('error', j).listen(11434, '127.0.0.1', r));

const app = await electron.launch({ args: ['.', '--no-sandbox'], env: { ...process.env, NOVA_E2E: '1', HOME: home, NOVA_SEARCH_URL: searchUrl } });
const w = await app.firstWindow();
const errors = [];
w.on('pageerror', (e) => errors.push(String(e)));
await w.waitForSelector('.ai-input textarea', { timeout: 20000 });
await w.waitForTimeout(1500);

const lastUser = (i) => seen[i]?.messages.filter((m) => m.role === 'user').at(-1)?.content ?? '';
async function ask(text) {
  const before = seen.length;
  const n = await w.locator('.msg.assistant').count();
  await w.fill('.ai-input textarea', text);
  await w.press('.ai-input textarea', 'Enter');
  await w.waitForFunction((n) => !document.querySelector('.send-btn.stop') && document.querySelectorAll('.msg.assistant').length > n, n, { timeout: 30000 });
  await w.waitForTimeout(300);
  return seen.slice(before);
}

// 1. web_search → results reach the second request
let calls = await ask('Was ist neu bei Ollama? Such im Web.');
check('web_search chains a second round', calls.length === 2, `calls=${calls.length}`);
check('search server got the query', searches[0] === 'Ollama Neuigkeiten', searches[0]);
const second = calls[1]?.messages.at(-1).content ?? '';
check('second request contains the search results', second.includes('Fake Treffer Eins') && second.includes('https://example.org/eins') && second.includes('Fake Treffer Zwei'));
const sys = calls[0]?.messages[0].content ?? '';
check('system prompt: short answers + no offers + web tools', /KURZ UND KNAPP/.test(sys) && /NIE mit Angeboten/.test(sys) && sys.includes('web_search(query)'));
check('default model params reach Ollama', calls[0]?.options?.temperature === 0.4 && calls[0]?.options?.num_ctx === 16384 && calls[0]?.think === false, JSON.stringify({ o: calls[0]?.options, t: calls[0]?.think }));
const activity = await w.locator('.agent-activity.done').last().innerText();
check('chat shows compact tool activity', activity.includes('Ollama Neuigkeiten') && activity.includes('2 Treffer'), activity.trim());

// 2. Hand edit → next turn carries the diff
await w.evaluate(() => window.__novaTest.runActions([{ tool: 'create_rectangle', args: { name: 'Handgemacht', x: 40, y: 40, width: 120, height: 80, fill: '#222222' } }]));
calls = await ask('Weiter so.');
const turn = lastUser(seen.indexOf(calls[0]));
check('user turn lists hand edits', turn.includes('ÄNDERUNGEN DES NUTZERS SEIT DEINER LETZTEN ANTWORT') && turn.includes('"Handgemacht"'));
calls = await ask('Und jetzt?');
check('no diff when nothing changed', !lastUser(seen.indexOf(calls[0])).includes('ÄNDERUNGEN DES NUTZERS'));

// 3. Self-improvement through update_profile, then undo
calls = await ask('Optimier dich: antworte noch knapper.');
let prof = await w.evaluate(() => window.nova.profileGet());
check('update_profile saved the profile', prof.profile.model.temperature === 0.6 && prof.profile.rules[0] === 'Antworte in höchstens zwei Sätzen.' && prof.versions >= 1, JSON.stringify(prof.profile.model));
check('new params reach Ollama in the next round', calls[1]?.options?.temperature === 0.6, String(calls[1]?.options?.temperature));
check('rules land in the system prompt', calls[1]?.messages[0].content.includes('Antworte in höchstens zwei Sätzen.'));
const bad = await w.evaluate(() => window.nova.profileSet({ persona: 1 }).then(() => 'saved', (e) => e.message));
check('main process rejects invalid profiles', /Ungültiges Profil/.test(bad), bad.replace(/^.*Error: /, ''));
await w.evaluate(() => window.nova.profileUndo());
prof = await w.evaluate(() => window.nova.profileGet());
check('undo restores the previous profile', prof.profile.model.temperature === 0.4);

// 4. Mega-Prompt reminder
calls = await ask('Mach mir einen Mega-Prompt für eine Portfolio-Website.');
check('mega prompt reminder appended', lastUser(seen.indexOf(calls[0])).includes('HINWEIS: Schreibe jetzt einen ausführlichen Mega-Prompt'));
check('mega prompt rendered as markdown', (await w.locator('.msg.assistant').last().locator('h1,h2,h3,h4').count()) >= 5);

// 5. Limits of the internet tools
const blocked = await w.evaluate((u) => window.nova.webFetch(u).then(() => 'fetched', (e) => e.message), searchUrl);
check('web_fetch blocks local addresses', /gesperrt/.test(blocked), blocked.replace(/^.*Error: /, ''));
const scheme = await w.evaluate(() => window.nova.webFetch('file:///etc/passwd').then(() => 'fetched', (e) => e.message));
check('web_fetch blocks non-http schemes', /http/.test(scheme));
await w.evaluate(async () => {
  const { profile } = await window.nova.profileGet();
  await window.nova.profileSet({ ...profile, tools: { ...profile.tools, web: false } });
});
const off = await w.evaluate(() => window.nova.webSearch('x').then(() => 'searched', (e) => e.message));
check('internet switch is enforced in the main process', /ausgeschaltet/.test(off));

await w.screenshot({ path: `${out}/agent-chat.png` });

// 6. Settings: profile JSON editor, validation message, internet switch
const gear = w.locator('button[title^="Einstellungen"]').first();
if (await gear.count()) {
  await gear.click();
  const ta = w.locator('textarea[aria-label="Agenten-Profil (JSON)"]');
  await ta.waitFor({ timeout: 5000 });
  check('settings show the profile with internet off', (await ta.inputValue()).includes('"web": false'));
  await ta.fill('{"persona": 5}');
  check('settings validate the JSON', (await w.locator('.modal .error-text').first().innerText()).length > 0);
  await ta.scrollIntoViewIfNeeded();
  await w.screenshot({ path: `${out}/agent-settings.png` });
} else log('SKIP settings (no settings button found)');
check('no page errors', !errors.length, errors.join(' | '));
await app.close();
ollama.close();
search.close();
log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
