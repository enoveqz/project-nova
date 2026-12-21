// E2E for chat-first NOVA: skills (/recherche, /text), delegate to subagents,
// copy / regenerate / edit in the chat. Fake Ollama + fake search page.
// Run: npm run build && xvfb-run -a node tests/e2e/subagents.mjs /tmp/e2e-sub
import { _electron as electron } from 'playwright-core';
import http from 'node:http';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? '/tmp/e2e-sub';
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), 'nova-sub-home-'));
const log = (...a) => console.log('[sub]', ...a);
let failures = 0;
const check = (name, cond, extra = '') => {
  if (!cond) failures++;
  log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
};

const searches = [];
const search = http.createServer((req, res) => {
  searches.push(new URL(req.url, 'http://x').searchParams.get('q'));
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<html><body><div class="result"><h2><a class="result__a" href="https://example.org/trends">Trends 2027</a></h2><div class="result__snippet">Ruhige Farben und große Typo.</div></div></body></html>`);
});
await new Promise((r) => search.listen(0, '127.0.0.1', r));
const searchUrl = `http://127.0.0.1:${search.address().port}/html/`;

const block = (o) => '```nova\n' + JSON.stringify(o) + '\n```';
const seen = [];
let regen = 0;
const reply = (body) => {
  const sys = body.messages[0].content;
  const last = body.messages.at(-1).content;
  if (sys.startsWith('Du bist der Recherche-Agent')) {
    if (last.startsWith('ERGEBNISSE')) return 'Kurz: ruhige Farben, große Typo.\n\n## Erkenntnisse\n- Große Typo\n\nQuellen:\n- Trends 2027 – https://example.org/trends';
    return block({ actions: [{ tool: 'web_search', args: { query: 'Designtrends 2027' } }] });
  }
  if (sys.startsWith('Du bist der Text-Agent')) return 'Headline: Licht für Ideen.';
  if (last.startsWith('ERGEBNISSE') && last.includes('delegate')) return 'Vom Text-Agenten: „Licht für Ideen.“';
  if (last.includes('Headline für Nova Labs')) return block({ actions: [{ tool: 'delegate', args: { agent: 'writer', task: 'Schreib eine Headline für Nova Labs' } }] });
  if (last.includes('Erzähl was')) return `Antwort Nummer ${++regen}.`;
  return 'Okay.';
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
check('starts as a chat, studio closed', (await w.locator('[data-testid=canvas]').count()) === 0);

const idle = () => w.waitForFunction(() => !document.querySelector('.send-btn.stop'), null, { timeout: 30000 });
async function ask(text) {
  const before = seen.length;
  await w.fill('.ai-input textarea', text);
  await w.press('.ai-input textarea', 'Enter');
  await w.waitForTimeout(200);
  await idle();
  await w.waitForTimeout(300);
  return seen.slice(before);
}
const lastAnswer = () => w.locator('.msg.assistant').last().innerText();

// 1. Skill menu
await w.fill('.ai-input textarea', '/');
const menu = await w.locator('.skill-menu button').allInnerTexts();
check('typing "/" lists the skills', menu.length >= 4 && menu.some((t) => t.includes('/recherche')), menu.length);
await w.fill('.ai-input textarea', '/rech');
await w.press('.ai-input textarea', 'Tab');
check('Tab completes the skill', (await w.inputValue('.ai-input textarea')) === '/recherche ');
await w.screenshot({ path: `${out}/skill-menu.png` });

// 2. Deep research
let calls = await ask('/recherche Designtrends 2027');
check('research runs the research agent with tools', calls.length === 2 && calls[0].messages[0].content.startsWith('Du bist der Recherche-Agent'), `calls=${calls.length}`);
check('research searched the web', searches.includes('Designtrends 2027'), searches.join('|'));
check('search results reach the agent', calls[1]?.messages.at(-1).content.includes('example.org/trends'));
const report = await lastAnswer();
check('report with sources is shown', report.includes('Quellen') && report.includes('example.org/trends'), report.slice(0, 80));

// 3. Main agent delegates to the writer
calls = await ask('Schreib mir eine Headline für Nova Labs');
const sysOf = calls.map((c) => c.messages[0].content.slice(0, 26));
check('main → writer subagent → main', calls.length === 3 && sysOf[1].startsWith('Du bist der Text-Agent'), sysOf.join(' | '));
check('subagent answer reaches the main agent', calls[2]?.messages.at(-1).content.includes('Licht für Ideen'));
check('final answer shown', (await lastAnswer()).includes('Licht für Ideen'));
check('main prompt offers delegate', calls[0].messages[0].content.includes('delegate(agent, task)'));

// 4. Regenerate
await ask('Erzähl was');
const n = await w.locator('.msg').count();
check('first answer', (await lastAnswer()).includes('Nummer 1'));
await w.locator('.msg.assistant').last().hover();
await w.locator('.msg.assistant').last().locator('button[aria-label="Neu antworten"]').click();
await w.waitForTimeout(200);
await idle();
await w.waitForTimeout(300);
check('regenerate replaces the answer', (await lastAnswer()).includes('Nummer 2') && (await w.locator('.msg').count()) === n, `msgs ${n} → ${await w.locator('.msg').count()}`);
const hist = seen.at(-1).messages.filter((m) => m.role === 'user' && m.content.includes('Erzähl was')).length;
check('regenerate rewinds the model history', hist === 1, `user turns with the question: ${hist}`);

// 5. Edit the last user message
await w.locator('.msg.user').last().hover();
await w.locator('.msg.user').last().locator('button[aria-label="Nachricht bearbeiten"]').click();
await w.fill('.msg-edit textarea', 'Erzähl was anderes');
await w.press('.msg-edit textarea', 'Enter');
await w.waitForTimeout(200);
await idle();
await w.waitForTimeout(300);
check('edited message replaces the old one', (await w.locator('.msg.user').last().innerText()).includes('Erzähl was anderes') && (await w.locator('.msg').count()) === n);

// 6. Copy
await w.locator('.msg.assistant').last().hover();
await w.locator('.msg.assistant').last().locator('button[aria-label="Antwort kopieren"]').click();
await w.waitForTimeout(200);
const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
check('copy puts the answer on the clipboard', clip.includes('Nummer 3'), clip);

check('chat never opened the studio', (await w.locator('[data-testid=canvas]').count()) === 0);
await w.screenshot({ path: `${out}/chat.png` });
check('no page errors', !errors.length, errors.join(' | '));
log(failures ? `${failures} FAILED` : 'ALL PASSED');
await app.close();
search.close();
ollama.close();
process.exit(failures ? 1 : 0);
