// Mutating document operations. They are meant to run inside an immer
// `produce` call (the editor store and the AI tool executor both do that),
// which keeps them simple while history snapshots stay immutable.

import { current, isDraft } from 'immer';
import { constrainRect } from './constraints';
import { createNode, createPage, uid } from './factory';
import { nodeBounds, nodeOutline, pointsBounds, selectionBounds, type Rect } from './geometry';
import type {
  AutoLayout,
  ContainerNode,
  FrameNode,
  ExtrudeObject3D,
  NovaDocument,
  Object3D,
  Page,
  PathNode,
  PathPoint,
  SceneNode,
} from './types';

export function activePage(doc: NovaDocument): Page {
  return doc.pages.find((p) => p.id === doc.activePageId) ?? doc.pages[0];
}

export function isContainer(n: SceneNode | undefined): n is ContainerNode {
  return !!n && (n.type === 'group' || n.type === 'frame');
}

/** Frame with an active auto layout. */
export function isAutoLayout(n: SceneNode | undefined | null): n is FrameNode & { layout: AutoLayout } {
  return !!n && n.type === 'frame' && !!n.layout && n.layout.mode !== 'none';
}

/** Frame that is an instance of a main component (its children are resolved at render). */
export function isInstance(n: SceneNode | undefined | null): n is FrameNode & { instanceOf: string } {
  return !!n && n.type === 'frame' && !!n.instanceOf;
}

export function siblingsOf(page: Page, node: SceneNode): string[] {
  if (node.parentId) {
    const parent = page.nodes[node.parentId];
    if (isContainer(parent)) return parent.children;
  }
  return page.rootIds;
}

export function descendants(page: Page, id: string): string[] {
  const n = page.nodes[id];
  if (!isContainer(n)) return [];
  const out: string[] = [];
  for (const c of n.children) {
    out.push(c, ...descendants(page, c));
  }
  return out;
}

export function ancestors(page: Page, id: string): string[] {
  const out: string[] = [];
  let cur = page.nodes[id]?.parentId;
  while (cur) {
    out.push(cur);
    cur = page.nodes[cur]?.parentId ?? null;
  }
  return out;
}

/** Removes ids whose ancestor is also in the list (so moves aren't applied twice). */
export function topLevelOnly(page: Page, ids: string[]): string[] {
  const set = new Set(ids);
  return ids.filter((id) => page.nodes[id] && !ancestors(page, id).some((a) => set.has(a)));
}

/** All nodes in render order (depth first, bottom to top). */
export function flatten(page: Page, ids: string[] = page.rootIds): SceneNode[] {
  const out: SceneNode[] = [];
  for (const id of ids) {
    const n = page.nodes[id];
    if (!n) continue;
    out.push(n);
    if (isContainer(n)) out.push(...flatten(page, n.children));
  }
  return out;
}

export function findNode(doc: NovaDocument, id: string): { page: Page; node: SceneNode } | null {
  for (const page of doc.pages) if (page.nodes[id]) return { page, node: page.nodes[id] };
  return null;
}

// ---------- Create / delete ----------

export function addNode(page: Page, node: SceneNode, parentId: string | null = null, index?: number): SceneNode {
  const parent = parentId ? page.nodes[parentId] : undefined;
  node.parentId = isContainer(parent) ? parent.id : null;
  page.nodes[node.id] = node;
  const list = isContainer(parent) ? parent.children : page.rootIds;
  if (index === undefined || index < 0 || index > list.length) list.push(node.id);
  else list.splice(index, 0, node.id);
  if (parent?.type === 'group') fitGroup(page, parent.id);
  return node;
}

