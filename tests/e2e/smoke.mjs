// End-to-end smoke test: launches the real Electron app, drives the UI and
// takes screenshots. Run: xvfb-run -a node tests/e2e/smoke.mjs [outDir]
import { _electron as electron } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const out = process.argv[2] ?? 'e2e-output';
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('[e2e]', ...a);
const errors = [];

const exe = process.env.NOVA_EXE;
const app = await electron.launch(exe ? { executablePath: exe, args: ['--no-sandbox'], env: { ...process.env, NOVA_E2E: '1' } } : { args: ['.', '--no-sandbox'], env: { ...process.env, NOVA_E2E: '1' } });
const win = await app.firstWindow();
win.on('pageerror', (e) => errors.push(String(e)));
win.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await win.setViewportSize?.({ width: 1600, height: 980 }).catch(() => {});
await win.waitForSelector('[data-testid=canvas]');
log('app started:', await win.title());
const shot = (n) => win.screenshot({ path: `${out}/${n}.png` });
const store = (fn) => win.evaluate(fn);

// Dismiss restore banner if present.
if (await win.locator('.restore-banner').count()) await win.click('.restore-banner >> text=Verwerfen');

await shot('01-empty');
// Draw with the chat collapsed (full-width canvas), as a designer would.
await store(() => window.__nova.getState().toggle('chatOpen'));
await win.waitForTimeout(200);
const canvas = win.locator('[data-testid=canvas]');
const box = await canvas.boundingBox();
const at = (x, y) => ({ x: box.x + x, y: box.y + y });

// Draw a frame, a rectangle, an ellipse, a star with the tools.
async function drag(tool, x1, y1, x2, y2) {
  await win.keyboard.press(tool);
  const a = at(x1, y1), b = at(x2, y2);
  await win.mouse.move(a.x, a.y);
  await win.mouse.down();
  await win.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await win.mouse.move(b.x, b.y, { steps: 4 });
  await win.mouse.up();
}
await drag('f', 80, 60, 760, 560);
await drag('r', 120, 120, 360, 260);
await drag('o', 420, 140, 560, 280);
await drag('s', 600, 300, 720, 420);
let count = await store(() => { const s = window.__nova.getState(); const p = s.doc.pages[0]; return Object.keys(p.nodes).length; });
log('nodes after drawing:', count);
if (count !== 4) throw new Error('expected 4 nodes, got ' + count);
const frameKids = await store(() => { const p = window.__nova.getState().doc.pages[0]; const f = Object.values(p.nodes).find((n) => n.type === 'frame'); return f.children.length; });
log('children auto-parented into frame:', frameKids);

// Text tool: click and type.
await win.keyboard.press('t');
const tp = at(130, 330);
await win.mouse.click(tp.x, tp.y);
await win.waitForSelector('.text-editor');
await win.waitForFunction(() => document.activeElement?.classList.contains('text-editor'), null, { timeout: 3000 }).catch(() => log('WARN: text editor not focused, active =', 'unknown'));
await win.keyboard.type('NOVA Studio');
await win.keyboard.press('Escape');
const text = await store(() => Object.values(window.__nova.getState().doc.pages[0].nodes).find((n) => n.type === 'text')?.text);
log('text node:', text);
if (text !== 'NOVA Studio') throw new Error('text editing failed: ' + text);

// Select the rectangle and move it with the mouse.
await win.keyboard.press('v');
const r0 = await store(() => { const n = Object.values(window.__nova.getState().doc.pages[0].nodes).find((n) => n.type === 'rect'); return { x: n.x, y: n.y }; });
const rc = at(240, 190);
await win.mouse.move(rc.x, rc.y);
await win.mouse.down();
await win.mouse.move(rc.x + 40, rc.y + 20, { steps: 6 });
await win.mouse.up();
const r1 = await store(() => { const n = Object.values(window.__nova.getState().doc.pages[0].nodes).find((n) => n.type === 'rect'); return { x: n.x, y: n.y }; });
log('rect moved from', r0, 'to', r1);
if (Math.abs(r1.x - r0.x) < 20) throw new Error('drag-move failed');

// Undo / redo via keyboard.
await win.keyboard.press('Control+z');
const r2 = await store(() => Object.values(window.__nova.getState().doc.pages[0].nodes).find((n) => n.type === 'rect').x);
await win.keyboard.press('Control+Shift+z');
const r3 = await store(() => Object.values(window.__nova.getState().doc.pages[0].nodes).find((n) => n.type === 'rect').x);
log('undo x:', r2, 'redo x:', r3);
if (r2 !== r0.x || r3 !== r1.x) throw new Error('undo/redo failed');

