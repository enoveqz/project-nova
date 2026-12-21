import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createNode } from '../core/factory';
import { nodeBounds, normalizeRect, rectsIntersect, rotatePoint, selectionBounds, snapRect, type Rect, type Vec } from '../core/geometry';
import {
  activePage,
  addNode,
  ancestors,
  autoSizeText,
  deleteNodes,
  descendants,
  duplicateNodes,
  fitPath,
  flatten,
  frameAt,
  isContainer,
  reparent,
  resizeNode,
  topLevelOnly,
  updateNode,
  readableTextColor,
} from '../core/ops';
import type { NovaDocument, Page, PathNode, SceneNode, TextNode } from '../core/types';
import { PageContent } from '../render/NodeView';
import { moveInAutoLayout } from '../core/autolayout';
import { isAutoLayout } from '../core/ops';
import { useEditor, type Tool } from '../store/editor';
import { importImageFile, importSvgText } from './actions';
import { ContextMenu } from './ContextMenu';

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CURSORS: Record<Handle, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'marquee'; start: Vec; additive: string[] }
  | { kind: 'move'; start: Vec; ids: string[]; base: Rect; others: Rect[]; moved: boolean; dup: boolean }
  | { kind: 'resize'; handle: Handle; start: Vec; ids: string[]; base: Rect; nodeBase: Record<string, SceneNode> }
  | { kind: 'rotate'; id: string; center: Vec; startAngle: number; base: number }
  | { kind: 'draw'; tool: Tool; start: Vec; id: string; parentId: string | null }
  | { kind: 'penHandle'; id: string };

const DRAW_TOOLS: Tool[] = ['rect', 'ellipse', 'polygon', 'star', 'line', 'frame'];
/** Pages with the default background follow the app theme on screen (exports keep the stored colour). */
const DEFAULT_PAGE_BG = '#111215';

/** Resolves which node a click on a leaf should select (Figma-like group semantics). */
function selectable(page: Page, leafId: string, deep: boolean): string | null {
  const leaf = page.nodes[leafId];
  if (!leaf) return null;
  if (deep) return leaf.locked ? null : leafId;
  let candidate = leafId;
  for (const a of ancestors(page, leafId)) {
    const n = page.nodes[a];
    if (n.type === 'frame') break;
    if (n.type === 'group') candidate = a;
  }
  const c = page.nodes[candidate];
  if (c.locked || ancestors(page, candidate).some((a) => page.nodes[a].locked)) return null;
  return candidate;
}

function applyHandle(base: Rect, h: Handle, dx: number, dy: number, keepRatio: boolean, fromCenter: boolean): Rect {
  let { x, y, width: w, height: hh } = base;
  const k = fromCenter ? 2 : 1;
  if (h.includes('e')) w = base.width + dx * k;
  if (h.includes('w')) {
    w = base.width - dx * k;
    x = base.x + dx;
  }
  if (h.includes('s')) hh = base.height + dy * k;
  if (h.includes('n')) {
    hh = base.height - dy * k;
    y = base.y + dy;
  }
  if (keepRatio && base.width && base.height) {
    const r = base.width / base.height;
    if (h === 'n' || h === 's') w = hh * r;
    else if (h === 'e' || h === 'w') hh = w / r;
    else if (Math.abs(w / base.width) > Math.abs(hh / base.height)) hh = w / r;
    else w = hh * r;
    if (h.includes('n')) y = base.y + base.height - hh;
    if (h.includes('w')) x = base.x + base.width - w;
    if (h === 'n' || h === 's') x = base.x + (base.width - w) / 2;
    if (h === 'e' || h === 'w') y = base.y + (base.height - hh) / 2;
  }
  if (fromCenter) {
    x = base.x + base.width / 2 - w / 2;
    y = base.y + base.height / 2 - hh / 2;
  }
  // Allow flipping by dragging past the opposite edge.
  if (w < 0) {
    x += w;
    w = -w;
  }
  if (hh < 0) {
    y += hh;
    hh = -hh;
  }
  return { x, y, width: Math.max(1, w), height: Math.max(1, hh) };
}