export function deleteNodes(page: Page, ids: string[]) {
  const top = topLevelOnly(page, ids);
  const touchedGroups = new Set<string>();
  for (const id of top) {
    const n = page.nodes[id];
    if (!n) continue;
    const sib = siblingsOf(page, n);
    const i = sib.indexOf(id);
    if (i >= 0) sib.splice(i, 1);
    if (n.parentId && page.nodes[n.parentId]?.type === 'group') touchedGroups.add(n.parentId);
    for (const d of descendants(page, id)) delete page.nodes[d];
    delete page.nodes[id];
  }
  for (const g of touchedGroups) {
    const grp = page.nodes[g];
    if (isContainer(grp) && grp.children.length === 0) deleteNodes(page, [g]);
    else if (grp) fitGroup(page, g);
  }
}

// ---------- Geometry changes ----------

export function moveNodes(page: Page, ids: string[], dx: number, dy: number) {
  if (!dx && !dy) return;
  const top = topLevelOnly(page, ids);
  const all = new Set<string>();
  for (const id of top) {
    all.add(id);
    for (const d of descendants(page, id)) all.add(d);
  }
  for (const id of all) {
    const n = page.nodes[id];
    n.x += dx;
    n.y += dy;
    if (n.type === 'path') mapPathPoints(n, (p) => ({ x: p.x + dx, y: p.y + dy }));
  }
  for (const id of top) refitParents(page, id);
}

/** Resizes a node to the target rect, scaling path points, line endpoints and group children. */
export function resizeNode(page: Page, id: string, target: Rect) {
  const n = page.nodes[id];
  if (!n) return;
  const w = Math.max(1, target.width);
  const h = Math.max(1, target.height);
  if (n.type === 'group') {
    const b = nodeBounds(page, n);
    scaleChildren(page, n.children, b, { x: target.x, y: target.y, width: w, height: h });
    fitGroup(page, id);
    refitParents(page, id);
    return;
  }
  const sx = w / (n.width || 1);
  const sy = h / (n.height || 1);
  if (n.type === 'path') {
    const ox = n.x;
    const oy = n.y;
    mapPathPoints(n, (p) => ({ x: target.x + (p.x - ox) * sx, y: target.y + (p.y - oy) * sy }));
  }
  if (n.type === 'line') {
    n.x1 *= sx;
    n.x2 *= sx;
    n.y1 *= sy;
    n.y2 *= sy;
  }
  if (n.type === 'frame' && n.children.length && !isAutoLayout(n) && !n.instanceOf) {
    // Children follow their constraints (default left/top).
    const from = { x: n.x, y: n.y, width: n.width, height: n.height };
    const to = { x: target.x, y: target.y, width: w, height: h };
    for (const cid of [...n.children]) {
      const c = page.nodes[cid];
      if (!c) continue;
      setNodeBox(page, cid, constrainRect(c.type === 'group' ? nodeBounds(page, c) : { x: c.x, y: c.y, width: c.width, height: c.height }, from, to, c.constraints));
    }
  }
  n.x = target.x;
  n.y = target.y;
  n.width = w;
  n.height = h;
  refitParents(page, id);
}

/** Moves (and if needed resizes) a node so that its box becomes `r`. Descendants follow. */
export function setNodeBox(page: Page, id: string, r: Rect) {
  const n = page.nodes[id];
  if (!n) return;
  const cur = n.type === 'group' ? nodeBounds(page, n) : { x: n.x, y: n.y, width: n.width, height: n.height };
  const eps = 0.01;
  if (Math.abs(cur.width - r.width) > eps || Math.abs(cur.height - r.height) > eps) resizeNode(page, id, r);
  else if (Math.abs(cur.x - r.x) > eps || Math.abs(cur.y - r.y) > eps) moveNodes(page, [id], r.x - cur.x, r.y - cur.y);
}

