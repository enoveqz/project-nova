import type { Page, PathNode, PathPoint, SceneNode } from './types';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Vec {
  x: number;
  y: number;
}

export function rotatePoint(p: Vec, c: Vec, deg: number): Vec {
  if (!deg) return { ...p };
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
}

export function unionRects(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function rectsIntersect(a: Rect, b: Rect) {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
}

export function normalizeRect(x1: number, y1: number, x2: number, y2: number): Rect {
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}

/** Axis-aligned bounds of a node in page space, taking rotation into account. */
export function nodeBounds(page: Page, node: SceneNode): Rect {
  if (node.type === 'group') {
    const kids = node.children.map((id) => page.nodes[id]).filter(Boolean);
    return unionRects(kids.map((k) => nodeBounds(page, k))) ?? { x: node.x, y: node.y, width: 0, height: 0 };
  }
  if (!node.rotation) return { x: node.x, y: node.y, width: node.width, height: node.height };
  const c = { x: node.x + node.width / 2, y: node.y + node.height / 2 };
  const corners = [
    { x: node.x, y: node.y },
    { x: node.x + node.width, y: node.y },
    { x: node.x + node.width, y: node.y + node.height },
    { x: node.x, y: node.y + node.height },
  ].map((p) => rotatePoint(p, c, node.rotation));
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

export function selectionBounds(page: Page, ids: string[]): Rect | null {
  return unionRects(ids.map((id) => page.nodes[id]).filter(Boolean).map((n) => nodeBounds(page, n)));
}

/** Regular polygon vertices inscribed in the node box. */
export function polygonPoints(x: number, y: number, w: number, h: number, sides: number): Vec[] {
  const pts: Vec[] = [];
  const n = Math.max(3, Math.round(sides));
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    pts.push({ x: x + w / 2 + (Math.cos(a) * w) / 2, y: y + h / 2 + (Math.sin(a) * h) / 2 });
  }
  return pts;
}

export function starPoints(x: number, y: number, w: number, h: number, points: number, inner: number): Vec[] {
  const pts: Vec[] = [];
  const n = Math.max(3, Math.round(points));
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const r = i % 2 === 0 ? 1 : inner;
    pts.push({ x: x + w / 2 + (Math.cos(a) * w * r) / 2, y: y + h / 2 + (Math.sin(a) * h * r) / 2 });
  }
  return pts;
}

export function pathD(points: PathPoint[], closed: boolean): string {
  if (!points.length) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  const seg = (a: PathPoint, b: PathPoint) => {
    if (a.out || b.in) {
      const c1 = a.out ?? a;
      const c2 = b.in ?? b;
      return ` C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}`;
    }
    return ` L ${b.x} ${b.y}`;
  };
  for (let i = 1; i < points.length; i++) d += seg(points[i - 1], points[i]);
  if (closed && points.length > 2) d += seg(points[points.length - 1], points[0]) + ' Z';
  return d;
}

/** Bounding box of a set of path points including bezier handles (conservative). */
export function pointsBounds(points: PathPoint[]): Rect {
  const all: Vec[] = [];
  for (const p of points) {
    all.push(p);
    if (p.in) all.push(p.in);
    if (p.out) all.push(p.out);
  }
  if (!all.length) return { x: 0, y: 0, width: 0, height: 0 };
  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs) || 1, height: Math.max(...ys) - Math.min(...ys) || 1 };
}

/** Flattens a node's outline into a polygon (page space, unrotated). Used for 2D→3D extrusion. */
export function nodeOutline(node: SceneNode, segments = 48): Vec[] | null {
  const { x, y, width: w, height: h } = node;
  switch (node.type) {
    case 'rect':
    case 'frame': {
      const r = Math.min(node.radius ?? 0, w / 2, h / 2);
      if (r <= 0)
        return [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ];
      const pts: Vec[] = [];
      const corners = [
        { cx: x + w - r, cy: y + r, a0: -Math.PI / 2 },
        { cx: x + w - r, cy: y + h - r, a0: 0 },
        { cx: x + r, cy: y + h - r, a0: Math.PI / 2 },
        { cx: x + r, cy: y + r, a0: Math.PI },
      ];
      const steps = 8;
      for (const c of corners)
        for (let i = 0; i <= steps; i++) {
          const a = c.a0 + (i / steps) * (Math.PI / 2);
          pts.push({ x: c.cx + Math.cos(a) * r, y: c.cy + Math.sin(a) * r });
        }
      return pts;
    }
    case 'ellipse': {
      const pts: Vec[] = [];
      for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        pts.push({ x: x + w / 2 + (Math.cos(a) * w) / 2, y: y + h / 2 + (Math.sin(a) * h) / 2 });
      }
      return pts;
    }
    case 'polygon':
      return polygonPoints(x, y, w, h, node.sides);
    case 'star':
      return starPoints(x, y, w, h, node.points, node.innerRatio);
    case 'path':
      return node.points.length >= 3 ? flattenPath(node) : null;
    case 'text': // approximated by its box
    case 'image':
      return [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ];
    default:
      return null;
  }
}

function flattenPath(node: PathNode): Vec[] {
  const out: Vec[] = [];
  const pts = node.points;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    out.push({ x: a.x, y: a.y });
    if (i === n - 1 && !node.closed) break;
    if (a.out || b.in) {
      const c1 = a.out ?? a;
      const c2 = b.in ?? b;
      for (let t = 1; t < 12; t++) {
        const s = t / 12;
        const mt = 1 - s;
        out.push({
          x: mt * mt * mt * a.x + 3 * mt * mt * s * c1.x + 3 * mt * s * s * c2.x + s * s * s * b.x,
          y: mt * mt * mt * a.y + 3 * mt * mt * s * c1.y + 3 * mt * s * s * c2.y + s * s * s * b.y,
        });
      }
    }
  }
  return out;
}

// ---------- Snapping ----------

export interface SnapResult {
  dx: number;
  dy: number;
  guides: { axis: 'x' | 'y'; pos: number; from: number; to: number }[];
}

/**
 * Snaps a moving rect to the edges/centres of other rects.
 * threshold is in page units (caller divides screen px by zoom).
 */
export function snapRect(moving: Rect, others: Rect[], threshold: number): SnapResult {
  const mx = [moving.x, moving.x + moving.width / 2, moving.x + moving.width];
  const my = [moving.y, moving.y + moving.height / 2, moving.y + moving.height];
  let bestX: { d: number; pos: number; o: Rect } | null = null;
  let bestY: { d: number; pos: number; o: Rect } | null = null;
  for (const o of others) {
    const ox = [o.x, o.x + o.width / 2, o.x + o.width];
    const oy = [o.y, o.y + o.height / 2, o.y + o.height];
    for (const a of mx)
      for (const b of ox) {
        const d = b - a;
        if (Math.abs(d) <= threshold && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, pos: b, o };
      }
    for (const a of my)
      for (const b of oy) {
        const d = b - a;
        if (Math.abs(d) <= threshold && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, pos: b, o };
      }
  }
  const guides: SnapResult['guides'] = [];
  if (bestX)
    guides.push({
      axis: 'x',
      pos: bestX.pos,
      from: Math.min(moving.y, bestX.o.y),
      to: Math.max(moving.y + moving.height, bestX.o.y + bestX.o.height),
    });
  if (bestY)
    guides.push({
      axis: 'y',
      pos: bestY.pos,
      from: Math.min(moving.x, bestY.o.x),
      to: Math.max(moving.x + moving.width, bestY.o.x + bestY.o.width),
    });
  return { dx: bestX?.d ?? 0, dy: bestY?.d ?? 0, guides };
}
