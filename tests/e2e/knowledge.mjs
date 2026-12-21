// E2E: knowledge library (bundled NOVA docs) is searched before an answer; the profile's "about" reaches the model;
// a plain question never changes the canvas, even if the model writes actions.
import { _electron as electron } from 'playwright-core';
import http from 'node:http';
const out = process.argv[2] ?? '/tmp/e2e-kb';
const replies = ['Über *Datei → Figma-Datei (.fig) importieren*. Jede Seite wird ein eigener Chat.\n```nova\n{"actions":[{"tool":"create_text","args":{"x":0,"y":0,"text":"Ungefragt"}}]}\n```'];
const seen = [];
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b' }] }));
    seen.push(JSON.parse(body));
    res.write(JSON.stringify({ message: { content: replies[0] }, done: false }) + '\n');
    res.end(JSON.stringify({ done: true }) + '\n');
  });
});
await new Promise((r) => srv.listen(11434, '127.0.0.1', r));
const app = await electron.launch({ args: ['.', '--no-sandbox'], env: { ...process.env, NOVA_E2E: '1' } });
const w = await app.firstWindow();
const errors = [];
w.on('pageerror', (e) => errors.push(e.message));
await w.waitForTimeout(3500);
const st = await w.evaluate(() => window.nova.knowledgeStatus());
console.log('[kb] sources:', st.map((s) => `${s.name} (${s.files} Dateien, ${s.chunks} Abschnitte)`).join(', '));
const hits = await w.evaluate(() => window.nova.knowledgeSearch('fig Datei importieren', 2));
console.log('[kb] search:', hits.map((h) => `${h.sourceName}/${h.file}`).join(', '));
const before = await w.evaluate(() => Object.keys(window.__nova.getState().doc.pages[0].nodes).length);
await w.fill('.ai-input textarea', 'Wie importiere ich eine fig Datei?');
await w.press('.ai-input textarea', 'Enter');
await w.waitForFunction(() => !document.querySelector('.send-btn.stop') && document.querySelectorAll('.msg.assistant').length >= 1, null, { timeout: 30000 });
await w.waitForTimeout(500);
const after = await w.evaluate(() => Object.keys(window.__nova.getState().doc.pages[0].nodes).length);
const sys = seen[0]?.messages[0].content ?? '';
const user = seen[0]?.messages.at(-1).content ?? '';
const checks = {
  builtinDocs: st.some((s) => s.kind === 'builtin' && s.chunks > 10),
  searchHit: hits.length > 0,
  knowledgeInTurn: user.includes('WISSEN AUS DER BIBLIOTHEK'),
  aboutInSystem: sys.includes('ÜBER DEN NUTZER') && sys.includes('Kein Lila'),
  canvasUnchanged: before === after,
  modelCalls: seen.length === 1,
};
console.log('[kb] checks:', JSON.stringify(checks));
await w.screenshot({ path: `${out}/kb-chat.png` });
await w.evaluate(() => document.querySelector('[title="Einstellungen & KI-Modelle"]')?.click());
await w.waitForTimeout(600);
await w.evaluate(() => [...document.querySelectorAll('.section-title')].find((e) => e.textContent === 'Agenten-Profil')?.scrollIntoView());
await w.waitForTimeout(300);
await w.screenshot({ path: `${out}/kb-settings.png` });
console.log('[kb] page errors:', errors.length ? errors : 'none');
const ok = Object.values(checks).every(Boolean) && !errors.length;
console.log(ok ? '[kb] PASSED' : '[kb] FAILED');
await app.close();
srv.close();
process.exit(ok ? 0 : 1);