function scaleChildren(page: Page, children: string[], from: Rect, to: Rect) {
  const sx = to.width / (from.width || 1);
  const sy = to.height / (from.height || 1);
  for (const cid of children) {
    const c = page.nodes[cid];
    if (!c) continue;
    if (c.type === 'group') {
      const cb = nodeBounds(page, c);
      scaleChildren(page, c.children, cb, {
        x: to.x + (cb.x - from.x) * sx,
        y: to.y + (cb.y - from.y) * sy,
        width: cb.width * sx,
        height: cb.height * sy,
      });
      fitGroup(page, cid);
    } else {
      const nr = {
        x: to.x + (c.x - from.x) * sx,
        y: to.y + (c.y - from.y) * sy,
        width: c.width * sx,
        height: c.height * sy,
      };
      if (c.type === 'text') c.fontSize = Math.max(1, c.fontSize * Math.min(sx, sy));
      const w = Math.max(1, nr.width);
      const h = Math.max(1, nr.height);
      const ssx = w / (c.width || 1);
      const ssy = h / (c.height || 1);
      if (c.type === 'path') {
        const cx0 = c.x,
          cy0 = c.y;
        mapPathPoints(c, (p) => ({ x: nr.x + (p.x - cx0) * ssx, y: nr.y + (p.y - cy0) * ssy }));
      }
      if (c.type === 'line') {
        c.x1 *= ssx;
        c.x2 *= ssx;
        c.y1 *= ssy;
        c.y2 *= ssy;
      }
      if (c.type === 'frame') {
        scaleChildren(page, c.children, { x: c.x, y: c.y, width: c.width, height: c.height }, { x: nr.x, y: nr.y, width: w, height: h });
      }
      Object.assign(c, { x: nr.x, y: nr.y, width: w, height: h });
    }
  }
}

type XY = { x: number; y: number };
/** Applies a point transform to all anchors, handles and contours of a path node. */
export function mapPathPoints(n: PathNode, f: (p: XY) => XY) {
  const m = (pts: PathPoint[]) => pts.map((p) => ({ ...f(p), in: p.in ? f(p.in) : undefined, out: p.out ? f(p.out) : undefined }));
  n.points = m(n.points);
  if (n.contours) n.contours = n.contours.map((c) => ({ closed: c.closed, points: m(c.points) }));
}

/** Keeps a group's stored box equal to the union of its children. */
export function fitGroup(page: Page, id: string) {
  const g = page.nodes[id];
  if (g?.type !== 'group') return;
  const b = selectionBounds(page, g.children);
  if (b) Object.assign(g, { x: b.x, y: b.y, width: b.width, height: b.height });
}

function refitParents(page: Page, id: string) {
  for (const a of ancestors(page, id)) if (page.nodes[a]?.type === 'group') fitGroup(page, a);
}

/** Recomputes x/y/width/height of a path node from its points. */
export function fitPath(page: Page, id: string) {
  const n = page.nodes[id];
  if (n?.type !== 'path') return;
  const b = pointsBounds([...n.points, ...(n.contours ?? []).flatMap((c) => c.points)]);
  Object.assign(n, b);
}

const GEOMETRY_KEYS = new Set(['x', 'y', 'width', 'height']);
const TEXT_STYLE_KEYS = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing'];

/** Generic property update. Geometry keys are routed through move/resize so children follow. */
export function updateNode(page: Page, id: string, patch: Record<string, any>) {
  const n = page.nodes[id] as any;
  if (!n) throw new Error(`Objekt ${id} existiert nicht`);
  const geo: Record<string, number> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'id' || k === 'type' || k === 'parentId' || k === 'children') continue;
    if (GEOMETRY_KEYS.has(k)) geo[k] = v as number;
    else n[k] = v;
  }
  // Manual edits unlink shared styles (like Figma's "detach style").
  if ('fill' in patch && !('fillStyleId' in patch) && n.fillStyleId) delete n.fillStyleId;
  if (n.type === 'text' && !('textStyleId' in patch) && n.textStyleId && TEXT_STYLE_KEYS.some((k) => k in patch)) delete n.textStyleId;
  // An explicit size makes hug/fill sizing fixed.
  if ('width' in patch && !('widthMode' in patch) && n.widthMode && n.widthMode !== 'fixed') n.widthMode = 'fixed';
  if ('height' in patch && !('heightMode' in patch) && n.heightMode && n.heightMode !== 'fixed') n.heightMode = 'fixed';
  if (Object.keys(geo).length) {
    const cur = n.type === 'group' ? nodeBounds(page, n) : { x: n.x, y: n.y, width: n.width, height: n.height };
    const target = { ...cur, ...geo };
    if (target.width !== cur.width || target.height !== cur.height) resizeNode(page, id, target);
    else moveNodes(page, [id], target.x - cur.x, target.y - cur.y);
  }
  if (n.type === 'text' && ('text' in patch || 'fontSize' in patch || 'fontFamily' in patch || 'fontWeight' in patch || 'letterSpacing' in patch || 'lineHeight' in patch) && !('width' in patch)) {
    autoSizeText(n);
  }
}

