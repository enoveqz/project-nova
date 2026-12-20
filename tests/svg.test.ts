import { describe, expect, it } from 'vitest';
import { booleanNodes } from '../src/core/boolean';
import { createNode } from '../src/core/factory';
import { importSvg, parsePathData } from '../src/core/svgImport';

describe('SVG import', () => {
  it('parses path commands into points with bezier handles', () => {
    const [sub] = parsePathData('M10 10 L20 10 C25 10 30 15 30 20 Z');
    expect(sub.closed).toBe(true);
    expect(sub.points).toHaveLength(3);
    expect(sub.points[2].in).toEqual({ x: 30, y: 15 });
    const rel = parsePathData('m0 0 h10 v10 h-10 z')[0];
    expect(rel.points.map((p) => [p.x, p.y])).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
  });
  it('imports common elements as editable nodes with viewBox scaling', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 100 50">
      <rect x="10" y="10" width="20" height="10" rx="2" fill="#ff0000"/>
      <g transform="translate(50 0)"><circle cx="10" cy="10" r="5" fill="blue"/><path d="M0 30 L10 40" stroke="#000"/></g>
      <text x="5" y="45" font-size="8">Hi</text></svg>`;
    const r = importSvg(svg, 0, 0);
    const types = r.nodes.map((n) => n.type).sort();
    expect(types).toEqual(['ellipse', 'group', 'path', 'rect', 'text']);
    const rect = r.nodes.find((n) => n.type === 'rect')!;
    expect(rect).toMatchObject({ x: 20, y: 20, width: 40, height: 20 });
    const circle = r.nodes.find((n) => n.type === 'ellipse')!;
    expect(circle).toMatchObject({ x: 110, y: 10, width: 20, height: 20 });
    expect(r.rootIds).toHaveLength(3);
  });
  it('rejects garbage', () => {
    expect(() => importSvg('<div>no</div>')).toThrow();
  });
});

describe('boolean operations (paper.js)', () => {
  const a = createNode('rect', { x: 0, y: 0, width: 100, height: 100, fill: { type: 'solid', color: '#123456' } });
  const b = createNode('rect', { x: 50, y: 50, width: 100, height: 100 });
  it('unites two rectangles', () => {
    const u = booleanNodes([a, b], 'union')!;
    expect(u.type).toBe('path');
    expect(u).toMatchObject({ x: 0, y: 0, width: 150, height: 150 });
    expect(u.points).toHaveLength(8);
    expect(u.fill).toEqual({ type: 'solid', color: '#123456' });
  });
  it('intersects and subtracts', () => {
    expect(booleanNodes([a, b], 'intersect')!).toMatchObject({ x: 50, y: 50, width: 50, height: 50 });
    const s = booleanNodes([a, b], 'subtract')!;
    expect(s).toMatchObject({ x: 0, y: 0, width: 100, height: 100 });
    expect(s.points).toHaveLength(6);
  });
  it('keeps holes as contours', () => {
    const outer = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
    const inner = createNode('ellipse', { x: 25, y: 25, width: 50, height: 50 });
    const s = booleanNodes([outer, inner], 'subtract')!;
    expect(s.contours?.length).toBe(1);
  });
});

describe('Figma SVG exports', () => {
  it('keeps gradients, embedded images and compound paths', async () => {
    const { readFileSync } = await import('node:fs');
    const svg = readFileSync('tests/fixtures/figma-export.svg', 'utf8');
    const res = importSvg(svg, 0, 0);
    const bg = res.nodes.find((n) => n.type === 'rect') as any;
    expect(bg.fill.type).toBe('linear');
    expect(bg.fill.stops).toHaveLength(2);
    const img = res.nodes.find((n) => n.type === 'image') as any;
    expect(img).toBeTruthy();
    expect(res.assets).toHaveLength(1);
    expect(img.assetId).toBe(res.assets[0].id);
    const ring = res.nodes.find((n) => n.type === 'path') as any;
    expect(ring.contours).toHaveLength(1);
  });
});
