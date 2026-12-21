// Components & instances (Figma-like, deliberately simple):
// - a main component is a frame with `isComponent: true`
// - an instance is a frame with `instanceOf: <mainId>` and no own children;
//   its content is resolved from the main component at render time, with
//   per-instance overrides keyed by the main child's id.
// Editing the main therefore updates every instance automatically.

import { layoutPage } from './autolayout';
import { createNode, uid } from './factory';
import { nodeBounds } from './geometry';
import { addNode, autoSizeText, descendants, isAutoLayout, isContainer, moveNodes, plainClone, reparent, resizeNode, siblingsOf } from './ops';
import type { FrameNode, InstanceOverride, NovaDocument, Page, SceneNode } from './types';

export interface ComponentInfo {
  id: string;
  name: string;
  pageId: string;
  width: number;
  height: number;
}

export function findMain(pages: Page[], mainId: string): { page: Page; node: FrameNode } | null {
  for (const page of pages) {
    const n = page.nodes[mainId];
    if (n?.type === 'frame' && n.isComponent) return { page, node: n };
  }
  return null;
}

export function listComponents(doc: NovaDocument): ComponentInfo[] {
  const out: ComponentInfo[] = [];
  for (const p of doc.pages)
    for (const n of Object.values(p.nodes)) if (n.type === 'frame' && n.isComponent) out.push({ id: n.id, name: n.name, pageId: p.id, width: n.width, height: n.height });
  return out;
}

/** Turns a frame/group (or any layer, by wrapping it) into a main component. Returns its id. */
export function createComponent(page: Page, id: string): string {
  const n = page.nodes[id] as any;
  if (!n) throw new Error(`Objekt ${id} existiert nicht`);
  if (n.type === 'frame') {
    if (n.instanceOf) throw new Error('Eine Instanz kann keine Hauptkomponente werden – zuerst lösen');
    n.isComponent = true;
    return id;
  }
  if (n.type === 'group') {
    // Groups become component frames in place (children keep their page coordinates).
    const b = nodeBounds(page, n);
    Object.assign(n, { type: 'frame', radius: 0, clip: false, fill: { type: 'none' }, isComponent: true, x: b.x, y: b.y, width: b.width, height: b.height });
    return id;
  }
  const b = nodeBounds(page, n);
  const sib = siblingsOf(page, n);
  const frame = createNode('frame', { name: n.name, x: b.x, y: b.y, width: b.width, height: b.height, fill: { type: 'none' }, clip: false, isComponent: true });
  addNode(page, frame, n.parentId && isContainer(page.nodes[n.parentId]) ? n.parentId : null, sib.indexOf(id) + 1);
  reparent(page, [id], frame.id);
  return frame.id;
}

/** Inserts an instance of a main component. */
export function createInstance(doc: NovaDocument, page: Page, mainId: string, at?: { x: number; y: number }, parentId: string | null = null): string {
  const m = findMain(doc.pages, mainId);
  if (!m) throw new Error(`"${mainId}" ist keine Hauptkomponente`);
  const main = m.node;
  // Never place an instance inside its own main component (would be a cycle).
  if (parentId && m.page.id === page.id && (parentId === mainId || ancestorsIn(page, parentId).includes(mainId))) parentId = main.parentId;
  const inst = createNode('frame', {
    name: main.name,
    x: at?.x ?? main.x + main.width + 40,
    y: at?.y ?? main.y,
    width: main.width,
    height: main.height,
    fill: plainClone(main.fill),
    stroke: plainClone(main.stroke),
    radius: main.radius,
    clip: main.clip,
    shadow: main.shadow ? plainClone(main.shadow) : null,
    instanceOf: mainId,
    overrides: {},
  });
  addNode(page, inst, parentId);
  return inst.id;
}

function ancestorsIn(page: Page, id: string): string[] {
  const out: string[] = [];
  let cur = page.nodes[id]?.parentId;
  while (cur) {
    out.push(cur);
    cur = page.nodes[cur]?.parentId ?? null;
  }
  return out;
}

export const virtualId = (instId: string, mainChildId: string) => `${instId}~${mainChildId}`;