// Text measurement: uses a canvas when available (browser/Electron), otherwise an estimate.
let measureCtx: CanvasRenderingContext2D | null | undefined;
export function measureText(text: string, font: { fontFamily: string; fontSize: number; fontWeight: number; fontStyle?: string; letterSpacing?: number; lineHeight?: number }) {
  const lines = text.split('\n');
  let maxW = 0;
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    } catch {
      measureCtx = null;
    }
  }
  for (const line of lines) {
    let w: number;
    if (measureCtx && typeof (measureCtx as any).measureText === 'function') {
      measureCtx.font = `${font.fontStyle ?? 'normal'} ${font.fontWeight} ${font.fontSize}px ${font.fontFamily}`;
      w = measureCtx.measureText(line).width;
    } else w = line.length * font.fontSize * 0.55;
    w += (font.letterSpacing ?? 0) * Math.max(0, line.length - 1);
    maxW = Math.max(maxW, w);
  }
  return { width: Math.ceil(maxW) + 2, height: Math.ceil(lines.length * font.fontSize * (font.lineHeight ?? 1.2)) };
}

export function autoSizeText(n: any) {
  const m = measureText(n.text, n);
  n.width = Math.max(m.width, 4);
  n.height = m.height;
}

// ---------- Structure ----------

export function groupNodes(page: Page, ids: string[], name = 'Gruppe'): string | null {
  const top = topLevelOnly(page, ids);
  if (!top.length) return null;
  // Group lives where the top-most selected node lives.
  const first = page.nodes[top[0]];
  const parentId = first.parentId;
  const sib = siblingsOf(page, first);
  const indices = top.map((id) => sib.indexOf(id)).filter((i) => i >= 0);
  const insertAt = indices.length ? Math.max(...indices) : sib.length;
  const group = createNode('group', { name, children: [] }) as ContainerNode;
  page.nodes[group.id] = group;
  // Detach in render order so the group keeps relative stacking.
  const ordered = [...top].sort((a, b) => flatIndex(page, a) - flatIndex(page, b));
  for (const id of ordered) detach(page, id);
  const parentList = parentId && isContainer(page.nodes[parentId]) ? (page.nodes[parentId] as ContainerNode).children : page.rootIds;
  const at = Math.min(insertAt - (ordered.length - 1), parentList.length);
  parentList.splice(Math.max(0, at), 0, group.id);
  group.parentId = parentId && page.nodes[parentId] ? parentId : null;
  for (const id of ordered) {
    group.children.push(id);
    page.nodes[id].parentId = group.id;
  }
  fitGroup(page, group.id);
  refitParents(page, group.id);
  return group.id;
}

export function ungroup(page: Page, id: string): string[] {
  const g = page.nodes[id];
  if (!isContainer(g)) return [];
  const sib = siblingsOf(page, g);
  const at = sib.indexOf(id);
  const kids = [...g.children];
  sib.splice(at, 1, ...kids);
  for (const k of kids) page.nodes[k].parentId = g.parentId;
  delete page.nodes[id];
  if (g.parentId) refitParents(page, kids[0]);
  return kids;
}

