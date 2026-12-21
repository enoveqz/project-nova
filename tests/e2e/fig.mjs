// E2E: .fig import through FigCraft. Every page becomes its own chat in a new project.
// Needs figcraft-cli: FIGCRAFT_CLI=/path/to/figcraft-cli node tests/e2e/fig.mjs <outdir>
import { _electron as electron } from 'playwright-core';
import { resolve } from 'node:path';
const out = process.argv[2] ?? '/tmp/e2e-fig';
const file = resolve('tests/fixtures/demo.fig');
const app = await electron.launch({ args: ['.', '--no-sandbox'], env: { ...process.env, NOVA_E2E: '1' } });
const w = await app.firstWindow();
const errors = [];
w.on('pageerror', (e) => errors.push(e.message));
await w.waitForTimeout(2500);
const st = await w.evaluate(() => window.nova.figStatus());
console.log('[fig] status:', st.installed, st.version);
await w.evaluate((f) => window.__novaTest.importFig(f), file);
await w.waitForTimeout(800);
const lib = await w.evaluate(() => window.__novaTest.library());
const proj = lib.projects.find((p) => p.name === 'demo');
const chats = lib.chats.filter((c) => c.projectId === proj?.id).map((c) => c.title);
console.log('[fig] project:', proj?.name, '| chats:', chats.join(', '));
const page = await w.evaluate(() => {
  const d = window.__nova.getState().doc;
  const p = d.pages[0];
  return { page: p.name, roots: p.rootIds.map((id) => `${p.nodes[id].type}:${p.nodes[id].name}@${Math.round(p.nodes[id].x)},${Math.round(p.nodes[id].y)}`), nodes: Object.keys(p.nodes).length };
});
console.log('[fig] active doc:', JSON.stringify(page));
await w.evaluate(() => window.__novaTest.zoomToFit());
await w.waitForTimeout(500);
await w.screenshot({ path: `${out}/fig-import.png` });
const toast = await w.evaluate(() => window.__nova.getState().toast?.text);
console.log('[fig] toast:', toast);
console.log('[fig] page errors:', errors.length ? errors : 'none');
const ok = chats.length === 2 && page.roots.length >= 2 && !errors.length;
console.log(ok ? '[fig] PASSED' : '[fig] FAILED');
await app.close();
process.exit(ok ? 0 : 1);
