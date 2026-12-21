// Editor commands shared by keyboard shortcuts, menus, context menu and panels.
import { booleanNodes, type BooleanOp } from '../core/boolean';
import { createDocument, createNode, uid } from '../core/factory';
import { selectionBounds } from '../core/geometry';
import {
  activePage,
  add3D,
  addNode,
  alignNodes,
  copyNodes,
  delete3D,
  deleteNodes,
  distributeNodes,
  duplicate3D,
  duplicateNodes,
  extrudeFromNode,
  flatten,
  frameAt,
  groupNodes,
  isContainer,
  pasteNodes,
  reorder,
  topLevelOnly,
  ungroup,
  updateNode,
  type AlignMode,
  type ZOrder,
} from '../core/ops';
import { parseDocument, serializeDocument } from '../core/serialize';
import { importSvg } from '../core/svgImport';
import type { Asset } from '../core/types';
import { bridge, pickFile, readAsDataUrl, saveFile } from '../platform';
import { pageToSvg, svgToRaster } from '../render/exporter';
import { useEditor } from '../store/editor';

const S = () => useEditor.getState();

export function selected() {
  const s = S();
  return s.selection.filter((id) => activePage(s.doc).nodes[id]);
}

// ---------- Selection-based commands ----------

export function deleteSelection() {
  const s = S();
  if (s.mode === '3d') {
    if (!s.selection3d.length) return;
    s.apply('3D-Objekte löschen', (d) => delete3D(d, s.selection3d));
    s.setSelection3d([]);
    return;
  }
  const ids = selected().filter((id) => !activePage(s.doc).nodes[id].locked);
  if (!ids.length) return;
  s.apply('Löschen', (d) => deleteNodes(activePage(d), ids));
  s.setSelection([]);
}

export function duplicateSelection() {
  const s = S();
  if (s.mode === '3d') {
    let ids: string[] = [];
    s.apply('3D duplizieren', (d) => {
      ids = duplicate3D(d, s.selection3d);
    });
    s.setSelection3d(ids);
    return;
  }
  const sel = selected();
  if (!sel.length) return;
  let ids: string[] = [];
  s.apply('Duplizieren', (d) => {
    ids = duplicateNodes(activePage(d), sel);
  });
  s.setSelection(ids);
}

export function copySelection(cut = false) {
  const s = S();
  const sel = selected();
  if (!sel.length) return;
  s.setClipboard(copyNodes(activePage(s.doc), sel));
  if (cut) deleteSelection();
}

export function paste() {
  const s = S();
  if (!s.clipboard) return;
  let ids: string[] = [];
  s.apply('Einfügen', (d) => {
    ids = pasteNodes(activePage(d), s.clipboard!, 20, 20);
  });
  s.setSelection(ids);
}

export function groupSelection() {
  const s = S();
  const sel = selected();
  if (sel.length < 2) return;
  let gid: string | null = null;
  s.apply('Gruppieren', (d) => {
    gid = groupNodes(activePage(d), sel);
  });
  if (gid) s.setSelection([gid]);
}

export function ungroupSelection() {
  const s = S();
  const sel = selected().filter((id) => isContainer(activePage(s.doc).nodes[id]));
  if (!sel.length) return;
  let kids: string[] = [];
  s.apply('Gruppierung aufheben', (d) => {
    for (const id of sel) kids.push(...ungroup(activePage(d), id));
  });
  s.setSelection(kids);
}

export function toggleFlag(flag: 'visible' | 'locked', ids = selected()) {
  const s = S();
  if (!ids.length) return;
  const page = activePage(s.doc);
  const target = !ids.every((id) => page.nodes[id]?.[flag]);
  s.apply(flag === 'visible' ? 'Sichtbarkeit' : 'Sperren', (d) => {
    for (const id of ids) updateNode(activePage(d), id, { [flag]: target });
  });
}

export function arrange(order: ZOrder) {
  const sel = selected();
  if (sel.length) S().apply('Anordnen', (d) => reorder(activePage(d), sel, order));
}