function flatIndex(page: Page, id: string) {
  return flatten(page).findIndex((n) => n.id === id);
}

function detach(page: Page, id: string) {
  const n = page.nodes[id];
  const sib = siblingsOf(page, n);
  const i = sib.indexOf(id);
  if (i >= 0) sib.splice(i, 1);
}

/** Moves nodes into a new parent (frame/group or root), preserving page coordinates. */
export function reparent(page: Page, ids: string[], parentId: string | null, index?: number) {
  const target = parentId ? page.nodes[parentId] : null;
  if (parentId && (!isContainer(target ?? undefined) || isInstance(target))) return;
  // Main components that would (transitively) contain the moved nodes.
  const mains = parentId ? new Set([parentId, ...ancestors(page, parentId)].filter((a) => (page.nodes[a] as any)?.isComponent)) : new Set<string>();
  for (const id of topLevelOnly(page, ids)) {
    if (id === parentId || (parentId && ancestors(page, parentId).includes(id))) continue;
    if (mains.size && [id, ...descendants(page, id)].some((x) => mains.has((page.nodes[x] as any)?.instanceOf))) continue;
    const n = page.nodes[id];
    const oldParent = n.parentId;
    detach(page, id);
    n.parentId = parentId;
    const list = target ? (target as ContainerNode).children : page.rootIds;
    if (index === undefined) list.push(id);
    else list.splice(Math.min(index, list.length), 0, id);
    if (oldParent && page.nodes[oldParent]?.type === 'group') {
      const og = page.nodes[oldParent] as ContainerNode;
      if (og.children.length === 0) deleteNodes(page, [oldParent]);
      else fitGroup(page, oldParent);
    }
  }
  if (target?.type === 'group') fitGroup(page, target.id);
}

export type ZOrder = 'forward' | 'backward' | 'front' | 'back';

export function reorder(page: Page, ids: string[], mode: ZOrder) {
  for (const id of topLevelOnly(page, ids)) {
    const n = page.nodes[id];
    const sib = siblingsOf(page, n);
    const i = sib.indexOf(id);
    sib.splice(i, 1);
    let j = i;
    if (mode === 'forward') j = Math.min(sib.length, i + 1);
    if (mode === 'backward') j = Math.max(0, i - 1);
    if (mode === 'front') j = sib.length;
    if (mode === 'back') j = 0;
    sib.splice(j, 0, id);
  }
}

/** Deep-clones nodes (with descendants) and inserts the copies above the originals. Returns new top ids. */
export function duplicateNodes(page: Page, ids: string[], dx = 16, dy = 16): string[] {
  const top = topLevelOnly(page, ids);
  const out: string[] = [];
  for (const id of top) {
    const src = page.nodes[id];
    const copies = cloneSubtree(page, id);
    for (const c of copies) page.nodes[c.id] = c;
    const root = copies[0];
    root.parentId = src.parentId;
    const sib = siblingsOf(page, src);
    sib.splice(sib.indexOf(id) + 1, 0, root.id);
    moveNodes(page, [root.id], dx, dy);
    out.push(root.id);
  }
  return out;
}

/** Deep clone that also works on immer drafts. */
export function plainClone<T>(v: T): T {
  return structuredClone(isDraft(v) ? current(v as any) : v) as T;
}

/** Clones a subtree with fresh ids. First element is the clone of `id`. */
export function cloneSubtree(page: Page, id: string, idMap = new Map<string, string>()): SceneNode[] {
  const src = page.nodes[id];
  const copy: any = plainClone(src);
  copy.id = uid();
  idMap.set(id, copy.id);
  const out: SceneNode[] = [copy];
  if (isContainer(src)) {
    copy.children = [];
    for (const c of src.children) {
      const sub = cloneSubtree(page, c, idMap);
      sub[0].parentId = copy.id;
      copy.children.push(sub[0].id);
      out.push(...sub);
    }
  }
  return out;
}