// Change fill via the properties panel hex field.
await win.locator('.right-panel .color-field .hex').first().fill('#ff3366');
await win.locator('.right-panel .color-field .hex').first().press('Enter');
const fill = await store(() => Object.values(window.__nova.getState().doc.pages[0].nodes).find((n) => n.type === 'rect').fill);
log('rect fill:', JSON.stringify(fill));

// Duplicate + group.
await win.keyboard.press('Control+d');
await win.keyboard.press('Shift+ArrowRight');
await shot('02-shapes');

// Run AI tool actions through the same executor the chat uses (no live model in CI).
const aiRes = await store(() => window.__novaTest.runActions([
  { tool: 'create_frame', ref: 'lp', args: { name: 'Landing Page', x: 900, y: 60, width: 720, height: 480, fill: '#0b0b12', radius: 12 } },
  { tool: 'create_text', args: { parentId: '$lp', x: 940, y: 120, text: 'Architektur\nder Zukunft', fontSize: 56, fontWeight: 700, color: '#ffffff', lineHeight: 1.05 } },
  { tool: 'create_rectangle', args: { parentId: '$lp', name: 'Button', x: 940, y: 300, width: 180, height: 52, radius: 26, fill: { gradient: { angle: 90, stops: [{ offset: 0, color: '#8b7bff' }, { offset: 1, color: '#5ad1ff' }] } } } },
  { tool: 'create_text', args: { parentId: '$lp', x: 972, y: 314, text: 'Projekt starten', fontSize: 18, fontWeight: 600, color: '#0b0b12' } },
  { tool: 'create_rectangle', args: { parentId: '$lp', name: 'Bild: Gebäude', x: 1260, y: 110, width: 320, height: 380, radius: 16, fill: { gradient: { angle: 160, stops: [{ offset: 0, color: '#2b2b40' }, { offset: 1, color: '#6a5cff' }] } } } },
]));
log('AI actions:', aiRes.map((r) => (r.ok ? 'ok' : 'FAIL ' + r.message)).join(', '));
await store(() => { window.__nova.getState().toggle('chatOpen'); window.__novaTest.zoomToFit(); });
await win.waitForTimeout(300);
await shot('03-ai-design');
await store(() => window.__nova.getState().toggle('chatOpen'));

// Context menu.
const cm = at(240 + 40, 190 + 20);
await win.mouse.click(cm.x, cm.y, { button: 'right' });
await win.waitForSelector('.ctx-menu');
await shot('04-context-menu');
await win.keyboard.press('Escape');

// Convert to 3D and open the 3D workspace.
await win.locator('.ctx-backdrop').click({ force: true }).catch(() => {});
await store(() => {
  const s = window.__nova.getState();
  const star = Object.values(s.doc.pages[0].nodes).find((n) => n.type === 'star');
  s.setSelection([star.id]);
});
await win.keyboard.press('Control+e');
await win.waitForSelector('[data-testid=viewport3d] canvas', { timeout: 20000 });
await win.locator('.toolbar-3d >> text=Kugel').click();
await win.locator('.toolbar-3d >> text=Torus').click();
await win.waitForTimeout(1500);
const n3d = await store(() => window.__nova.getState().doc.scene3d.order.length);
log('3D objects:', n3d);
await shot('05-3d');

// Render 3D into 2D.
await win.locator('text=In 2D einfügen').click();
await win.waitForTimeout(500);
const img = await store(() => Object.values(window.__nova.getState().doc.pages[0].nodes).some((n) => n.type === 'image'));
log('3D render placed in 2D:', img);
await store(() => window.__novaTest.zoomToFit());
await win.waitForTimeout(300);
await shot('06-render-in-2d');

// Settings dialog (no Ollama running here → must show a clear error).
await win.click('button[title="Einstellungen & KI-Modelle"]');
await win.waitForSelector('.modal');
await win.waitForTimeout(800);
await shot('07-settings');
await win.keyboard.press('Escape');

// Chat: sending without a running model should fail gracefully.
await store(() => window.__nova.getState().toggle('chatOpen'));
await win.locator('.ai-input textarea').fill('Mach die Überschrift größer');
await win.locator('.ai-input textarea').press('Enter');
await win.waitForSelector('.msg.system.error', { timeout: 15000 });
log('chat error shown:', await win.locator('.msg.system.error p').innerText());
await shot('08-chat-error');

// Save roundtrip through the serializer.
const ok = await store(() => window.__novaTest.roundTrip());
log('serialize roundtrip:', ok);

log('page errors:', errors.length ? errors : 'none');
await app.close();
if (errors.length) process.exit(1);