export function Canvas2D() {
  const rootRef = useRef<HTMLDivElement>(null);
  const doc = useEditor((s) => s.doc);
  const page = activePage(doc);
  const selection = useEditor((s) => s.selection);
  const viewport = useEditor((s) => s.viewport);
  const tool = useEditor((s) => s.tool);
  const editingTextId = useEditor((s) => s.editingTextId);
  const showGrid = useEditor((s) => s.showGrid);
  const showLayoutGrids = useEditor((s) => s.showLayoutGrids);
  const showRulers = useEditor((s) => s.showRulers);
  const snapping = useEditor((s) => s.snapping);

  const [gesture, setGesture] = useState<Gesture | null>(null);
  const gRef = useRef<Gesture | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [guides, setGuides] = useState<{ axis: 'x' | 'y'; pos: number; from: number; to: number }[]>([]);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [space, setSpace] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [penId, setPenId] = useState<string | null>(null);
  const [cursorPt, setCursorPt] = useState<Vec | null>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });

  const setG = (g: Gesture | null) => {
    gRef.current = g;
    setGesture(g);
  };

  // Track canvas size; centre the page origin on first mount.
  useEffect(() => {
    const el = rootRef.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    const s = useEditor.getState();
    if (s.viewport.x === 0 && s.viewport.y === 0) s.setViewport({ x: el.clientWidth / 2 - 400, y: 120 });
    return () => ro.disconnect();
  }, []);

  const toPage = useCallback(
    (clientX: number, clientY: number): Vec => {
      const r = rootRef.current!.getBoundingClientRect();
      const vp = useEditor.getState().viewport;
      return { x: (clientX - r.left - vp.x) / vp.zoom, y: (clientY - r.top - vp.y) / vp.zoom };
    },
    [],
  );
  const toScreen = (p: Vec) => ({ x: p.x * viewport.zoom + viewport.x, y: p.y * viewport.zoom + viewport.y });

  // ---------- Space-to-pan ----------
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target as HTMLElement)?.closest('input,textarea,[contenteditable]')) {
        setSpace(true);
        e.preventDefault();
      }
      if ((e.key === 'Enter' || e.key === 'Escape') && penId) finishPen();
    };
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  });

  // Finish an in-progress pen path when switching tools.
  useEffect(() => {
    if (tool !== 'pen' && penId) finishPen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);

  // ---------- Wheel: pan / zoom ----------
  useEffect(() => {
    const el = rootRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = useEditor.getState();
      const vp = s.viewport;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const mx = e.clientX - r.left;
        const my = e.clientY - r.top;
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
        const zoom = Math.min(64, Math.max(0.02, vp.zoom * factor));
        const k = zoom / vp.zoom;
        s.setViewport({ zoom, x: mx - (mx - vp.x) * k, y: my - (my - vp.y) * k });
      } else {
        const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
        const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
        const mul = e.deltaMode === 1 ? 20 : 1;
        s.setViewport({ x: vp.x - dx * mul, y: vp.y - dy * mul });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ---------- Pen tool ----------
  const finishPen = () => {
    const s = useEditor.getState();
    const id = penId;
    setPenId(null);
    if (!id) return;
    const n = activePage(s.doc).nodes[id] as PathNode | undefined;
    if (!n || n.points.length < 2) {
      s.cancel();
      return;
    }
    s.commit('Pfad zeichnen');
    s.setSelection([id]);
    s.setTool('select');
  };

  // ---------- Pointer handling ----------
  const onPointerDown = (e: React.PointerEvent) => {
    if (menu) setMenu(null);
    const s = useEditor.getState();
    if (s.editingTextId) return;
    const pt = toPage(e.clientX, e.clientY);
    (e.target as Element).setPointerCapture?.(e.pointerId);

    // Panning: middle mouse, space, or hand tool.
    if (e.button === 1 || space || s.tool === 'hand') {
      setG({ kind: 'pan', sx: e.clientX, sy: e.clientY, vx: s.viewport.x, vy: s.viewport.y });
      return;
    }
    if (e.button === 2) return; // context menu handles right click
    const page = activePage(s.doc);
    const target = e.target as Element;

    // Handles on the selection.
    const handle = target.closest('[data-handle]')?.getAttribute('data-handle');
    if (handle && s.tool === 'select') {
      const ids = topLevelOnly(page, s.selection);
      if (handle === 'rot') {
        const n = page.nodes[ids[0]];
        const c = { x: n.x + n.width / 2, y: n.y + n.height / 2 };
        s.begin();
        setG({ kind: 'rotate', id: n.id, center: c, startAngle: Math.atan2(pt.y - c.y, pt.x - c.x), base: n.rotation });
        return;
      }
      const base = selectionBounds(page, ids)!;
      const nodeBase: Record<string, SceneNode> = {};
      for (const id of ids) nodeBase[id] = page.nodes[id];
      s.begin();
      setG({ kind: 'resize', handle: handle as Handle, start: pt, ids, base, nodeBase });
      return;
    }

    // Pen tool: click adds points, click on first point closes.
    if (s.tool === 'pen') {
      if (!penId) {
        s.begin();
        const parent = frameAt(page, pt.x, pt.y);
        const n = createNode('path', { name: 'Pfad', points: [{ x: pt.x, y: pt.y }], closed: false, x: pt.x, y: pt.y, width: 1, height: 1 });
        s.preview((d) => {
          addNode(activePage(d), n, parent);
        });
        setPenId(n.id);
        setG({ kind: 'penHandle', id: n.id });
      } else {
        const n = page.nodes[penId] as PathNode;
        const first = n.points[0];
        const closeDist = 8 / s.viewport.zoom;
        if (n.points.length > 2 && Math.hypot(pt.x - first.x, pt.y - first.y) < closeDist) {
          s.preview((d) => {
            const p = activePage(d).nodes[penId] as PathNode;
            p.closed = true;
            if (p.fill.type === 'none') p.fill = { type: 'solid', color: '#0071e3' };
            fitPath(activePage(d), penId);
          });
          finishPen();
          return;
        }
        s.preview((d) => {
          const p = activePage(d).nodes[penId] as PathNode;
          p.points.push({ x: pt.x, y: pt.y });
          fitPath(activePage(d), penId);
        });
        setG({ kind: 'penHandle', id: penId });
      }
      return;
    }

    // Text tool: click creates and edits a text box.
    if (s.tool === 'text') {
      const parent = frameAt(page, pt.x, pt.y);
      const n = createNode('text', { text: 'Text', x: pt.x, y: pt.y - 16, fill: { type: 'solid', color: readableTextColor(page, parent) } });
      autoSizeText(n);
      s.apply('Text erstellen', (d) => {
        addNode(activePage(d), n, parent);
      });
      s.setSelection([n.id]);
      s.setTool('select');
      // Defer until the browser has finished its own mousedown focus handling.
      e.preventDefault();
      setTimeout(() => useEditor.getState().setEditingText(n.id), 0);
      return;
    }

    // Shape tools.
    if (DRAW_TOOLS.includes(s.tool)) {
      const parent = s.tool === 'frame' ? null : frameAt(page, pt.x, pt.y);
      const type = s.tool === 'frame' ? 'frame' : (s.tool as any);
      const n = createNode(type, {
        x: pt.x,
        y: pt.y,
        width: 1,
        height: 1,
        name: s.tool === 'frame' ? `Frame ${flatten(page).filter((x) => x.type === 'frame').length + 1}` : undefined,
      });
      s.begin();
      s.previewFromBase((d) => {
        addNode(activePage(d), n, parent);
      });
      setG({ kind: 'draw', tool: s.tool, start: pt, id: n.id, parentId: parent });
      return;
    }

    // Select tool.
    const leaf = target.closest('[data-id]')?.getAttribute('data-id');
    const deep = e.metaKey || e.ctrlKey || e.detail >= 2;
    const hit = leaf ? selectable(page, leaf, deep) : null;
    if (e.detail >= 2 && leaf) {
      const n = page.nodes[leaf];
      if (n?.type === 'text' && !n.locked) {
        s.setSelection([leaf]);
        e.preventDefault();
        setTimeout(() => useEditor.getState().setEditingText(leaf), 0);
        return;
      }
    }
    if (!hit) {
      setG({ kind: 'marquee', start: pt, additive: e.shiftKey ? s.selection : [] });
      if (!e.shiftKey) s.setSelection([]);
      return;
    }
    let sel = s.selection;
    if (e.shiftKey) {
      sel = sel.includes(hit) ? sel.filter((i) => i !== hit) : [...sel, hit];
      s.setSelection(sel);
      if (!sel.includes(hit)) return;
    } else if (!sel.includes(hit)) {
      sel = [hit];
      s.setSelection(sel);
    }
    const ids = topLevelOnly(page, sel).filter((id) => !page.nodes[id].locked);
    if (!ids.length) return;
    const moving = new Set(ids.flatMap((id) => [id, ...descendants(page, id)]));
    const others = flatten(page)
      .filter((n) => !moving.has(n.id) && n.visible && n.type !== 'group')
      .map((n) => nodeBounds(page, n));
    s.begin();
    setG({ kind: 'move', start: pt, ids, base: selectionBounds(page, ids)!, others, moved: false, dup: e.altKey });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gRef.current;
    const pt = toPage(e.clientX, e.clientY);
    setCursorPt(pt);
    const s = useEditor.getState();
    if (!g) {
      const leaf = (e.target as Element).closest?.('[data-id]')?.getAttribute('data-id');
      const page = activePage(s.doc);
      setHoverId(leaf && s.tool === 'select' ? selectable(page, leaf, e.metaKey || e.ctrlKey) : null);
      return;
    }
    const zoom = s.viewport.zoom;
    switch (g.kind) {
      case 'pan':
        s.setViewport({ x: g.vx + e.clientX - g.sx, y: g.vy + e.clientY - g.sy });
        break;
      case 'marquee': {
        const r = normalizeRect(g.start.x, g.start.y, pt.x, pt.y);
        setMarquee(r);
        const page = activePage(s.doc);
        // Marquee selects top-level objects, or children of frames when started inside one.
        const hits = flatten(page)
          .filter((n) => n.visible && !n.locked)
          .filter((n) => {
            const parent = n.parentId ? page.nodes[n.parentId] : null;
            const topish = !parent || (parent.type === 'frame' && !rectContains(r, parent));
            return topish && rectsIntersect(r, nodeBounds(page, n)) && !(n.type === 'frame' && !rectContains(r, n) && n.children.length);
          })
          .map((n) => n.id);
        s.setSelection([...new Set([...g.additive, ...hits])]);
        break;
      }
      case 'move': {
        let dx = pt.x - g.start.x;
        let dy = pt.y - g.start.y;
        if (!g.moved && Math.hypot(dx, dy) * zoom < 3) return;
        if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
        let gs: typeof guides = [];
        if (s.snapping && !e.ctrlKey) {
          const moved = { ...g.base, x: g.base.x + dx, y: g.base.y + dy };
          const snap = snapRect(moved, g.others, 6 / zoom);
          dx += snap.dx;
          dy += snap.dy;
          gs = snap.guides;
        }
        setGuides(gs);
        const ids = g.ids;
        const dup = g.dup;
        let newIds: string[] | null = null;
        s.previewFromBase((d) => {
          const p = activePage(d);
          let target = ids;
          if (dup) {
            // Alt-drag duplicates, leaving the originals in place.
            target = duplicateNodes(p, ids, 0, 0);
            newIds = target;
          }
          for (const id of target) updateNode(p, id, { x: (p.nodes[id].type === 'group' ? nodeBounds(p, p.nodes[id]).x : p.nodes[id].x) + dx, y: (p.nodes[id].type === 'group' ? nodeBounds(p, p.nodes[id]).y : p.nodes[id].y) + dy });
          // Auto layout: dragging inside the frame reorders, dragging out of it detaches.
          for (const id of target) {
            const n = p.nodes[id];
            const par = n?.parentId ? p.nodes[n.parentId] : null;
            if (!isAutoLayout(par)) continue;
            const nb = nodeBounds(p, n);
            const c = { x: nb.x + nb.width / 2, y: nb.y + nb.height / 2 };
            if (rectContains(par, { x: c.x, y: c.y, width: 0, height: 0 })) moveInAutoLayout(p, id, c);
            else {
              reparent(p, [id], frameAt(p, c.x, c.y, new Set([id, ...descendants(p, id)])));
              moveInAutoLayout(p, id, c);
            }
          }
        });
        if (newIds) s.setSelection(newIds);
        if (!g.moved) gRef.current = { ...g, moved: true };
        break;
      }
      case 'resize': {
        const dx = pt.x - g.start.x;
        const dy = pt.y - g.start.y;
        const single = g.ids.length === 1 ? g.nodeBase[g.ids[0]] : null;
        const keep = e.shiftKey || (single?.type === 'image' && !e.shiftKey ? false : false) || (!!single && single.type === 'text');
        const target = applyHandle(g.base, g.handle, dx, dy, keep, e.altKey);
        s.previewFromBase((d) => {
          const p = activePage(d);
          for (const id of g.ids) {
            const nb = g.nodeBase[id];
            const b = nb.type === 'group' ? nodeBounds(p, p.nodes[id]) : { x: nb.x, y: nb.y, width: nb.width, height: nb.height };
            const sx = target.width / (g.base.width || 1);
            const sy = target.height / (g.base.height || 1);
            const nr = { x: target.x + (b.x - g.base.x) * sx, y: target.y + (b.y - g.base.y) * sy, width: b.width * sx, height: b.height * sy };
            if (nb.type === 'text') {
              const t = p.nodes[id] as TextNode;
              t.fontSize = Math.max(1, (nb as TextNode).fontSize * sy);
              autoSizeText(t);
              t.x = nr.x;
              t.y = nr.y;
            } else resizeNode(p, id, nr);
            // A manual resize makes hug/fill sizing fixed (otherwise auto layout would undo it).
            const cur = p.nodes[id];
            const inst = cur.type === 'frame' && !!cur.instanceOf;
            if (Math.abs(cur.width - nb.width) > 0.5 && (inst || (cur.widthMode && cur.widthMode !== 'fixed'))) cur.widthMode = 'fixed';
            if (Math.abs(cur.height - nb.height) > 0.5 && (inst || (cur.heightMode && cur.heightMode !== 'fixed'))) cur.heightMode = 'fixed';
          }
        });
        break;
      }
      case 'rotate': {
        const a = Math.atan2(pt.y - g.center.y, pt.x - g.center.x);
        let deg = g.base + ((a - g.startAngle) * 180) / Math.PI;
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        deg = ((deg % 360) + 360) % 360;
        if (deg > 180) deg -= 360;
        s.previewFromBase((d) => {
          activePage(d).nodes[g.id].rotation = Math.round(deg * 10) / 10;
        });
        break;
      }
      case 'draw': {
        let r = normalizeRect(g.start.x, g.start.y, pt.x, pt.y);
        if (e.shiftKey && g.tool !== 'line') {
          const m = Math.max(r.width, r.height);
          r = { x: pt.x < g.start.x ? g.start.x - m : g.start.x, y: pt.y < g.start.y ? g.start.y - m : g.start.y, width: m, height: m };
        }
        if (e.altKey) r = { x: g.start.x - r.width, y: g.start.y - r.height, width: r.width * 2, height: r.height * 2 };
        let end = pt;
        if (g.tool === 'line' && e.shiftKey) {
          const ang = Math.round(Math.atan2(pt.y - g.start.y, pt.x - g.start.x) / (Math.PI / 4)) * (Math.PI / 4);
          const len = Math.hypot(pt.x - g.start.x, pt.y - g.start.y);
          end = { x: g.start.x + Math.cos(ang) * len, y: g.start.y + Math.sin(ang) * len };
          r = normalizeRect(g.start.x, g.start.y, end.x, end.y);
        }
        s.previewFromBase((d) => {
          const p = activePage(d);
          const n = createNode(g.tool === 'frame' ? 'frame' : (g.tool as any), {
            id: g.id,
            ...r,
            width: Math.max(1, r.width),
            height: Math.max(1, r.height),
            name: g.tool === 'frame' ? `Frame ${flatten(p).filter((x) => x.type === 'frame').length + 1}` : undefined,
          });
          if (n.type === 'line') {
            n.x1 = g.start.x - r.x;
            n.y1 = g.start.y - r.y;
            n.x2 = end.x - r.x;
            n.y2 = end.y - r.y;
          }
          addNode(p, n, g.parentId);
        });
        break;
      }
      case 'penHandle': {
        // Dragging after placing a point pulls out symmetric bezier handles.
        const n = activePage(s.doc).nodes[g.id] as PathNode | undefined;
        if (!n) break;
        const last = n.points[n.points.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) * zoom < 3) break;
        s.preview((d) => {
          const p = activePage(d).nodes[g.id] as PathNode;
          const lp = p.points[p.points.length - 1];
          lp.out = { x: pt.x, y: pt.y };
          lp.in = { x: 2 * lp.x - pt.x, y: 2 * lp.y - pt.y };
          fitPath(activePage(d), g.id);
        });
        break;
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gRef.current;
    setG(null);
    setMarquee(null);
    setGuides([]);
    if (!g) return;
    const s = useEditor.getState();
    switch (g.kind) {
      case 'move': {
        // Drop into / out of frames based on the object centre.
        const page = activePage(s.doc);
        const ids = topLevelOnly(page, s.selection).filter((id) => page.nodes[id]);
        const changes: { id: string; to: string | null }[] = [];
        for (const id of ids) {
          const n = page.nodes[id];
          const parent = n.parentId ? page.nodes[n.parentId] : null;
          if (parent?.type === 'group') continue;
          const b = nodeBounds(page, n);
          const exclude = new Set([id, ...descendants(page, id)]);
          const f = frameAt(page, b.x + b.width / 2, b.y + b.height / 2, exclude);
          if (f !== (n.parentId ?? null)) changes.push({ id, to: f });
        }
        if (changes.length)
          s.preview((d) => {
            const p = activePage(d);
            for (const c of changes) {
              const b = nodeBounds(p, p.nodes[c.id]);
              reparent(p, [c.id], c.to);
              moveInAutoLayout(p, c.id, { x: b.x + b.width / 2, y: b.y + b.height / 2 });
            }
          });
        s.commit(g.dup ? 'Duplizieren' : 'Verschieben');
        break;
      }
      case 'resize':
        s.commit('Größe ändern');
        break;
      case 'rotate':
        s.commit('Drehen');
        break;
      case 'draw': {
        const page = activePage(s.doc);
        const n = page.nodes[g.id];
        if (n && n.width < 3 && n.height < 3) {
          // Click without drag: create a default-sized shape centred on the click.
          const def = g.tool === 'frame' ? { width: 1440, height: 900 } : g.tool === 'line' ? { width: 160, height: 1 } : { width: 120, height: 120 };
          s.previewFromBase((d) => {
            const p = activePage(d);
            const node = createNode(g.tool === 'frame' ? 'frame' : (g.tool as any), {
              id: g.id,
              x: g.start.x - (g.tool === 'frame' ? 0 : def.width / 2),
              y: g.start.y - (g.tool === 'frame' ? 0 : def.height / 2),
              ...def,
              name: g.tool === 'frame' ? `Frame ${flatten(p).filter((x) => x.type === 'frame').length + 1}` : undefined,
            });
            if (node.type === 'line') {
              node.x1 = 0;
              node.y1 = 0;
              node.x2 = def.width;
              node.y2 = 0;
            }
            addNode(p, node, g.parentId);
          });
        }
        if (g.tool === 'frame') {
          // Pull existing top-level objects that sit inside the new frame into it.
          s.preview((d) => {
            const p = activePage(d);
            const f = p.nodes[g.id];
            const inside = p.rootIds.filter((id) => id !== g.id && rectContains(f, nodeBounds(p, p.nodes[id])));
            if (inside.length) reparent(p, inside, g.id);
          });
        }
        s.commit('Form erstellen');
        s.setSelection([g.id]);
        if (!e.shiftKey) s.setTool('select');
        break;
      }
      case 'penHandle':
        break;
    }
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const s = useEditor.getState();
    const page = activePage(s.doc);
    const leaf = (e.target as Element).closest('[data-id]')?.getAttribute('data-id');
    const hit = leaf ? selectable(page, leaf, false) : null;
    if (hit && !s.selection.includes(hit)) s.setSelection([hit]);
    const r = rootRef.current!.getBoundingClientRect();
    setMenu({ x: e.clientX - r.left, y: e.clientY - r.top });
  };

  // ---------- Drag & drop files ----------
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const pt = toPage(e.clientX, e.clientY);
    const files = Array.from(e.dataTransfer.files);
    let offset = 0;
    for (const f of files) {
      await importImageFile(f, { x: pt.x + offset, y: pt.y + offset });
      offset += 24;
    }
    if (!files.length) {
      const text = e.dataTransfer.getData('text/plain');
      if (text.trim().startsWith('<svg')) importSvgText(text, pt);
    }
  };

  // ---------- Overlay geometry ----------
  const topSel = useMemo(() => topLevelOnly(page, selection).filter((id) => page.nodes[id]), [page, selection]);
  const selBounds = useMemo(() => selectionBounds(page, topSel), [page, topSel]);
  const single = topSel.length === 1 ? page.nodes[topSel[0]] : null;
  const z = viewport.zoom;

  const frames = useMemo(() => flatten(page).filter((n) => n.type === 'frame' && n.visible && !n.parentId), [page]);

  const gridStyle: React.CSSProperties = {};
  if (showGrid) {
    let step = 8 * z;
    while (step < 12) step *= 4;
    const big = step * 8;
    gridStyle.backgroundImage = `radial-gradient(circle, var(--grid-dot-strong) 1px, transparent 1.2px), radial-gradient(circle, var(--grid-dot) 1px, transparent 1.2px)`;
    gridStyle.backgroundSize = `${big}px ${big}px, ${step}px ${step}px`;
    gridStyle.backgroundPosition = `${viewport.x}px ${viewport.y}px, ${viewport.x}px ${viewport.y}px`;
  }

  const cursor =
    gesture?.kind === 'pan' || space || tool === 'hand'
      ? gesture?.kind === 'pan'
        ? 'grabbing'
        : 'grab'
      : tool === 'text'
        ? 'text'
        : tool !== 'select'
          ? 'crosshair'
          : 'default';

  const rotHandle = single && single.type !== 'group' && single.type !== 'line';
  const singleCenter = single ? { x: single.x + single.width / 2, y: single.y + single.height / 2 } : null;

  return (
    <div
      ref={rootRef}
      className="canvas-root"
      style={{ ...gridStyle, background: page.background === DEFAULT_PAGE_BG ? 'var(--canvas)' : page.background, cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => setHoverId(null)}
      onContextMenu={onContextMenu}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
      data-testid="canvas"
    >
      {showGrid && <div className="canvas-grid" style={gridStyle} />}
      <svg className="canvas-svg" width={size.w} height={size.h}>
        {editingTextId && <style>{`[data-id="${editingTextId}"] text{opacity:0}`}</style>}
        <g transform={`translate(${viewport.x} ${viewport.y}) scale(${z})`}>
          <PageContent page={page} assets={doc.assets} interactive pages={doc.pages} />
          {showLayoutGrids && <LayoutGridOverlay page={page} />}
        </g>

        {/* Frame labels (screen space) */}
        {frames.map((f) => {
          const p = toScreen({ x: f.x, y: f.y });
          return (
            <text
              key={f.id}
              x={p.x}
              y={p.y - 6}
              className={`frame-label ${selection.includes(f.id) ? 'sel' : ''}`}
              data-frame-label={f.id}
              onPointerDown={(e) => {
                if (useEditor.getState().tool !== 'select') return;
                e.stopPropagation();
                const s = useEditor.getState();
                s.setSelection(e.shiftKey ? [...s.selection, f.id] : [f.id]);
                const pg = activePage(s.doc);
                const pt = toPage(e.clientX, e.clientY);
                s.begin();
                (rootRef.current as any).setPointerCapture?.(e.pointerId);
                setG({ kind: 'move', start: pt, ids: [f.id], base: nodeBounds(pg, f), others: [], moved: false, dup: false });
              }}
            >
              {f.name}
            </text>
          );
        })}

        {/* Hover outline */}
        {hoverId && !selection.includes(hoverId) && page.nodes[hoverId] && !gesture && <Outline page={page} node={page.nodes[hoverId]} vp={viewport} cls="hover-outline" />}

        {/* Selection */}
        {topSel.map((id) => (
          <Outline key={id} page={page} node={page.nodes[id]} vp={viewport} cls="sel-outline" />
        ))}
        {selBounds && tool === 'select' && !editingTextId && gesture?.kind !== 'move' && (
          <g>
            {topSel.length > 1 && (
              <rect className="sel-bounds" x={selBounds.x * z + viewport.x} y={selBounds.y * z + viewport.y} width={selBounds.width * z} height={selBounds.height * z} />
            )}
            {!single?.locked &&
              (() => {
                // Handles follow the node's rotation for single rotated nodes.
                const box = single && single.type !== 'group' ? { x: single.x, y: single.y, width: single.width, height: single.height } : selBounds;
                const rot = single && single.type !== 'group' ? single.rotation : 0;
                const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
                const pos: Record<Handle, Vec> = {
                  nw: { x: box.x, y: box.y },
                  n: { x: c.x, y: box.y },
                  ne: { x: box.x + box.width, y: box.y },
                  e: { x: box.x + box.width, y: c.y },
                  se: { x: box.x + box.width, y: box.y + box.height },
                  s: { x: c.x, y: box.y + box.height },
                  sw: { x: box.x, y: box.y + box.height },
                  w: { x: box.x, y: c.y },
                };
                const small = box.width * z < 24 || box.height * z < 24;
                const rp = toScreen(rotatePoint({ x: c.x, y: box.y - 24 / z }, c, rot));
                return (
                  <>
                    {rotHandle && (
                      <>
                        <line x1={toScreen(rotatePoint({ x: c.x, y: box.y }, c, rot)).x} y1={toScreen(rotatePoint({ x: c.x, y: box.y }, c, rot)).y} x2={rp.x} y2={rp.y} className="rot-line" />
                        <circle data-handle="rot" cx={rp.x} cy={rp.y} r={5} className="rot-handle" />
                      </>
                    )}
                    {HANDLES.filter((h) => !small || h.length === 2).map((h) => {
                      const sp = toScreen(rotatePoint(pos[h], c, rot));
                      return <rect key={h} data-handle={h} x={sp.x - 4} y={sp.y - 4} width={8} height={8} className="handle" style={{ cursor: CURSORS[h] }} />;
                    })}
                  </>
                );
              })()}
          </g>
        )}
        {selBounds && single && gesture && (gesture.kind === 'resize' || gesture.kind === 'move' || gesture.kind === 'rotate') && (
          <SizeBadge x={selBounds.x * z + viewport.x + (selBounds.width * z) / 2} y={(selBounds.y + selBounds.height) * z + viewport.y + 18} text={gesture.kind === 'rotate' ? `${Math.round(single.rotation)}°` : `${Math.round(single.width)} × ${Math.round(single.height)}`} />
        )}

        {/* Snap guides */}
        {guides.map((g, i) =>
          g.axis === 'x' ? (
            <line key={i} className="snap-guide" x1={g.pos * z + viewport.x} x2={g.pos * z + viewport.x} y1={g.from * z + viewport.y} y2={g.to * z + viewport.y} />
          ) : (
            <line key={i} className="snap-guide" y1={g.pos * z + viewport.y} y2={g.pos * z + viewport.y} x1={g.from * z + viewport.x} x2={g.to * z + viewport.x} />
          ),
        )}

        {/* Marquee */}
        {marquee && <rect className="marquee" x={marquee.x * z + viewport.x} y={marquee.y * z + viewport.y} width={marquee.width * z} height={marquee.height * z} />}

        {/* Pen preview */}
        {penId && page.nodes[penId] && cursorPt && (
          <PenOverlay node={page.nodes[penId] as PathNode} cursor={cursorPt} toScreen={toScreen} />
        )}
      </svg>

      {showRulers && <Rulers viewport={viewport} size={size} selBounds={selBounds} />}

      {editingTextId && page.nodes[editingTextId]?.type === 'text' && (
        <TextEditor node={page.nodes[editingTextId] as TextNode} doc={doc} />
      )}

      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}

      {tool === 'pen' && <div className="canvas-hint">Klicken setzt Punkte · Ziehen erzeugt Kurven · Klick auf den Startpunkt schließt · Enter beendet</div>}
    </div>
  );
}


/** Layout grids of frames (columns / rows / square grid), drawn above the content, never exported. */
function LayoutGridOverlay({ page }: { page: Page }) {
  const frames = flatten(page).filter((n) => n.type === 'frame' && n.visible && n.layoutGrids?.some((g) => g.visible) && !n.rotation);
  if (!frames.length) return null;
  return (
    <g className="layout-grids" pointerEvents="none">
      {frames.map((f) => {
        if (f.type !== 'frame') return null;
        return f.layoutGrids!.filter((g) => g.visible).map((g, gi) => {
          const key = `${f.id}-${gi}`;
          if (g.type === 'grid') {
            const sz = Math.max(2, g.size);
            return (
              <g key={key}>
                <defs>
                  <pattern id={`lg-${key}`} x={f.x} y={f.y} width={sz} height={sz} patternUnits="userSpaceOnUse">
                    <path d={`M ${sz} 0 L 0 0 0 ${sz}`} fill="none" stroke={g.color} strokeWidth={1} vectorEffect="non-scaling-stroke" />
                  </pattern>
                </defs>
                <rect x={f.x} y={f.y} width={f.width} height={f.height} fill={`url(#lg-${key})`} />
              </g>
            );
          }
          const cols = g.type === 'columns';
          const total = cols ? f.width : f.height;
          const n = Math.max(1, g.count);
          const band = (total - g.margin * 2 - g.gutter * (n - 1)) / n;
          if (band <= 0) return null;
          return (
            <g key={key}>
              {Array.from({ length: n }, (_, i) => {
                const off = g.margin + i * (band + g.gutter);
                return cols ? (
                  <rect key={i} x={f.x + off} y={f.y} width={band} height={f.height} fill={g.color} />
                ) : (
                  <rect key={i} x={f.x} y={f.y + off} width={f.width} height={band} fill={g.color} />
                );
              })}
            </g>
          );
        });
      })}
    </g>
  );
}

function rectContains(outer: Rect, inner: Rect) {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

function Outline({ page, node, vp, cls }: { page: Page; node: SceneNode; vp: { x: number; y: number; zoom: number }; cls: string }) {
  if (!node) return null;
  const z = vp.zoom;
  if (node.type === 'group' || !node.rotation) {
    const b = nodeBounds(page, node);
    return <rect className={cls} x={b.x * z + vp.x} y={b.y * z + vp.y} width={b.width * z} height={b.height * z} />;
  }
  const c = { x: node.x + node.width / 2, y: node.y + node.height / 2 };
  const pts = [
    { x: node.x, y: node.y },
    { x: node.x + node.width, y: node.y },
    { x: node.x + node.width, y: node.y + node.height },
    { x: node.x, y: node.y + node.height },
  ].map((p) => rotatePoint(p, c, node.rotation));
  return <polygon className={cls} points={pts.map((p) => `${p.x * z + vp.x},${p.y * z + vp.y}`).join(' ')} />;
}

function SizeBadge({ x, y, text }: { x: number; y: number; text: string }) {
  const w = text.length * 7 + 14;
  return (
    <g className="size-badge">
      <rect x={x - w / 2} y={y - 10} width={w} height={20} rx={5} />
      <text x={x} y={y + 4} textAnchor="middle">
        {text}
      </text>
    </g>
  );
}

function PenOverlay({ node, cursor, toScreen }: { node: PathNode; cursor: Vec; toScreen: (p: Vec) => Vec }) {
  const last = node.points[node.points.length - 1];
  const a = toScreen(last);
  const c = toScreen(cursor);
  return (
    <g className="pen-overlay">
      <line x1={a.x} y1={a.y} x2={c.x} y2={c.y} />
      {node.points.map((p, i) => {
        const s = toScreen(p);
        return (
          <g key={i}>
            {p.out && <line x1={s.x} y1={s.y} x2={toScreen(p.out).x} y2={toScreen(p.out).y} className="pen-handle-line" />}
            {p.in && <line x1={s.x} y1={s.y} x2={toScreen(p.in).x} y2={toScreen(p.in).y} className="pen-handle-line" />}
            <circle cx={s.x} cy={s.y} r={i === 0 ? 5 : 3.5} className={i === 0 ? 'pen-start' : 'pen-pt'} />
          </g>
        );
      })}
    </g>
  );
}

function Rulers({ viewport, size, selBounds }: { viewport: { x: number; y: number; zoom: number }; size: { w: number; h: number }; selBounds: Rect | null }) {
  const top = useRef<HTMLCanvasElement>(null);
  const left = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = (cv: HTMLCanvasElement | null, horizontal: boolean) => {
      if (!cv) return;
      const dpr = window.devicePixelRatio || 1;
      const len = horizontal ? size.w : size.h;
      cv.width = len * dpr;
      cv.height = 20 * dpr;
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, len, 20);
      const z = viewport.zoom;
      const off = horizontal ? viewport.x : viewport.y;
      if (selBounds) {
        ctx.fillStyle = 'rgba(0,113,227,0.22)';
        const a = (horizontal ? selBounds.x : selBounds.y) * z + off;
        const b = (horizontal ? selBounds.width : selBounds.height) * z;
        ctx.fillRect(a, 0, b, 20);
      }
      const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
      const step = steps.find((s) => s * z >= 60) ?? 10000;
      const start = Math.floor(-off / z / step) * step;
      ctx.fillStyle = 'rgba(128,130,138,0.85)';
      ctx.strokeStyle = 'rgba(128,130,138,0.35)';
      ctx.font = '9px Inter, system-ui, sans-serif';
      for (let v = start; v * z + off < len; v += step / 5) {
        const p = Math.round(v * z + off) + 0.5;
        const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
        ctx.beginPath();
        ctx.moveTo(p, major ? 8 : 15);
        ctx.lineTo(p, 20);
        ctx.stroke();
        if (major) ctx.fillText(String(Math.round(v)), p + 3, 9);
      }
    };
    draw(top.current, true);
    draw(left.current, false);
  }, [viewport, size, selBounds]);
  return (
    <>
      <canvas ref={top} className="ruler ruler-top" style={{ width: size.w, height: 20 }} />
      <canvas ref={left} className="ruler ruler-left" style={{ width: size.h, height: 20 }} />
      <div className="ruler-corner" />
    </>
  );
}

