// Boolean path operations built on paper.js (MIT). paper runs headless here:
// we only use its geometry engine, never its canvas view.
import paper from 'paper/dist/paper-core';
import { createNode } from './factory';
import { nodeOutline, pathD, pointsBounds, rotatePoint } from './geometry';
import { parsePathData } from './svgImport';
import type { PathNode, PathPoint, SceneNode } from './types';

export type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude';

let ready = false;
function ensurePaper() {
  if (ready) return;
  paper.setup(new paper.Size(1, 1));
  ready = true;
}

/** SVG path data for a node's outline in page space (rotation applied). */
export function nodeToPathData(node: SceneNode): string | null {
  const rot = (pts: PathPoint[]) => {
    if (!node.rotation) return pts;
    const c = { x: node.x + node.width / 2, y: node.y + node.height / 2 };
    const r = (p: { x: number; y: number }) => rotatePoint(p, c, node.rotation);
    return pts.map((p) => ({ ...r(p), in: p.in ? r(p.in) : undefined, out: p.out ? r(p.out) : undefined }));
  };
  if (node.type === 'path') {
    const parts = [{ points: node.points, closed: true }, ...(node.contours ?? [])];
    return parts.map((c) => pathD(rot(c.points), true)).join(' ');
  }
  const outline = nodeOutline(node);
  if (!outline) return null;
  return pathD(rot(outline), true);
}

/**
 * Combines nodes (bottom-most first, as in the layer stack) into a new path node.
 * Style is taken from the bottom-most node, as in most design tools.
 */
export function booleanNodes(nodes: SceneNode[], op: BooleanOp): PathNode | null {
  if (nodes.length < 2) return null;
  ensurePaper();
  const items = nodes
    .map((n) => nodeToPathData(n))
    .filter((d): d is string => !!d)
    .map((d) => new paper.CompoundPath({ pathData: d, insert: false }) as paper.PathItem);
  if (items.length < 2) return null;
  let result: paper.PathItem = items[0];
  for (let i = 1; i < items.length; i++) {
    const b = items[i];
    result =
      op === 'union' ? result.unite(b, { insert: false }) : op === 'subtract' ? result.subtract(b, { insert: false }) : op === 'intersect' ? result.intersect(b, { insert: false }) : result.exclude(b, { insert: false });
  }
  const d = result.pathData;
  const subs = parsePathData(d).filter((s) => s.points.length >= 2);
  if (!subs.length) return null;
  // Drop duplicated closing point paper emits for closed curves.
  for (const s of subs) {
    const a = s.points[0];
    const z = s.points[s.points.length - 1];
    if (s.points.length > 2 && Math.abs(a.x - z.x) < 1e-6 && Math.abs(a.y - z.y) < 1e-6) {
      if (z.in) a.in = z.in;
      s.points.pop();
    }
  }
  const base = nodes[0];
  const all = subs.flatMap((s) => s.points);
  const b = pointsBounds(all);
  const names: Record<BooleanOp, string> = { union: 'Vereinigung', subtract: 'Subtraktion', intersect: 'Schnittmenge', exclude: 'Ausschluss' };
  return createNode('path', {
    name: names[op],
    points: subs[0].points,
    contours: subs.slice(1).map((s) => ({ points: s.points, closed: true })),
    closed: true,
    fill: base.fill.type === 'none' ? { type: 'solid', color: '#3d45e6' } : base.fill,
    stroke: base.stroke,
    strokeWidth: base.strokeWidth,
    opacity: base.opacity,
    ...b,
  }) as PathNode;
}
