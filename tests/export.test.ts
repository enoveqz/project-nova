import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/core/factory';
import { activePage, addNode } from '../src/core/ops';
import { pageToSvg } from '../src/render/exporter';

describe('SVG export', () => {
  it('renders the page with gradients, text and frames', () => {
    const f = createNode('frame', { x: 0, y: 0, width: 400, height: 300, name: 'F' });
    const r = createNode('rect', { x: 10, y: 10, width: 50, height: 50, radius: 8, fill: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }] }, shadow: { x: 0, y: 4, blur: 8, color: '#000' } });
    const t = createNode('text', { text: 'A & B\nZeile 2', x: 20, y: 100 });
    const d = produce(createDocument(), (x) => {
      const p = activePage(x);
      addNode(p, f);
      addNode(p, r, f.id);
      addNode(p, t, f.id);
    });
    const { svg, width, height } = pageToSvg(d, activePage(d));
    expect(width).toBe(480);
    expect(height).toBe(380);
    expect(svg).toContain('<linearGradient');
    expect(svg).toContain('clipPath');
    expect(svg).toContain('feDropShadow');
    expect(svg).toContain('A &amp; B');
    expect(svg).toContain('Zeile 2');
    expect(svg).not.toContain('data-frame-label');
    const only = pageToSvg(d, activePage(d), { ids: [r.id] });
    expect(only.width).toBe(50);
  });
});