export function align(mode: AlignMode) {
  const sel = selected();
  if (sel.length) S().apply('Ausrichten', (d) => alignNodes(activePage(d), sel, mode));
}

export function distribute(axis: 'x' | 'y') {
  const sel = selected();
  if (sel.length >= 3) S().apply('Verteilen', (d) => distributeNodes(activePage(d), sel, axis));
}

export function booleanSelection(op: BooleanOp) {
  const s = S();
  const page = activePage(s.doc);
  const sel = topLevelOnly(page, selected());
  if (sel.length < 2) return s.notify('Für Boolesche Operationen mindestens zwei Formen auswählen.', 'error');
  // Layer order: bottom-most first.
  const order = flatten(page).map((n) => n.id);
  const nodes = [...sel].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((id) => page.nodes[id]);
  if (nodes.some((n) => n.type === 'group' || n.type === 'line')) return s.notify('Gruppen und Linien können nicht kombiniert werden.', 'error');
  const result = booleanNodes(nodes, op);
  if (!result) return s.notify('Das Ergebnis ist leer.', 'error');
  s.apply('Boolesche Operation', (d) => {
    const p = activePage(d);
    const first = p.nodes[nodes[0].id];
    const sib = first.parentId ? (p.nodes[first.parentId] as any).children : p.rootIds;
    const idx = sib.indexOf(first.id);
    deleteNodes(p, sel);
    addNode(p, result, first.parentId && p.nodes[first.parentId] ? first.parentId : null, idx);
  });
  s.setSelection([result.id]);
}

export function selectAll() {
  const s = S();
  if (s.mode === '3d') return s.setSelection3d([...s.doc.scene3d.order]);
  s.setSelection(activePage(s.doc).rootIds.filter((id) => activePage(s.doc).nodes[id].visible));
}

export function nudge(dx: number, dy: number) {
  const sel = selected().filter((id) => !activePage(S().doc).nodes[id].locked);
  if (!sel.length) return;
  S().apply('Verschieben', (d) => {
    const p = activePage(d);
    for (const id of topLevelOnly(p, sel)) updateNode(p, id, { x: p.nodes[id].x + dx, y: p.nodes[id].y + dy });
  });
}

// ---------- 2D → 3D ----------

export function convertSelectionTo3D() {
  const s = S();
  const page = activePage(s.doc);
  const nodes = selected().map((id) => page.nodes[id]);
  const objs = nodes.map((n) => extrudeFromNode(n)).filter(Boolean) as ReturnType<typeof extrudeFromNode>[];
  if (!objs.length) return s.notify('Diese Auswahl lässt sich nicht in 3D umwandeln (Formen oder Pfade auswählen).', 'error');
  objs.forEach((o, i) => (o!.position = [o!.position[0] + i * 2.4 - (objs.length - 1) * 1.2, o!.position[1], o!.position[2]]));
  s.apply('In 3D umwandeln', (d) => objs.forEach((o) => add3D(d, o!)));
  s.setSelection3d(objs.map((o) => o!.id));
  s.setMode('3d');
  s.notify(`${objs.length} Objekt(e) extrudiert. Tiefe und Material rechts anpassen.`);
}

/** Places a rendered 3D image back into the 2D composition as an image node. */
export function placeRenderIn2D(dataUrl: string, width: number, height: number) {
  const s = S();
  const asset: Asset = { id: uid('asset'), name: '3D-Render', kind: 'image', mime: 'image/png', dataUrl, width, height };
  const vp = s.viewport;
  const scale = Math.min(1, 640 / width);
  const w = width * scale,
    h = height * scale;
  const cx = (window.innerWidth / 2 - vp.x) / vp.zoom;
  const cy = (window.innerHeight / 2 - vp.y) / vp.zoom;
  const node = createNode('image', { name: '3D-Render', assetId: asset.id, x: cx - w / 2, y: cy - h / 2, width: w, height: h });
  s.apply('3D-Render einfügen', (d) => {
    d.assets[asset.id] = asset;
    addNode(activePage(d), node);
  });
  s.setMode('2d');
  s.setSelection([node.id]);
}

