// Figma-style auto layout. `computeAutoLayout` is a pure function (unit
// tested); `layoutFrame` / `layoutPage` apply it to a page inside an immer
// draft. The editor store runs `layoutPage` after every edit, so auto-layout
// frames stay consistent no matter which operation (UI, AI tool) changed them.

import { createNode } from './factory';
import { nodeBounds, selectionBounds, type Rect, type Vec } from './geometry';
import { addNode, ancestors, autoSizeText, fitGroup, flatten, isAutoLayout, isContainer, isInstance, reparent, setNodeBox, siblingsOf, topLevelOnly } from './ops';
import type { AutoLayout, FrameNode, Page, SceneNode, SizingMode } from './types';

export const DEFAULT_LAYOUT: AutoLayout = {
  mode: 'vertical',
  gap: 16,
  padding: { t: 16, r: 16, b: 16, l: 16 },
  align: 'start',
  crossAlign: 'start',
  wrap: false,
};

export interface LayoutItem {
  width: number;
  height: number;
  widthMode?: SizingMode;
  heightMode?: SizingMode;
}

export interface LayoutResult {
  width: number;
  height: number;
  /** Child boxes relative to the frame's top-left corner, in input order. */
  boxes: Rect[];
}

/**
 * Computes frame size and child boxes for an auto-layout frame.
 * - main axis: fixed children keep their size, fill children share the rest
 * - hug frames shrink/grow to their content (+ padding)
 * - crossAlign 'stretch' or child cross mode 'fill' stretches on the cross axis
 */
export function computeAutoLayout(layout: AutoLayout, frame: LayoutItem, items: LayoutItem[]): LayoutResult {
  const horizontal = layout.mode !== 'vertical';
  const p = layout.padding;
  const padMain0 = horizontal ? p.l : p.t;
  const padMain1 = horizontal ? p.r : p.b;
  const padCross0 = horizontal ? p.t : p.l;
  const padCross1 = horizontal ? p.b : p.r;
  const mainOf = (it: LayoutItem) => (horizontal ? it.width : it.height);
  const crossOf = (it: LayoutItem) => (horizontal ? it.height : it.width);
  const mainMode = (it: LayoutItem) => (horizontal ? it.widthMode : it.heightMode) ?? 'fixed';
  const crossMode = (it: LayoutItem) => (horizontal ? it.heightMode : it.widthMode) ?? 'fixed';
  const hugMain = mainMode(frame) === 'hug';
  const hugCross = crossMode(frame) === 'hug';
  const gap = Math.max(0, layout.gap);
  const frameMain = mainOf(frame);
  const availMain = frameMain - padMain0 - padMain1;

  // Split into lines (wrap only makes sense with a fixed main size).
  const lines: number[][] = [];
  if (layout.wrap && !hugMain && items.length) {
    let cur: number[] = [];
    let used = 0;
    items.forEach((it, i) => {
      const m = mainOf(it);
      if (cur.length && used + gap + m > availMain + 0.01) {
        lines.push(cur);
        cur = [];
        used = 0;
      }
      used += (cur.length ? gap : 0) + m;
      cur.push(i);
    });
    lines.push(cur);
  } else lines.push(items.map((_, i) => i));

  const wrapping = lines.length > 1 || !!layout.wrap;
  const mainSize: number[] = items.map(mainOf);
  // Main-axis sizes per line (fill shares remaining space; not in hug frames or wrapped rows).
  let contentMain = 0;
  for (const line of lines) {
    const fills = line.filter((i) => mainMode(items[i]) === 'fill' && !hugMain && !wrapping);
    const fixedSum = line.filter((i) => !fills.includes(i)).reduce((s, i) => s + mainSize[i], 0);
    const gaps = gap * Math.max(0, line.length - 1);
    if (fills.length) {
      const each = Math.max(1, (availMain - fixedSum - gaps) / fills.length);
      for (const i of fills) mainSize[i] = each;
    }
    contentMain = Math.max(contentMain, line.reduce((s, i) => s + mainSize[i], 0) + gaps);
  }
  const outMain = hugMain ? Math.max(1, contentMain + padMain0 + padMain1) : frameMain;
  const innerMain = outMain - padMain0 - padMain1;

  // Cross axis: line thickness = largest non-stretched child.
  const lineCross = lines.map((line) => line.reduce((m, i) => Math.max(m, crossOf(items[i])), 0));
  const contentCross = lineCross.reduce((s, c) => s + c, 0) + gap * Math.max(0, lines.length - 1);
  const outCross = hugCross ? Math.max(1, contentCross + padCross0 + padCross1) : crossOf(frame);
  const innerCross = outCross - padCross0 - padCross1;

  const boxes: Rect[] = new Array(items.length);
  let crossCursor = padCross0;
  lines.forEach((line, li) => {
    const thickness = lines.length > 1 ? lineCross[li] : innerCross;
    const sizes = line.map((i) => mainSize[i]);
    const total = sizes.reduce((s, v) => s + v, 0);
    let g = gap;
    let cursor = padMain0;
    const free = innerMain - total - gap * Math.max(0, line.length - 1);
    if (layout.align === 'space-between' && line.length > 1) g = Math.max(gap, (innerMain - total) / (line.length - 1));
    else if (layout.align === 'center') cursor += free / 2;
    else if (layout.align === 'end') cursor += free;
    line.forEach((i, k) => {
      const it = items[i];
      const stretch = layout.crossAlign === 'stretch' || crossMode(it) === 'fill';
      const c = stretch ? Math.max(1, thickness) : crossOf(it);
      let off = crossCursor;
      if (!stretch) {
        if (layout.crossAlign === 'center') off += (thickness - c) / 2;
        else if (layout.crossAlign === 'end') off += thickness - c;
      }
      const m = sizes[k];
      boxes[i] = horizontal ? { x: cursor, y: off, width: m, height: c } : { x: off, y: cursor, width: c, height: m };
      cursor += m + g;
    });
    crossCursor += thickness + gap;
  });

  return horizontal ? { width: outMain, height: outCross, boxes } : { width: outCross, height: outMain, boxes };
}