export interface ResolvedInstance {
  page: Page;
  root: FrameNode;
}

/**
 * Builds the instance's content as a virtual page: a clone of the main
 * subtree moved to the instance's position, overrides applied, then resized
 * to the instance box (constraints / auto layout). Ids of virtual children
 * are `<instanceId>~<mainChildId>`; the root keeps the instance id.
 */
export function resolveInstance(pages: Page[], inst: FrameNode): ResolvedInstance | null {
  if (!inst.instanceOf) return null;
  const m = findMain(pages, inst.instanceOf);
  if (!m) return null;
  const src = m.page;
  const main = m.node;
  const vid = (mid: string) => (mid === main.id ? inst.id : virtualId(inst.id, mid));
  const nodes: Record<string, SceneNode> = {};
  for (const mid of [main.id, ...descendants(src, main.id)]) {
    const c: any = plainClone(src.nodes[mid]);
    c.id = vid(mid);
    c.parentId = mid === main.id ? null : vid(c.parentId);
    if (Array.isArray(c.children)) c.children = c.children.filter((k: string) => src.nodes[k]).map(vid);
    nodes[c.id] = c;
  }
  const root = nodes[inst.id] as FrameNode;
  delete root.isComponent;
  root.name = inst.name;
  root.parentId = inst.parentId;
  root.rotation = inst.rotation;
  root.opacity = inst.opacity;
  root.visible = inst.visible;
  root.locked = inst.locked;
  root.blendMode = inst.blendMode;
  if (inst.widthMode === 'fixed' || inst.widthMode === 'fill') root.widthMode = 'fixed';
  if (inst.heightMode === 'fixed' || inst.heightMode === 'fill') root.heightMode = 'fixed';
  const vpage: Page = { id: 'virtual', name: '', background: '', nodes, rootIds: [inst.id] };
  // Parent ids outside the virtual page would confuse group refits.
  root.parentId = null;
  moveNodes(vpage, [inst.id], inst.x - main.x, inst.y - main.y);
  for (const [mid, o] of Object.entries(inst.overrides ?? {})) {
    const v = nodes[vid(mid)] as any;
    if (!v) continue;
    if (o.visible !== undefined) v.visible = o.visible;
    if (o.fill) {
      v.fill = o.fill;
      delete v.fillStyleId;
    }
    if (o.text !== undefined && v.type === 'text') {
      v.text = o.text;
      const parent = v.parentId ? nodes[v.parentId] : null;
      if (isAutoLayout(parent) || v.widthMode === 'hug') autoSizeText(v);
    }
  }
  const hugW = isAutoLayout(root) && root.widthMode === 'hug';
  const hugH = isAutoLayout(root) && root.heightMode === 'hug';
  if (!hugW || !hugH) {
    const target = { x: inst.x, y: inst.y, width: hugW ? root.width : inst.width, height: hugH ? root.height : inst.height };
    if (target.width !== root.width || target.height !== root.height) resizeNode(vpage, inst.id, target);
  }
  layoutPage(vpage);
  return { page: vpage, root };
}

// Render-time cache: re-resolve only when the instance node or the main's page changed.
const cache = new WeakMap<FrameNode, { mainPage: Page | undefined; result: ResolvedInstance | null }>();
export function resolveInstanceCached(pages: Page[], inst: FrameNode): ResolvedInstance | null {
  const mainPage = pages.find((p) => p.nodes[inst.instanceOf!]);
  const hit = cache.get(inst);
  if (hit && hit.mainPage === mainPage) return hit.result;
  let result: ResolvedInstance | null = null;
  try {
    result = resolveInstance(pages, inst);
  } catch {
    result = null;
  }
  cache.set(inst, { mainPage, result });
  return result;
}