// ---------- Import ----------

function viewportCenter() {
  const { viewport: vp } = S();
  const el = document.querySelector('.canvas-root') as HTMLElement | null;
  const r = el?.getBoundingClientRect() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  return { x: (r.width / 2 - vp.x) / vp.zoom, y: (r.height / 2 - vp.y) / vp.zoom };
}

function imageSize(dataUrl: string): Promise<{ w: number; h: number }> {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => res({ w: img.naturalWidth || 400, h: img.naturalHeight || 300 });
    img.onerror = () => res({ w: 400, h: 300 });
    img.src = dataUrl;
  });
}

export async function importImageFile(file: File, at?: { x: number; y: number }) {
  const s = S();
  if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) return importSvgText(await file.text(), at, file.name);
  if (!file.type.startsWith('image/')) return s.notify(`"${file.name}" ist kein unterstütztes Bild.`, 'error');
  const dataUrl = await readAsDataUrl(file);
  const { w, h } = await imageSize(dataUrl);
  const scale = Math.min(1, 800 / Math.max(w, h));
  const c = at ?? viewportCenter();
  const asset: Asset = { id: uid('asset'), name: file.name, kind: 'image', mime: file.type, dataUrl, width: w, height: h };
  const node = createNode('image', { name: file.name.replace(/\.[^.]+$/, ''), assetId: asset.id, x: c.x - (w * scale) / 2, y: c.y - (h * scale) / 2, width: w * scale, height: h * scale });
  s.apply('Bild importieren', (d) => {
    d.assets[asset.id] = asset;
    const p = activePage(d);
    addNode(p, node, frameAt(p, c.x, c.y));
  });
  s.setSelection([node.id]);
  s.setTool('select');
}

export function importSvgText(text: string, at?: { x: number; y: number }, name = 'SVG') {
  const s = S();
  const c = at ?? viewportCenter();
  let res;
  try {
    res = importSvg(text, 0, 0);
  } catch (e: any) {
    return s.notify(`SVG-Import fehlgeschlagen: ${e.message}`, 'error');
  }
  if (!res.nodes.length) return s.notify('Das SVG enthält keine unterstützten Vektorelemente.', 'error');
  const dx = c.x - res.width / 2,
    dy = c.y - res.height / 2;
  let gid: string | null = null;
  s.apply('SVG importieren', (d) => {
    const p = activePage(d);
    for (const a of res.assets) d.assets[a.id] = a;
    for (const n of res.nodes) p.nodes[n.id] = n;
    p.rootIds.push(...res.rootIds);
    gid = res.rootIds.length > 1 ? groupNodes(p, res.rootIds, name.replace(/\.svg$/i, '')) : res.rootIds[0];
    const b = selectionBounds(p, [gid!]);
    if (b) updateNode(p, gid!, { x: b.x + dx, y: b.y + dy });
  });
  if (gid) s.setSelection([gid]);
}

export async function pickAndImportImage() {
  const f = await pickFile('image/*,.svg');
  if (f) await importImageFile(f);
}

// ---------- Project files ----------

export async function saveProject(saveAs = false) {
  const s = S();
  const json = serializeDocument(s.doc);
  const b = bridge();
  s.setSaveStatus('saving');
  try {
    if (b) {
      const path = await b.saveProject(json, s.filePath, saveAs);
      if (!path) return s.setSaveStatus('unsaved');
      s.setFilePath(path);
    } else {
      await saveFile(json, `${s.doc.name || 'Projekt'}.nova`, 'utf8', 'application/json');
    }
    s.setSaveStatus('saved');
    s.notify('Projekt gespeichert.');
  } catch (e: any) {
    s.setSaveStatus('error');
    s.notify(`Speichern fehlgeschlagen: ${e.message}`, 'error');
  }
}