function boxOf(page: Page, n: SceneNode): Rect {
  return n.type === 'group' ? nodeBounds(page, n) : { x: n.x, y: n.y, width: n.width, height: n.height };
}

/** Lays out the direct children of one auto-layout frame (non-recursive). */
export function layoutFrame(page: Page, id: string) {
  const f = page.nodes[id];
  if (!isAutoLayout(f) || f.instanceOf) return;
  const kids = f.children.map((c) => page.nodes[c]).filter((n): n is SceneNode => !!n && n.visible);
  for (const k of kids) if (k.type === 'text' && k.widthMode === 'hug') autoSizeText(k);
  const items = kids.map((k) => {
    const b = boxOf(page, k);
    return { width: b.width, height: b.height, widthMode: k.widthMode, heightMode: k.heightMode };
  });
  const res = computeAutoLayout(f.layout!, { width: f.width, height: f.height, widthMode: f.widthMode, heightMode: f.heightMode }, items);
  if (Math.abs(res.width - f.width) > 0.01) f.width = res.width;
  if (Math.abs(res.height - f.height) > 0.01) f.height = res.height;
  kids.forEach((k, i) => {
    const b = res.boxes[i];
    setNodeBox(page, k.id, { x: f.x + b.x, y: f.y + b.y, width: b.width, height: b.height });
  });
  for (const a of ancestors(page, id)) if (page.nodes[a]?.type === 'group') fitGroup(page, a);
}

/** Re-runs auto layout for every auto-layout frame on the page (bottom-up for hug, then top-down for fill). */
export function layoutPage(page: Page) {
  const frames = flatten(page).filter((n) => isAutoLayout(n) && !n.instanceOf);
  if (!frames.length) return;
  for (let i = frames.length - 1; i >= 0; i--) layoutFrame(page, frames[i].id);
  for (const f of frames) layoutFrame(page, f.id);
}

/** Sets (or removes with mode 'none') auto layout on a frame. */
export function setAutoLayout(page: Page, id: string, patch: Omit<Partial<AutoLayout>, 'padding'> & { padding?: Partial<AutoLayout['padding']> }) {
  const f = page.nodes[id];
  if (f?.type !== 'frame') throw new Error('Auto-Layout geht nur für Frames');
  if (f.instanceOf) throw new Error('Instanzen übernehmen das Layout der Hauptkomponente');
  const base = f.layout ?? { ...DEFAULT_LAYOUT, padding: { ...DEFAULT_LAYOUT.padding } };
  f.layout = { ...base, ...patch, padding: { ...base.padding, ...(patch.padding ?? {}) } };
  if (f.layout.mode === 'none') return;
  layoutPage(page);
}

