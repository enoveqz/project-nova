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
// Chat first: NOVA starts as a plain chat; the studio opens on demand.
await win.waitForSelector('.ai-chat');
log('chat-first start (no canvas):', (await win.locator('[data-testid=canvas]').count()) === 0);
await win.locator('button[title="Studio öffnen: Leinwand, Design und 3D"]').click();
await win.waitForSelector('[data-testid=canvas]');
log('app started:', await win.title());
const shot = (n) => win.screenshot({ path: `${out}/${n}.png` });
const store = (fn, arg) => win.evaluate(fn, arg);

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

// ---------- 3D keyframe animation ----------
await win.waitForSelector('[data-testid=timeline3d]');
const sphereId = await store(() => { const s = window.__nova.getState(); const id = s.doc.scene3d.order.find((i) => s.doc.scene3d.objects[i].primitive === 'sphere'); s.setSelection3d([id]); return id; });
await win.locator('[data-testid=tl-stop]').click();
await win.waitForTimeout(200);
// ◆ next to Position sets a keyframe at t=0.
await win.locator('.right-panel [data-testid=key-position]').click();
// Auto-Key on, scrub to ~2s on the ruler, then change X in the inspector → second keyframe.
await win.locator('[data-testid=tl-autokey]').click();
const ruler = await win.locator('.tl-ruler .tl-lane-inner').boundingBox();
const dur0 = await store(() => window.__nova.getState().doc.scene3d.animation.duration);
await win.mouse.click(ruler.x + ruler.width * (2 / dur0), ruler.y + ruler.height / 2);
const tAfterScrub = await store(() => window.__novaAnim.getState().time);
log('playhead after ruler click:', tAfterScrub.toFixed(2));
if (Math.abs(tAfterScrub - 2) > 0.1) throw new Error('ruler scrub failed: ' + tAfterScrub);
const xField = win.locator('.right-panel .vec-row').first().locator('input').first();
await xField.fill('3');
await xField.press('Enter');
const sphereKeys = await store((id) => window.__nova.getState().doc.scene3d.animation.tracks[id].position.map((k) => [k.t, k.value]), sphereId);
log('sphere position keys:', JSON.stringify(sphereKeys));
if (sphereKeys.length !== 2 || Math.abs(sphereKeys[1][1][0] - 3) > 1e-6) throw new Error('auto-key failed');
await win.locator('[data-testid=tl-autokey]').click();
// AI tools animate the torus (rotation + colour), the light and the camera.
const animRes = await store(() => {
  const s = window.__nova.getState();
  const torus = s.doc.scene3d.order.find((i) => s.doc.scene3d.objects[i].primitive === 'torus');
  const light = s.doc.scene3d.lights[1]?.id ?? s.doc.scene3d.lights[0].id;
  return window.__novaTest.runActions([
    { tool: 'set_animation', args: { duration: 4, fps: 30, loop: true } },
    { tool: 'animate', args: { id: torus, property: 'rotation', keyframes: [{ t: 0, value: [0, 0, 0], easing: 'linear' }, { t: 4, value: [0, 360, 0] }] } },
    { tool: 'animate', args: { id: torus, property: 'color', keyframes: [{ t: 0, value: '#ff3366' }, { t: 3, value: '#33ddff' }] } },
    { tool: 'animate', args: { id: torus, property: 'position', keyframes: [{ t: 0, value: [1.4, 0.5, 0], easing: 'easeOut' }, { t: 1.5, value: [1.4, 2, 0], easing: 'easeIn' }, { t: 3, value: [1.4, 0.5, 0] }] } },
    { tool: 'add_keyframe', args: { id: light, property: 'intensity', t: 0, value: 0.4 } },
    { tool: 'add_keyframe', args: { id: light, property: 'intensity', t: 2, value: 2.5 } },
    { tool: 'add_keyframe', args: { id: 'camera', property: 'position', t: 0, value: [4, 3.2, 5] } },
    { tool: 'add_keyframe', args: { id: 'camera', property: 'position', t: 4, value: [5.5, 2.5, 3] } },
  ]);
});
log('AI animation tools:', animRes.map((r) => (r.ok ? 'ok' : 'FAIL ' + r.message)).join(', '));
if (animRes.some((r) => !r.ok)) throw new Error('AI animation tools failed');
// Playback: positions in the live three.js scene must change over time.
const livePos = () => store((id) => { const o = window.__nova3d.objects.get(id); return [o.position.x, o.position.y, o.position.z, window.__novaAnim.getState().time]; }, sphereId);
await win.locator('[data-testid=tl-stop]').click();
await win.waitForTimeout(150);
const p0 = await livePos();
await win.locator('[data-testid=tl-play]').click();
await win.waitForTimeout(500);
const p1 = await livePos();
await win.waitForTimeout(450);
const p2 = await livePos();
log('live sphere pos (x,y,z,t):', [p0, p1, p2].map((p) => p.map((v) => v.toFixed(2)).join(',')).join(' → '));
if (!(p1[3] > p0[3] && p2[3] > p1[3])) throw new Error('playhead did not advance');
// Eased keys move slowly at first, so only require overall movement.
if (!(p2[0] > p0[0] + 0.05 && p1[0] >= p0[0])) throw new Error('animation did not move the object');
await win.keyboard.press('Space'); // pause via keyboard (3D focused)
await win.waitForTimeout(100);
const playingAfterSpace = await store(() => window.__novaAnim.getState().playing);
log('playing after Space:', playingAfterSpace);
if (playingAfterSpace) throw new Error('Space did not pause');
const undoDepth = await store(() => window.__nova.getState().past.length);
// Scrub to 1.2s and select the torus so its property rows show.
await store(() => { const s = window.__nova.getState(); window.__novaAnim.getState().setTime(1.2); s.setSelection3d([s.doc.scene3d.order.find((i) => s.doc.scene3d.objects[i].primitive === 'torus')]); });
await win.waitForTimeout(400);
// Drag a keyframe in time (undoable), then right-click for the easing menu.
const kf = win.locator(`[data-testid="kf-${sphereId}-position"]`).nth(1);
const kb = await kf.boundingBox();
await win.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2);
await win.mouse.down();
await win.mouse.move(kb.x + kb.width / 2 + 60, kb.y + kb.height / 2, { steps: 5 });
await win.mouse.up();
const movedT = await store((id) => window.__nova.getState().doc.scene3d.animation.tracks[id].position[1].t, sphereId);
log('dragged keyframe from 2.00s to', movedT.toFixed(2) + 's');
if (Math.abs(movedT - 2) < 0.05) throw new Error('keyframe drag failed');
const undoDepth2 = await store(() => window.__nova.getState().past.length);
if (undoDepth2 !== undoDepth + 1) throw new Error(`playback/drag polluted history: ${undoDepth} → ${undoDepth2}`);
await kf.click({ button: 'right' });
await win.waitForSelector('.tl-menu');
await shot('09-timeline-easing-menu');
await win.locator('.tl-menu >> text=Stufe (konstant)').click();
const eas = await store((id) => window.__nova.getState().doc.scene3d.animation.tracks[id].position[1].easing, sphereId);
log('easing set via menu:', eas);
await shot('10-timeline');
await win.locator('[data-testid=timeline3d]').screenshot({ path: `${out}/11-timeline-closeup.png` });
// Delete key removes the selected keyframe when the timeline is focused.
await kf.click();
await win.keyboard.press('Delete');
const nKeys = await store((id) => window.__nova.getState().doc.scene3d.animation.tracks[id]?.position?.length ?? 0, sphereId);
const n3dAfter = await store(() => window.__nova.getState().doc.scene3d.order.length);
log('sphere keys after Delete:', nKeys, '3D objects still', n3dAfter);
if (nKeys !== 1 || n3dAfter !== n3d) throw new Error('Delete on keyframe failed');
await win.keyboard.press('Control+z');
const animRt = await store(() => window.__novaTest.roundTrip() && JSON.stringify(window.__nova.getState().doc.scene3d.animation).length);
log('animation survives save roundtrip, bytes:', animRt);
await store(() => window.__novaAnim.getState().setTime(0));
// PNG frame-sequence export (save dialog stubbed in the main process).
const zipPath = `${out}/animation-frames.zip`;
await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, zipPath);
await store(() => window.__novaTest.runActions([{ tool: 'set_animation', args: { fps: 8 } }]));
await win.locator('.timeline3d >> text=PNG-Sequenz').click();
const { existsSync, readFileSync } = await import('node:fs');
for (let i = 0; i < 100 && !existsSync(zipPath); i++) await win.waitForTimeout(200);
const zipBytes = existsSync(zipPath) ? readFileSync(zipPath) : null;
const frameCount = zipBytes ? zipBytes.readUInt16LE(zipBytes.length - 22 + 10) : 0;
log('PNG sequence export:', zipBytes ? `${frameCount} frames, ${(zipBytes.length / 1024).toFixed(0)} KB` : 'missing');
if (frameCount !== 32) throw new Error('frame export failed');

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