function TextEditor({ node, doc }: { node: TextNode; doc: NovaDocument }) {
  const vp = useEditor((s) => s.viewport);
  const ref = useRef<HTMLTextAreaElement>(null);
  const started = useRef(false);
  useEffect(() => {
    const s = useEditor.getState();
    s.begin();
    started.current = true;
    const el = ref.current!;
    requestAnimationFrame(() => {
      el.focus();
      el.select();
    });
    return () => {
      // Commit on unmount (blur / escape / tool change).
      const st = useEditor.getState();
      const n = activePage(st.doc).nodes[node.id] as TextNode | undefined;
      if (n && !n.text.trim()) {
        st.preview((d) => deleteNodes(activePage(d), [node.id]));
        st.commit('Text löschen');
        st.setSelection([]);
      } else st.commit('Text bearbeiten');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id]);
  const z = vp.zoom;
  const finish = () => useEditor.getState().setEditingText(null);
  return (
    <textarea
      ref={ref}
      className="text-editor"
      value={node.text}
      spellCheck={false}
      onChange={(e) => {
        const v = e.target.value;
        useEditor.getState().preview((d) => updateNode(activePage(d), node.id, { text: v }));
      }}
      onBlur={finish}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) finish();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        left: node.x * z + vp.x,
        top: node.y * z + vp.y,
        width: Math.max(node.width * z + 40, 60),
        height: node.height * z + 8,
        fontFamily: node.fontFamily,
        fontSize: node.fontSize * z,
        fontWeight: node.fontWeight,
        fontStyle: node.fontStyle,
        lineHeight: node.lineHeight,
        letterSpacing: node.letterSpacing * z,
        textAlign: node.textAlign,
        color: node.fill.type === 'solid' ? node.fill.color : '#fff',
        transform: node.rotation ? `rotate(${node.rotation}deg)` : undefined,
      }}
    />
  );
}