/** Moves `id` inside its auto-layout parent to the slot nearest to `pt`. Returns true if it is in such a parent. */
export function moveInAutoLayout(page: Page, id: string, pt: Vec): boolean {
  const n = page.nodes[id];
  const parent = n?.parentId ? page.nodes[n.parentId] : null;
  if (!isAutoLayout(parent)) return false;
  const arr = parent.children;
  const from = arr.indexOf(id);
  if (from < 0) return false;
  arr.splice(from, 1);
  const horizontal = parent.layout!.mode === 'horizontal';
  let idx = 0;
  arr.forEach((cid, i) => {
    const c = page.nodes[cid];
    if (!c) return;
    const b = boxOf(page, c);
    let before: boolean;
    if (parent.layout!.wrap) {
      before = horizontal
        ? b.y + b.height < pt.y || (b.y <= pt.y && b.x + b.width / 2 < pt.x)
        : b.x + b.width < pt.x || (b.x <= pt.x && b.y + b.height / 2 < pt.y);
    } else before = horizontal ? b.x + b.width / 2 < pt.x : b.y + b.height / 2 < pt.y;
    if (before) idx = i + 1;
  });
  arr.splice(idx, 0, id);
  return true;
}

/**
 * Shift+A: adds auto layout to a single frame, or wraps the selection in a new
 * auto-layout frame (direction and gap guessed from the current arrangement).
 */
export function wrapInAutoLayout(page: Page, ids: string[]): string | null {
  const top = topLevelOnly(page, ids);
  if (!top.length) return null;
  const single = top.length === 1 ? page.nodes[top[0]] : null;
  if (single?.type === 'frame' && !single.instanceOf && !isAutoLayout(single)) {
    const kids = single.children.map((c) => page.nodes[c]).filter(Boolean);
    const guess = guessDirection(page, kids);
    const pad = kids.length ? padFor(page, single, kids) : DEFAULT_LAYOUT.padding;
    // Order children by their current position along the chosen axis.
    single.children.sort((a, b) => {
      const A = boxOf(page, page.nodes[a]);
      const B = boxOf(page, page.nodes[b]);
      return guess.mode === 'horizontal' ? A.x - B.x : A.y - B.y;
    });
    single.layout = { ...DEFAULT_LAYOUT, mode: guess.mode, gap: guess.gap, padding: pad };
    if (kids.length) {
      single.widthMode = 'hug';
      single.heightMode = 'hug';
    }
    layoutPage(page);
    return single.id;
  }
  const nodes = top.map((i) => page.nodes[i]);
  const b = selectionBounds(page, top)!;
  const guess = guessDirection(page, nodes);
  const first = nodes[0];
  const sib = siblingsOf(page, first);
  const at = Math.max(...top.map((i) => sib.indexOf(i)));
  const parentId = first.parentId && isContainer(page.nodes[first.parentId]) ? first.parentId : null;
  const frame = createNode('frame', {
    name: 'Auto-Layout',
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    fill: { type: 'none' },
    clip: false,
    layout: { ...DEFAULT_LAYOUT, mode: guess.mode, gap: guess.gap, padding: { t: 0, r: 0, b: 0, l: 0 } },
    widthMode: 'hug',
    heightMode: 'hug',
  }) as FrameNode;
  addNode(page, frame, parentId, at + 1);
  const ordered = [...top].sort((a, c) => {
    const A = boxOf(page, page.nodes[a]);
    const C = boxOf(page, page.nodes[c]);
    return guess.mode === 'horizontal' ? A.x - C.x : A.y - C.y;
  });
  reparent(page, ordered, frame.id);
  layoutPage(page);
  return frame.id;
}

function guessDirection(page: Page, nodes: SceneNode[]): { mode: 'horizontal' | 'vertical'; gap: number } {
  if (nodes.length < 2) return { mode: 'vertical', gap: DEFAULT_LAYOUT.gap };
  const bs = nodes.map((n) => boxOf(page, n));
  const cx = bs.map((b) => b.x + b.width / 2);
  const cy = bs.map((b) => b.y + b.height / 2);
  const spreadX = Math.max(...cx) - Math.min(...cx);
  const spreadY = Math.max(...cy) - Math.min(...cy);
  const mode = spreadX > spreadY ? 'horizontal' : 'vertical';
  const sorted = [...bs].sort((a, b) => (mode === 'horizontal' ? a.x - b.x : a.y - b.y));
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    gaps.push(mode === 'horizontal' ? sorted[i].x - (prev.x + prev.width) : sorted[i].y - (prev.y + prev.height));
  }
  const avg = gaps.reduce((s, g) => s + g, 0) / gaps.length;
  return { mode, gap: Math.max(0, Math.round(avg)) };
}

function padFor(page: Page, f: FrameNode, kids: SceneNode[]) {
  const b = selectionBounds(page, kids.map((k) => k.id))!;
  const r = (v: number) => Math.max(0, Math.round(v));
  return { t: r(b.y - f.y), l: r(b.x - f.x), r: r(f.x + f.width - (b.x + b.width)), b: r(f.y + f.height - (b.y + b.height)) };
}

export { isAutoLayout, isInstance };