/** Serialises nodes for the clipboard (absolute coordinates preserved). */
export function copyNodes(page: Page, ids: string[]): SceneNode[][] {
  return topLevelOnly(page, ids).map((id) => [page.nodes[id], ...descendants(page, id).map((d) => page.nodes[d])].map((n) => plainClone(n)));
}

export function pasteNodes(page: Page, clip: SceneNode[][], dx = 20, dy = 20, parentId: string | null = null): string[] {
  const out: string[] = [];
  for (const subtree of clip) {
    const idMap = new Map<string, string>();
    for (const n of subtree) idMap.set(n.id, uid());
    const rootOld = subtree[0].id;
    for (const n of subtree) {
      const c: any = plainClone(n);
      c.id = idMap.get(n.id);
      c.parentId = n.id === rootOld ? null : idMap.get(n.parentId!) ?? null;
      if (isContainer(c)) c.children = c.children.map((k: string) => idMap.get(k)).filter((k: string | undefined): k is string => !!k);
      page.nodes[c.id] = c;
    }
    const newRoot = idMap.get(rootOld)!;
    const parent = parentId ? page.nodes[parentId] : null;
    if (isContainer(parent ?? undefined)) {
      (parent as ContainerNode).children.push(newRoot);
      page.nodes[newRoot].parentId = parentId;
    } else page.rootIds.push(newRoot);
    moveNodes(page, [newRoot], dx, dy);
    out.push(newRoot);
  }
  return out;
}

// ---------- Alignment ----------

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

export function alignNodes(page: Page, ids: string[], mode: AlignMode) {
  const top = topLevelOnly(page, ids);
  let ref: Rect | null;
  if (top.length === 1) {
    const n = page.nodes[top[0]];
    const parent = n.parentId ? page.nodes[n.parentId] : null;
    ref = parent?.type === 'frame' ? { x: parent.x, y: parent.y, width: parent.width, height: parent.height } : null;
  } else ref = selectionBounds(page, top);
  if (!ref) return;
  for (const id of top) {
    const b = nodeBounds(page, page.nodes[id]);
    let dx = 0,
      dy = 0;
    if (mode === 'left') dx = ref.x - b.x;
    if (mode === 'hcenter') dx = ref.x + ref.width / 2 - (b.x + b.width / 2);
    if (mode === 'right') dx = ref.x + ref.width - (b.x + b.width);
    if (mode === 'top') dy = ref.y - b.y;
    if (mode === 'vcenter') dy = ref.y + ref.height / 2 - (b.y + b.height / 2);
    if (mode === 'bottom') dy = ref.y + ref.height - (b.y + b.height);
    moveNodes(page, [id], dx, dy);
  }
}

export function distributeNodes(page: Page, ids: string[], axis: 'x' | 'y') {
  const top = topLevelOnly(page, ids);
  if (top.length < 3) return;
  const items = top.map((id) => ({ id, b: nodeBounds(page, page.nodes[id]) }));
  items.sort((a, b) => (axis === 'x' ? a.b.x - b.b.x : a.b.y - b.b.y));
  const first = items[0].b;
  const last = items[items.length - 1].b;
  const total = items.reduce((s, i) => s + (axis === 'x' ? i.b.width : i.b.height), 0);
  const span = axis === 'x' ? last.x + last.width - first.x : last.y + last.height - first.y;
  const gap = (span - total) / (items.length - 1);
  let cur = axis === 'x' ? first.x : first.y;
  for (const it of items) {
    const pos = axis === 'x' ? it.b.x : it.b.y;
    moveNodes(page, [it.id], axis === 'x' ? cur - pos : 0, axis === 'y' ? cur - pos : 0);
    cur += (axis === 'x' ? it.b.width : it.b.height) + gap;
  }
}

// ---------- Pages ----------

export function addPage(doc: NovaDocument, name?: string): string {
  const p = createPage(name ?? `Seite ${doc.pages.length + 1}`);
  doc.pages.push(p);
  doc.activePageId = p.id;
  return p.id;
}

