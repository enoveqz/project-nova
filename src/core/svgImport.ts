// Converts SVG markup into editable NOVA nodes. Supports the common subset:
// rect, circle, ellipse, line, polyline, polygon, path (M L H V C S Q T Z, A
// approximated), text and nested <g> with translate/scale transforms.
// Unsupported content is skipped; callers can fall back to importing the SVG
// as an image.

import { createNode } from './factory';
import { pointsBounds } from './geometry';
import { uid } from './factory';
import type { Asset, Paint, PathPoint, SceneNode } from './types';

interface Mat {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}
const I: Mat = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const mul = (m: Mat, n: Mat): Mat => ({
  a: m.a * n.a + m.c * n.b,
  b: m.b * n.a + m.d * n.b,
  c: m.a * n.c + m.c * n.d,
  d: m.b * n.c + m.d * n.d,
  e: m.a * n.e + m.c * n.f + m.e,
  f: m.b * n.e + m.d * n.f + m.f,
});
const ap = (m: Mat, x: number, y: number) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });

function parseTransform(t: string | null): Mat {
  if (!t) return I;
  let m = I;
  const re = /(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g;
  let r: RegExpExecArray | null;
  while ((r = re.exec(t))) {
    const v = r[2].split(/[\s,]+/).filter(Boolean).map(Number);
    if (r[1] === 'matrix') m = mul(m, { a: v[0], b: v[1], c: v[2], d: v[3], e: v[4], f: v[5] });
    if (r[1] === 'translate') m = mul(m, { ...I, e: v[0] ?? 0, f: v[1] ?? 0 });
    if (r[1] === 'scale') m = mul(m, { ...I, a: v[0], d: v[1] ?? v[0] });
    if (r[1] === 'rotate') {
      const a = ((v[0] ?? 0) * Math.PI) / 180;
      const [cx, cy] = [v[1] ?? 0, v[2] ?? 0];
      m = mul(m, { ...I, e: cx, f: cy });
      m = mul(m, { a: Math.cos(a), b: Math.sin(a), c: -Math.sin(a), d: Math.cos(a), e: 0, f: 0 });
      m = mul(m, { ...I, e: -cx, f: -cy });
    }
  }
  return m;
}

function styleOf(el: Element, inherited: Record<string, string>): Record<string, string> {
  const s = { ...inherited };
  for (const k of ['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'font-size', 'font-family', 'font-weight']) {
    const v = el.getAttribute(k);
    if (v) s[k] = v;
  }
  const st = el.getAttribute('style');
  if (st)
    for (const part of st.split(';')) {
      const [k, v] = part.split(':').map((x) => x?.trim());
      if (k && v) s[k] = v;
    }
  return s;
}

/** Resolves url(#id) references (gradients, image patterns) inside one SVG document. */
type RefResolver = (id: string) => Paint | { type: 'image'; href: string } | null;
let currentResolver: RefResolver = () => null;

function paint(v: string | undefined, def: Paint): Paint {
  if (v === undefined) return def;
  if (v === 'none' || v === 'transparent') return { type: 'none' };
  if (v.startsWith('url(')) {
    const id = /url\(\s*['"]?#([^'")\s]+)/.exec(v)?.[1];
    const r = id ? currentResolver(id) : null;
    if (r && r.type !== 'image') return r;
    return r ? { type: 'none' } : { type: 'solid', color: '#888888' };
  }
  if (v === 'currentColor') return { type: 'solid', color: '#ffffff' };
  return { type: 'solid', color: v };
}

/** Parses SVG path data into absolute cubic segments (subpaths split). */
export function parsePathData(d: string): { points: PathPoint[]; closed: boolean }[] {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? [];
  const subs: { points: PathPoint[]; closed: boolean }[] = [];
  let cur: PathPoint[] = [];
  let x = 0,
    y = 0,
    sx = 0,
    sy = 0;
  let lastCtrl: { x: number; y: number } | null = null;
  let lastQ: { x: number; y: number } | null = null;
  let cmd = '';
  let i = 0;
  const num = () => parseFloat(tokens[i++]);
  const isNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const push = (p: PathPoint) => cur.push(p);
  const finish = (closed: boolean) => {
    if (cur.length) subs.push({ points: cur, closed });
    cur = [];
  };
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') {
      finish(true);
      x = sx;
      y = sy;
      lastCtrl = lastQ = null;
      continue;
    }
    if (!isNum()) {
      i++;
      continue;
    }
    if (C === 'M') {
      finish(false);
      x = (rel ? x : 0) + num();
      y = (rel ? y : 0) + num();
      sx = x;
      sy = y;
      push({ x, y });
      cmd = rel ? 'l' : 'L';
      lastCtrl = lastQ = null;
    } else if (C === 'L') {
      x = (rel ? x : 0) + num();
      y = (rel ? y : 0) + num();
      push({ x, y });
      lastCtrl = lastQ = null;
    } else if (C === 'H') {
      x = (rel ? x : 0) + num();
      push({ x, y });
      lastCtrl = lastQ = null;
    } else if (C === 'V') {
      y = (rel ? y : 0) + num();
      push({ x, y });
      lastCtrl = lastQ = null;
    } else if (C === 'C' || C === 'S') {
      let c1: { x: number; y: number };
      if (C === 'C') c1 = { x: (rel ? x : 0) + num(), y: (rel ? y : 0) + num() };
      else c1 = lastCtrl ? { x: 2 * x - lastCtrl.x, y: 2 * y - lastCtrl.y } : { x, y };
      const c2 = { x: (rel ? x : 0) + num(), y: (rel ? y : 0) + num() };
      const ex = (rel ? x : 0) + num();
      const ey = (rel ? y : 0) + num();
      if (cur.length) cur[cur.length - 1].out = c1;
      else push({ x, y, out: c1 });
      push({ x: ex, y: ey, in: c2 });
      lastCtrl = c2;
      lastQ = null;
      x = ex;
      y = ey;
    } else if (C === 'Q' || C === 'T') {
      let q: { x: number; y: number };
      if (C === 'Q') q = { x: (rel ? x : 0) + num(), y: (rel ? y : 0) + num() };
      else q = lastQ ? { x: 2 * x - lastQ.x, y: 2 * y - lastQ.y } : { x, y };
      const ex = (rel ? x : 0) + num();
      const ey = (rel ? y : 0) + num();
      const c1 = { x: x + (2 / 3) * (q.x - x), y: y + (2 / 3) * (q.y - y) };
      const c2 = { x: ex + (2 / 3) * (q.x - ex), y: ey + (2 / 3) * (q.y - ey) };
      if (cur.length) cur[cur.length - 1].out = c1;
      push({ x: ex, y: ey, in: c2 });
      lastQ = q;
      lastCtrl = null;
      x = ex;
      y = ey;
    } else if (C === 'A') {
      // Elliptical arc: approximated by sampling (keeps the shape editable).
      const rx = Math.abs(num()),
        ry = Math.abs(num()),
        rot = num(),
        large = num(),
        sweep = num();
      const ex = (rel ? x : 0) + num();
      const ey = (rel ? y : 0) + num();
      for (const p of arcPoints(x, y, rx, ry, rot, !!large, !!sweep, ex, ey)) push(p);
      x = ex;
      y = ey;
      lastCtrl = lastQ = null;
    } else i++;
  }
  finish(false);
  return subs;
}

function arcPoints(x1: number, y1: number, rx: number, ry: number, phiDeg: number, fa: boolean, fs: boolean, x2: number, y2: number) {
  if (!rx || !ry) return [{ x: x2, y: y2 }];
  const phi = (phiDeg * Math.PI) / 180;
  const cos = Math.cos(phi),
    sin = Math.sin(phi);
  const dx = (x1 - x2) / 2,
    dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy,
    y1p = -sin * dx + cos * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const sign = fa === fs ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const co = sign * Math.sqrt(Math.max(0, num / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
  const cxp = (co * rx * y1p) / ry,
    cyp = (-co * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!fs && dt > 0) dt -= 2 * Math.PI;
  if (fs && dt < 0) dt += 2 * Math.PI;
  const steps = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 12)));
  const out: PathPoint[] = [];
  for (let k = 1; k <= steps; k++) {
    const t = t1 + (dt * k) / steps;
    out.push({ x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos });
  }
  return out;
}

export interface SvgImportResult {
  nodes: SceneNode[]; // flat list; first-level nodes have parentId === null
  rootIds: string[];
  /** Embedded raster images referenced by image nodes (add them to doc.assets). */
  assets: Asset[];
  width: number;
  height: number;
}

/**
 * Parses SVG markup. Returned nodes use page coordinates offset by (ox, oy) and
 * scaled so that the SVG's width becomes `targetWidth` (if given).
 */
export function importSvg(markup: string, ox = 0, oy = 0, targetWidth?: number): SvgImportResult {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const svg = doc.querySelector('svg');
  if (!svg || doc.querySelector('parsererror')) throw new Error('Ungültiges SVG');
  const assets: Asset[] = [];
  const refById = (id: string) => doc.getElementById(id);
  const hrefOf = (el: Element) => el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
  const resolve: RefResolver = (id) => {
    const el = refById(id);
    if (!el) return null;
    const tag = el.tagName.toLowerCase();
    if (tag === 'lineargradient' || tag === 'radialgradient') {
      let src: Element = el;
      while (!src.querySelector('stop') && hrefOf(src).startsWith('#')) {
        const nxt = refById(hrefOf(src).slice(1));
        if (!nxt) break;
        src = nxt;
      }
      const stops = Array.from(src.querySelectorAll('stop')).map((st) => {
        const ss = styleOf(st, {});
        const off = st.getAttribute('offset') ?? '0';
        return { offset: off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off) || 0, color: ss['stop-color'] ?? st.getAttribute('stop-color') ?? '#000000' };
      });
      if (!stops.length) return null;
      if (stops.length === 1) return { type: 'solid', color: stops[0].color };
      const n = (k: string, d: number) => {
        const v = el.getAttribute(k);
        return v === null ? d : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v);
      };
      const angle = tag === 'lineargradient' ? (Math.atan2(n('y2', 0) - n('y1', 0), n('x2', 1) - n('x1', 0)) * 180) / Math.PI + 90 : 180;
      return { type: 'linear', angle: Math.round(angle), stops };
    }
    if (tag === 'pattern') {
      const use = el.querySelector('use, image');
      if (!use) return null;
      const img = use.tagName.toLowerCase() === 'image' ? use : refById(hrefOf(use).slice(1));
      const href = img ? hrefOf(img) : '';
      return href.startsWith('data:image/') ? { type: 'image', href } : null;
    }
    if (tag === 'image') {
      const href = hrefOf(el);
      return href.startsWith('data:image/') ? { type: 'image', href } : null;
    }
    return null;
  };
  currentResolver = resolve;
  const assetFor = (href: string, name: string) => {
    let a = assets.find((x) => x.dataUrl === href);
    if (!a) {
      a = { id: uid('asset'), name, kind: 'image', mime: /^data:([^;,]+)/.exec(href)?.[1] ?? 'image/png', dataUrl: href };
      assets.push(a);
    }
    return a;
  };
  const imageFill = (st: Record<string, string>) => {
    const f = st['fill'];
    const id = f?.startsWith('url(') ? /url\(\s*['"]?#([^'")\s]+)/.exec(f)?.[1] : undefined;
    const r = id ? resolve(id) : null;
    return r && r.type === 'image' ? r.href : null;
  };
  const vb = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const w = parseFloat(svg.getAttribute('width') ?? '') || vb[2] || 100;
  const h = parseFloat(svg.getAttribute('height') ?? '') || vb[3] || 100;
  let root: Mat = I;
  if (vb.length === 4 && vb.every((n) => !isNaN(n))) root = mul({ ...I, a: w / vb[2], d: h / vb[3] }, { ...I, e: -vb[0], f: -vb[1] });
  const s = targetWidth ? targetWidth / w : 1;
  root = mul({ a: s, b: 0, c: 0, d: s, e: ox, f: oy }, root);
  const scaleOf = (m: Mat) => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));

  const nodes: SceneNode[] = [];
  const rootIds: string[] = [];

  const walk = (el: Element, m: Mat, st: Record<string, string>, parent: SceneNode | null) => {
    const tag = el.tagName.toLowerCase().replace(/^svg:/, '');
    if (['defs', 'style', 'title', 'desc', 'metadata', 'clippath', 'mask', 'lineargradient', 'radialgradient', 'symbol', 'pattern', 'filter'].includes(tag)) return;
    const mm = mul(m, parseTransform(el.getAttribute('transform')));
    const style = styleOf(el, st);
    const fill = paint(style['fill'], { type: 'solid', color: '#000000' });
    const stroke = paint(style['stroke'], { type: 'none' });
    const sw = parseFloat(style['stroke-width'] ?? '1') * scaleOf(mm);
    const opacity = parseFloat(style['opacity'] ?? '1') * parseFloat(style['fill-opacity'] ?? '1');
    const num = (k: string, d = 0) => parseFloat(el.getAttribute(k) ?? '') || d;
    const add = (n: SceneNode) => {
      n.parentId = parent?.id ?? null;
      nodes.push(n);
      if (parent && 'children' in parent) (parent as any).children.push(n.id);
      else rootIds.push(n.id);
    };
    const asPath = (subs: { points: PathPoint[]; closed: boolean }[], name: string) => {
      const mapped = subs
        .filter((sp) => sp.points.length >= 2)
        .map((sp) => ({
          closed: sp.closed || fill.type !== 'none',
          points: sp.points.map((p) => ({
            ...ap(mm, p.x, p.y),
            in: p.in ? ap(mm, p.in.x, p.in.y) : undefined,
            out: p.out ? ap(mm, p.out.x, p.out.y) : undefined,
          })),
        }));
      if (!mapped.length) return;
      const imgHref = imageFill(style);
      if (imgHref) {
        const b = pointsBounds(mapped.flatMap((m) => m.points));
        const asset = assetFor(imgHref, name);
        add(createNode('image', { name: 'Bild', assetId: asset.id, ...b, fit: 'cover', opacity }));
        return;
      }
      if (mapped.length > 1 && fill.type !== 'none') {
        // Compound shape (letters, icons with holes): one node, even-odd contours.
        const b = pointsBounds(mapped.flatMap((m) => m.points));
        add(createNode('path', { name, points: mapped[0].points, contours: mapped.slice(1), closed: true, fill, stroke, strokeWidth: sw, opacity, ...b }));
        return;
      }
      for (const sp of mapped) {
        const b = pointsBounds(sp.points);
        add(createNode('path', { name, points: sp.points, closed: sp.closed, fill, stroke, strokeWidth: sw, opacity, ...b }));
      }
    };
    const axisAligned = Math.abs(mm.b) < 1e-6 && Math.abs(mm.c) < 1e-6;
    switch (tag) {
      case 'svg':
      case 'g':
      case 'a': {
        if (tag === 'svg' && el !== svg) return;
        let group: SceneNode | null = parent;
        if (tag === 'g' && el.children.length > 1) {
          group = createNode('group', { name: el.getAttribute('id') ?? 'Gruppe', children: [] });
          add(group);
        }
        for (const c of Array.from(el.children)) walk(c, mm, style, group);
        return;
      }
      case 'rect': {
        const x = num('x'),
          y = num('y'),
          rw = num('width'),
          rh = num('height');
        const imgHref = imageFill(style);
        if (imgHref) {
          const p = ap(mm, x, y);
          const asset = assetFor(imgHref, el.getAttribute('id') ?? 'Bild');
          add(createNode('image', { name: 'Bild', assetId: asset.id, x: p.x, y: p.y, width: rw * Math.hypot(mm.a, mm.b), height: rh * Math.hypot(mm.c, mm.d), fit: 'cover', opacity }));
          return;
        }
        if (axisAligned) {
          const p = ap(mm, x, y);
          add(createNode('rect', { x: p.x, y: p.y, width: rw * mm.a, height: rh * mm.d, radius: num('rx', num('ry')) * mm.a, fill, stroke, strokeWidth: sw, opacity }));
        } else asPath([{ points: [{ x, y }, { x: x + rw, y }, { x: x + rw, y: y + rh }, { x, y: y + rh }], closed: true }], 'Rechteck');
        return;
      }
      case 'circle':
      case 'ellipse': {
        const cx = num('cx'),
          cy = num('cy');
        const rx = tag === 'circle' ? num('r') : num('rx');
        const ry = tag === 'circle' ? num('r') : num('ry');
        if (axisAligned) {
          const p = ap(mm, cx - rx, cy - ry);
          add(createNode('ellipse', { x: p.x, y: p.y, width: 2 * rx * mm.a, height: 2 * ry * mm.d, fill, stroke, strokeWidth: sw, opacity }));
        } else asPath(parsePathData(`M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`), 'Ellipse');
        return;
      }
      case 'line': {
        const a = ap(mm, num('x1'), num('y1'));
        const b = ap(mm, num('x2'), num('y2'));
        const x = Math.min(a.x, b.x),
          y = Math.min(a.y, b.y);
        add(
          createNode('line', {
            x,
            y,
            width: Math.abs(b.x - a.x) || 1,
            height: Math.abs(b.y - a.y) || 1,
            x1: a.x - x,
            y1: a.y - y,
            x2: b.x - x,
            y2: b.y - y,
            stroke: stroke.type === 'none' ? { type: 'solid', color: '#000000' } : stroke,
            strokeWidth: sw,
            opacity,
          }),
        );
        return;
      }
      case 'polyline':
      case 'polygon': {
        const v = (el.getAttribute('points') ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
        const pts: PathPoint[] = [];
        for (let k = 0; k + 1 < v.length; k += 2) pts.push({ x: v[k], y: v[k + 1] });
        asPath([{ points: pts, closed: tag === 'polygon' }], tag === 'polygon' ? 'Polygon' : 'Linienzug');
        return;
      }
      case 'path':
        asPath(parsePathData(el.getAttribute('d') ?? ''), el.getAttribute('id') ?? 'Pfad');
        return;
      case 'text': {
        const p = ap(mm, num('x'), num('y'));
        const fs = parseFloat(style['font-size'] ?? '16') * scaleOf(mm);
        add(
          createNode('text', {
            text: el.textContent?.trim() ?? '',
            x: p.x,
            y: p.y - fs * 0.92,
            fontSize: fs,
            fontFamily: style['font-family'] ?? undefined,
            fontWeight: parseInt(style['font-weight'] ?? '400') || 400,
            fill: fill.type === 'none' ? { type: 'solid', color: '#000000' } : fill,
            width: (el.textContent?.length ?? 1) * fs * 0.55,
            height: fs * 1.2,
            opacity,
          }),
        );
        return;
      }
      case 'image': {
        const href = hrefOf(el);
        if (!href.startsWith('data:image/')) return; // never fetch external resources
        const p = ap(mm, num('x'), num('y'));
        const asset = assetFor(href, el.getAttribute('id') ?? 'Bild');
        add(createNode('image', { name: 'Bild', assetId: asset.id, x: p.x, y: p.y, width: num('width') * Math.hypot(mm.a, mm.b), height: num('height') * Math.hypot(mm.c, mm.d), fit: 'fill', opacity }));
        return;
      }
      default:
        return;
    }
  };
  walk(svg, root, {}, null);
  // Fit any groups to their children.
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const fit = (n: SceneNode): { x: number; y: number; width: number; height: number } => {
    if (n.type !== 'group') return n;
    const rects = n.children.map((c) => fit(byId.get(c)!));
    if (!rects.length) return n;
    const minX = Math.min(...rects.map((r) => r.x)),
      minY = Math.min(...rects.map((r) => r.y));
    const maxX = Math.max(...rects.map((r) => r.x + r.width)),
      maxY = Math.max(...rects.map((r) => r.y + r.height));
    Object.assign(n, { x: minX, y: minY, width: maxX - minX, height: maxY - minY });
    return n;
  };
  nodes.forEach(fit);
  currentResolver = () => null;
  return { nodes, rootIds, assets, width: w * s, height: h * s };
}