// ---------- Figma features: auto layout, components, styles, layout grids ----------
await store(() => { const s = window.__nova.getState(); s.setMode('2d'); if (s.chatOpen) s.toggle('chatOpen'); });
await win.waitForSelector('[data-testid=canvas]');
const cardIds = await store(() => {
  const res = window.__novaTest.runActions([
    { tool: 'create_rectangle', ref: 'a', args: { name: 'A', x: 3000, y: 0, width: 120, height: 80, fill: '#ff5c7a', radius: 8 } },
    { tool: 'create_rectangle', ref: 'b', args: { name: 'B', x: 3160, y: 0, width: 80, height: 120, fill: '#5ad1ff', radius: 8 } },
    { tool: 'create_text', ref: 't', args: { x: 3280, y: 20, text: 'Karte', fontSize: 28, color: '#ffffff' } },
  ]);
  return res.map((r) => r.id);
});
await store((ids) => window.__nova.getState().setSelection(ids), cardIds);
await win.locator('[data-testid=canvas]').click({ position: { x: 5, y: 5 }, trial: true }).catch(() => {});
await win.keyboard.press('Shift+A');
const al = await store(() => {
  const s = window.__nova.getState();
  const p = s.doc.pages.find((x) => x.id === s.doc.activePageId);
  const f = p.nodes[s.selection[0]];
  return { id: f?.id, layout: f?.layout, kids: f?.children.map((k) => ({ id: k, x: p.nodes[k].x })) };
});
log('auto layout frame:', JSON.stringify(al.layout), al.kids.map((k) => k.x).join(','));
if (!al.layout || al.layout.mode !== 'horizontal' || al.kids.length !== 3) throw new Error('Shift+A auto layout failed');
await store((id) => { window.__nova.getState().setSelection([id]); window.__novaTest.zoomToFit(); }, al.id);
await store((id) => { const s = window.__nova.getState(); const z = s.viewport.zoom; s.setViewport({ zoom: 1, x: s.viewport.x, y: s.viewport.y }); }, al.id);
await store(() => { const s = window.__nova.getState(); const el = document.querySelector('.canvas-root'); const p = s.doc.pages.find((x) => x.id === s.doc.activePageId); const f = p.nodes[s.selection[0]]; s.setViewport({ zoom: 1, x: el.clientWidth / 2 - (f.x + f.width / 2), y: el.clientHeight / 2 - (f.y + f.height / 2) }); });
await win.waitForTimeout(200);
// Gap via the panel.
const gapInput = win.locator('.right-panel .al-dir input');
await gapInput.fill('24');
await gapInput.press('Enter');
const gap = await store((id) => { const s = window.__nova.getState(); return s.doc.pages.find((x) => x.id === s.doc.activePageId).nodes[id].layout.gap; }, al.id);
log('auto layout gap from panel:', gap);
if (gap !== 24) throw new Error('gap edit failed');
await win.locator('.right-panel').screenshot({ path: `${out}/09-autolayout-panel.png` });
// Drag the first child behind the last one → reorder.
const geo = await store((id) => {
  const s = window.__nova.getState();
  const p = s.doc.pages.find((x) => x.id === s.doc.activePageId);
  const f = p.nodes[id];
  const vp = s.viewport;
  const c = (n) => ({ x: (n.x + n.width / 2) * vp.zoom + vp.x, y: (n.y + n.height / 2) * vp.zoom + vp.y });
  return { first: c(p.nodes[f.children[0]]), last: c(p.nodes[f.children[2]]), order: [...f.children] };
}, al.id);
await win.keyboard.press('Escape');
{
  // The canvas moved since the start (chat panel closed): measure again.
  const cb = await canvas.boundingBox();
  const a = { x: cb.x + geo.first.x, y: cb.y + geo.first.y }, b = { x: cb.x + geo.last.x + 30, y: cb.y + geo.last.y };
  await win.mouse.move(a.x, a.y);
  await win.mouse.down();
  await win.mouse.move((a.x + b.x) / 2, a.y, { steps: 5 });
  await win.mouse.move(b.x, b.y, { steps: 5 });
  await win.mouse.up();
}
const order2 = await store((id) => { const s = window.__nova.getState(); return [...s.doc.pages.find((x) => x.id === s.doc.activePageId).nodes[id].children]; }, al.id);
log('reorder by drag:', geo.order[0] === order2[2] ? 'ok' : 'FAILED', order2.join(','));
if (geo.order[0] !== order2[2]) throw new Error('auto layout drag reorder failed');
// Component (Ctrl+Alt+K) and instance from the Assets tab.
await store((id) => window.__nova.getState().setSelection([id]), al.id);
await win.keyboard.press('Control+Alt+k');
const isComp = await store((id) => { const s = window.__nova.getState(); return !!s.doc.pages.find((x) => x.id === s.doc.activePageId).nodes[id].isComponent; }, al.id);
log('component created:', isComp);
if (!isComp) throw new Error('Ctrl+Alt+K failed');
// The layers panel is hidden by default in the shell.
if (!(await win.locator('.left-panel').count())) await win.locator('button[title="Ebenen einblenden"]').click();
await win.locator('.left-panel .panel-tabs button[title=Assets]').click();
await win.locator('[data-testid=component-item]').first().click();
const inst = await store(() => { const s = window.__nova.getState(); const p = s.doc.pages.find((x) => x.id === s.doc.activePageId); const n = p.nodes[s.selection[0]]; return { id: n.id, of: n.instanceOf }; });
log('instance inserted:', inst.of === al.id);
if (inst.of !== al.id) throw new Error('instance insert failed');
const textId = cardIds[2];
await store(([i, t]) => window.__novaTest.runActions([{ tool: 'set_instance_override', args: { instanceId: i, childId: t, text: 'Override!' } }]), [inst.id, textId]);
await store(([main, a]) => window.__nova.getState().apply('main edit', (d) => { const p = d.pages.find((x) => x.id === d.activePageId); p.nodes[a].fill = { type: 'solid', color: '#00ff88' }; }), [al.id, cardIds[0]]);
await win.waitForTimeout(100);
const instDom = await win.evaluate((id) => { const g = document.querySelector(`[data-id="${id}"]`); return { text: g?.textContent ?? '', green: !!g?.querySelector('[fill="#00ff88"]'), kids: g?.querySelectorAll('g').length ?? 0 }; }, inst.id);
log('instance render:', JSON.stringify(instDom));
if (!instDom.text.includes('Override!') || !instDom.green) throw new Error('instance resolve/override/propagation failed');
// Detach via the instance panel button keeps the look.
await store(() => {});
// Colour style from the selection, propagated through edits.
await store((id) => window.__nova.getState().setSelection([id]), cardIds[1]);
await win.locator('[data-testid=style-create-color]').click();
const styleCount = await store(() => window.__nova.getState().doc.styles.length);
await store(() => { const s = window.__nova.getState(); const st = s.doc.styles[0]; window.__novaTest.runActions([{ tool: 'update_style', args: { styleId: st.id, color: '#ffaa00' } }]); });
const bFill = await store((id) => { const s = window.__nova.getState(); return s.doc.pages.find((x) => x.id === s.doc.activePageId).nodes[id].fill.color; }, cardIds[1]);
log('styles:', styleCount, 'linked fill after style edit:', bFill);
if (styleCount !== 1 || bFill !== '#ffaa00') throw new Error('colour style failed');
// Layout grid on the component frame + Shift+G toggle.
await store((id) => window.__nova.getState().setSelection([id]), al.id);
await win.locator('[data-testid=grid-add]').click();
const gridRects = await win.locator('.layout-grids rect').count();
await shot('10-figma-features');
await win.keyboard.press('Shift+G');
const gridRects2 = await win.locator('.layout-grids rect').count();
await win.keyboard.press('Shift+G');
log('layout grid rects:', gridRects, 'after Shift+G:', gridRects2);
if (!gridRects || gridRects2) throw new Error('layout grid overlay failed');
await store((id) => window.__nova.getState().setSelection([id]), inst.id);
await win.waitForTimeout(100);
await win.locator('.right-panel').screenshot({ path: `${out}/11-instance-panel.png` });
await win.locator('[data-testid=inst-detach]').click();
const detached = await store((id) => { const s = window.__nova.getState(); const n = s.doc.pages.find((x) => x.id === s.doc.activePageId).nodes[id]; return !n.instanceOf && n.children.length === 3; }, inst.id);
log('instance detached:', detached);
if (!detached) throw new Error('detach failed');

// Save roundtrip through the serializer.
const ok = await store(() => window.__novaTest.roundTrip());
log('serialize roundtrip:', ok);

log('page errors:', errors.length ? errors : 'none');
await app.close();
if (errors.length) process.exit(1);
