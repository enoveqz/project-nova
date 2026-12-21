// E2E: MCP import from Claude Desktop, connect, tool call, docked chat screenshot.
import { _electron as electron } from 'playwright-core';
const out = process.argv[2] ?? '/tmp/e2e-mcp';
const app = await electron.launch({ args: ['.', '--no-sandbox'], env: { ...process.env, NOVA_E2E: '1', HOME: process.env.FAKE_HOME ?? process.env.HOME } });
const w = await app.firstWindow();
await w.waitForTimeout(2500);
const imp = await w.evaluate(() => window.nova.mcpImportClaude());
console.log('[mcp] imported:', imp.added, 'skipped:', imp.skipped);
let st = await w.evaluate(() => window.nova.mcpSet('Echo', { enabled: true }));
console.log('[mcp] status:', st.map((s) => `${s.name}=${s.status} tools=${s.tools.map((t) => t.name + '(' + t.params + ')')}`).join(' | '), st.find((s) => s.error)?.error ?? '');
const denied = await w.evaluate(() => window.nova.mcpCall('Nope', 'x', {}).then(() => 'called', (e) => e.message));
console.log('[mcp] unknown server:', denied.replace(/^.*Error: /, ''));
await w.evaluate(() => window.nova.mcpSet('Echo', { autoApprove: true }));
const r = await w.evaluate(() => window.nova.mcpCall('Echo', 'scene_info', { detail: 'test' }));
console.log('[mcp] call result:', r);
await w.screenshot({ path: `${out}/docked-chat.png` });
await app.close();

// ---- Full chat flow against a fake Ollama: chat answer, set_ui, remember, MCP call chained ----
import http from 'node:http';
const replies = [
  'Klar! Ich ändere die Akzentfarbe, merke mir deinen Stil und schaue in deine Szene.\n```nova\n{"actions":[{"tool":"set_ui","args":{"accent":"#ff6a00"}},{"tool":"remember","args":{"note":"Mag Orange als Akzent"}},{"tool":"mcp.Echo.scene_info","args":{}}]}\n```',
  '**Erledigt.** In deiner Szene sind:\n- Cube\n- Camera\n- Light\n\nDie Akzentfarbe ist jetzt `#ff6a00`.',
];
let n = 0;
const seen = [];
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b' }] }));
    seen.push(JSON.parse(body));
    const text = replies[Math.min(n++, replies.length - 1)];
    res.write(JSON.stringify({ message: { content: text }, done: false }) + '\n');
    res.end(JSON.stringify({ done: true }) + '\n');
  });
});
await new Promise((r) => srv.listen(11434, '127.0.0.1', r));
const app2 = await electron.launch({ args: ['.', '--no-sandbox'], env: { ...process.env, NOVA_E2E: '1', HOME: process.env.FAKE_HOME ?? process.env.HOME } });
const w2 = await app2.firstWindow();
await w2.waitForTimeout(4000);
await w2.fill('.ai-input textarea', 'Mach die App orange und sag mir, was in meiner Blender-Szene ist.');
await w2.press('.ai-input textarea', 'Enter');
await w2.waitForFunction(() => !document.querySelector('.send-btn.stop') && document.querySelectorAll('.msg.assistant').length >= 2, null, { timeout: 30000 });
await w2.waitForTimeout(500);
const accent = await w2.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
const memory = await w2.evaluate(() => window.nova.profileGet().then((r) => r.profile.stylePreferences.join('; ')));
console.log('[chat] model calls:', n, '| think flag:', seen[0]?.think, '| accent:', accent, '| memory:', memory);
console.log('[chat] second call saw MCP output:', seen[1]?.messages.at(-1).content.includes('Szene: Cube'));
console.log('[chat] system prompt lists MCP tool:', seen[0]?.messages[0].content.includes('mcp.Echo.scene_info'));
console.log('[chat] markdown list items:', await w2.evaluate(() => document.querySelectorAll('.md li').length));
await w2.screenshot({ path: `${out}/chat-flow.png` });
await app2.close();
srv.close();