/** Keeps instance boxes in sync with hugging main components (call after edits). */
export function syncInstanceSizes(pages: Page[], page: Page) {
  for (const n of Object.values(page.nodes)) {
    if (n.type !== 'frame' || !n.instanceOf) continue;
    const m = findMain(pages, n.instanceOf);
    if (!m || !isAutoLayout(m.node)) continue;
    const hugW = m.node.widthMode === 'hug' && n.widthMode !== 'fixed' && n.widthMode !== 'fill';
    const hugH = m.node.heightMode === 'hug' && n.heightMode !== 'fixed' && n.heightMode !== 'fill';
    if (!hugW && !hugH) continue;
    const r = resolveInstance(pages, plainClone(n));
    if (!r) continue;
    if (hugW && Math.abs(r.root.width - n.width) > 0.01) n.width = r.root.width;
    if (hugH && Math.abs(r.root.height - n.height) > 0.01) n.height = r.root.height;
  }
}

/** Sets (merges) an override; `null` values remove that override key. */
export function setInstanceOverride(page: Page, instId: string, mainChildId: string, patch: { text?: string | null; fill?: InstanceOverride['fill'] | null; visible?: boolean | null }) {
  const inst = page.nodes[instId];
  if (inst?.type !== 'frame' || !inst.instanceOf) throw new Error(`"${instId}" ist keine Instanz`);
  inst.overrides ??= {};
  const cur: any = { ...(inst.overrides[mainChildId] ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) delete cur[k];
    else cur[k] = v;
  }
  if (Object.keys(cur).length) inst.overrides[mainChildId] = cur;
  else delete inst.overrides[mainChildId];
}

export function resetOverrides(page: Page, instId: string) {
  const inst = page.nodes[instId];
  if (inst?.type === 'frame' && inst.instanceOf) inst.overrides = {};
}

/** Converts an instance into a regular frame with real (editable) children. */
export function detachInstance(doc: NovaDocument, page: Page, instId: string): string {
  const inst = page.nodes[instId];
  if (inst?.type !== 'frame' || !inst.instanceOf) throw new Error(`"${instId}" ist keine Instanz`);
  const r = resolveInstance(doc.pages, plainClone(inst));
  if (!r) {
    // Main is gone: keep an empty frame.
    delete inst.instanceOf;
    delete inst.overrides;
    return instId;
  }
  const idMap = new Map<string, string>();
  for (const vid of Object.keys(r.page.nodes)) idMap.set(vid, vid === instId ? instId : uid());
  for (const v of Object.values(r.page.nodes)) {
    if (v.id === instId) continue;
    const c: any = v;
    c.id = idMap.get(v.id);
    c.parentId = idMap.get(v.parentId!) ?? instId;
    if (Array.isArray(c.children)) c.children = c.children.map((k: string) => idMap.get(k)).filter(Boolean);
    page.nodes[c.id] = c;
  }
  const root: any = r.root;
  const keep = { id: instId, parentId: inst.parentId, name: inst.name, meta: inst.meta, constraints: inst.constraints, widthMode: inst.widthMode, heightMode: inst.heightMode };
  const target: any = page.nodes[instId];
  for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, root, keep, { children: root.children.map((k: string) => idMap.get(k)).filter(Boolean) });
  delete target.instanceOf;
  delete target.overrides;
  delete target.isComponent;
  for (const k of Object.keys(target)) if (target[k] === undefined) delete target[k];
  return instId;
}

/** Before deleting main components, detach their instances so nothing breaks. */
export function detachInstancesOfDeleted(doc: NovaDocument, page: Page, ids: string[]) {
  const mains = new Set<string>();
  const dying = new Set<string>();
  for (const id of ids) {
    for (const x of [id, ...descendants(page, id)]) {
      dying.add(x);
      const n = page.nodes[x];
      if (n?.type === 'frame' && n.isComponent) mains.add(x);
    }
  }
  if (!mains.size) return;
  for (const p of doc.pages)
    for (const n of Object.values(p.nodes))
      if (n.type === 'frame' && n.instanceOf && mains.has(n.instanceOf) && !(p === page && dying.has(n.id))) detachInstance(doc, p, n.id);
}

/** Main-component children that can be overridden (for panels and the AI context). */
export function overridableChildren(doc: NovaDocument, inst: FrameNode): SceneNode[] {
  const m = inst.instanceOf ? findMain(doc.pages, inst.instanceOf) : null;
  if (!m) return [];
  return descendants(m.page, m.node.id).map((i) => m.page.nodes[i]).filter(Boolean);
}