export async function openProject(path?: string) {
  const s = S();
  if (s.saveStatus === 'unsaved' && !confirmDiscard()) return;
  try {
    const b = bridge();
    let content: string | null = null;
    let filePath: string | null = null;
    if (b) {
      const r = path ? await b.openPath(path) : await b.openProject();
      if (!r) return;
      content = r.content;
      filePath = r.path;
    } else {
      const f = await pickFile('.nova,application/json');
      if (!f) return;
      content = await f.text();
    }
    s.loadDocument(parseDocument(content), filePath);
    s.notify('Projekt geöffnet.');
  } catch (e: any) {
    s.notify(e.message, 'error');
  }
}

export function newProject() {
  const s = S();
  if (s.saveStatus === 'unsaved' && !confirmDiscard()) return;
  s.loadDocument(createDocument(), null);
}

function confirmDiscard() {
  return window.confirm('Ungespeicherte Änderungen verwerfen?');
}

// ---------- Export ----------

export type ExportFormat = 'svg' | 'png' | 'jpeg' | 'pdf' | 'nova';

export async function exportAs(format: ExportFormat, scope: 'page' | 'selection', scale = 2) {
  const s = S();
  const page = activePage(s.doc);
  const ids = scope === 'selection' ? topLevelOnly(page, selected()) : undefined;
  if (scope === 'selection' && !ids?.length) return s.notify('Nichts ausgewählt.', 'error');
  const base = (ids?.length === 1 ? page.nodes[ids[0]].name : s.doc.name || 'NOVA').replace(/[\\/:*?"<>|]/g, '_');
  const { svg, width, height } = pageToSvg(s.doc, page, { ids });
  try {
    if (format === 'nova') return saveProject(true);
    if (format === 'svg') await saveFile(svg, `${base}.svg`, 'utf8', 'image/svg+xml');
    if (format === 'png' || format === 'jpeg') {
      const mime = format === 'png' ? 'image/png' : 'image/jpeg';
      const url = await svgToRaster(svg, width, height, mime, scale, page.background);
      await saveFile(url.split(',')[1], `${base}.${format === 'png' ? 'png' : 'jpg'}`, 'base64', mime);
    }
    if (format === 'pdf') {
      const b = bridge();
      if (b) await b.exportPdf(svg, width, height, `${base}.pdf`);
      else {
        // Browser: print dialog of a page that contains only the SVG.
        const w = window.open('', '_blank');
        if (!w) throw new Error('Popup blockiert');
        w.document.write(`<html><head><style>@page{size:${width}px ${height}px;margin:0}body{margin:0}</style></head><body>${svg.replace(/^<\?xml[^>]*>/, '')}</body></html>`);
        w.document.close();
        w.print();
      }
    }
    s.notify(`Export als ${format.toUpperCase()} abgeschlossen.`);
  } catch (e: any) {
    s.notify(`Export fehlgeschlagen: ${e.message}`, 'error');
  }
}

/** Pushes the current project (.nova) plus an SVG preview of the active page to the GitHub repo from the settings. */
export async function pushToGitHub() {
  const b = bridge();
  const s = useEditor.getState();
  if (!b) return s.notify('GitHub-Sync gibt es nur in der Desktop-App.', 'error');
  s.notify('Wird zu GitHub hochgeladen…');
  try {
    const page = s.doc.pages.find((p) => p.id === s.doc.activePageId) ?? s.doc.pages[0];
    const files: { ext: string; data: string; encoding: 'utf8' | 'base64' }[] = [{ ext: 'nova', data: serializeDocument(s.doc), encoding: 'utf8' }];
    try {
      files.push({ ext: 'svg', data: pageToSvg(s.doc, page, {}).svg, encoding: 'utf8' });
    } catch {
      /* preview is optional */
    }
    const urls = await b.githubPush(s.doc.name || 'Projekt', files);
    s.notify(`Auf GitHub gesichert (${urls.length} Datei${urls.length === 1 ? '' : 'en'}).`);
  } catch (e: any) {
    s.notify(`GitHub: ${String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 'error');
  }
}