export function deletePage(doc: NovaDocument, id: string) {
  if (doc.pages.length <= 1) throw new Error('Die letzte Seite kann nicht gelöscht werden');
  doc.pages = doc.pages.filter((p) => p.id !== id);
  if (doc.activePageId === id) doc.activePageId = doc.pages[0].id;
}

// ---------- Frame detection ----------

/** Topmost frame on the page whose box contains the point (for auto-parenting). */
export function frameAt(page: Page, x: number, y: number, exclude: Set<string> = new Set()): string | null {
  const all = flatten(page).filter((n) => n.type === 'frame' && n.visible && !n.instanceOf && !exclude.has(n.id));
  for (let i = all.length - 1; i >= 0; i--) {
    const f = all[i];
    if (x >= f.x && x <= f.x + f.width && y >= f.y && y <= f.y + f.height) return f.id;
  }
  return null;
}

// ---------- 2D → 3D ----------

/**
 * Builds an extrusion object from a 2D node. The outline is centred and scaled so
 * that the larger side becomes `size` world units; y is flipped (SVG y-down → 3D y-up).
 */
export function extrudeFromNode(node: SceneNode, depth = 0.4, size = 2): ExtrudeObject3D | null {
  const outline = nodeOutline(node);
  if (!outline || outline.length < 3) return null;
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  const scale = size / Math.max(node.width, node.height, 1);
  const shape = outline.map((p) => ({ x: (p.x - cx) * scale, y: -(p.y - cy) * scale }));
  const color =
    node.fill.type === 'solid' ? node.fill.color : node.fill.type === 'linear' ? node.fill.stops[0]?.color ?? '#e6e8ee' : node.stroke.type === 'solid' ? node.stroke.color : '#e6e8ee';
  return {
    id: uid('o3'),
    name: `${node.name} (3D)`,
    kind: 'extrude',
    shape,
    depth,
    bevel: 0.02,
    sourceNodeId: node.id,
    position: [0, (node.height * scale) / 2 + 0.01, 0],
    rotation: [0, (-node.rotation * Math.PI) / 180, 0],
    scale: [1, 1, 1],
    visible: true,
    castShadow: true,
    material: { color, metalness: 0.2, roughness: 0.4, emissive: '#000000', opacity: 1, wireframe: false, textureAssetId: null },
  };
}

export function add3D(doc: NovaDocument, obj: Object3D) {
  doc.scene3d.objects[obj.id] = obj;
  doc.scene3d.order.push(obj.id);
}

export function delete3D(doc: NovaDocument, ids: string[]) {
  for (const id of ids) delete doc.scene3d.objects[id];
  doc.scene3d.order = doc.scene3d.order.filter((id) => !ids.includes(id));
}

export function duplicate3D(doc: NovaDocument, ids: string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const o = doc.scene3d.objects[id];
    if (!o) continue;
    const c = plainClone(o) as Object3D;
    c.id = uid('o3');
    c.name = `${o.name} Kopie`;
    c.position = [o.position[0] + 0.6, o.position[1], o.position[2] + 0.6];
    add3D(doc, c);
    out.push(c.id);
  }
  return out;
}

// ---------- Readable defaults ----------

function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const v = parseInt(m[1], 16);
  const ch = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** Default text colour that stays readable on the nearest container's (frame) fill. */
export function readableTextColor(page: Page, parentId: string | null): string {
  let cur = parentId ? page.nodes[parentId] : undefined;
  while (cur) {
    if (cur.type === 'frame' && cur.fill.type === 'solid') return luminance(cur.fill.color) > 0.45 ? '#16161d' : '#f4f4f8';
    cur = cur.parentId ? page.nodes[cur.parentId] : undefined;
  }
  const bg = page.background;
  return bg && luminance(bg) > 0.45 ? '#16161d' : '#f4f4f8';
}
