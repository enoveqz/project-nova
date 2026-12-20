import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/core/factory';
import { addNode, readableTextColor } from '../src/core/ops';
import { parseDocument, serializeDocument } from '../src/core/serialize';

describe('readableTextColor', () => {
  it('uses dark text inside a white frame and light text on the dark page', () => {
    const doc = createDocument();
    const page = doc.pages[0];
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200, fill: { type: 'solid', color: '#ffffff' } });
    addNode(page, frame);
    expect(readableTextColor(page, frame.id)).toBe('#16161d');
    const dark = createNode('frame', { x: 300, y: 0, width: 100, height: 100, fill: { type: 'solid', color: '#101018' } });
    addNode(page, dark);
    expect(readableTextColor(page, dark.id)).toBe('#f4f4f8');
  });
});

describe('serialize round trip', () => {
  it('keeps every node value (order-insensitive)', () => {
    const doc = createDocument();
    const page = doc.pages[0];
    const f = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    addNode(page, f);
    addNode(page, createNode('text', { text: 'Hi', x: 10, y: 10 }), f.id);
    addNode(page, createNode('star', { x: 50, y: 50, width: 40, height: 40 }), f.id);
    const canon = (v: any): any =>
      Array.isArray(v) ? v.map(canon) : v && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, canon(v[k])])) : v;
    const back = parseDocument(serializeDocument(doc));
    expect(canon(back.pages)).toEqual(canon(doc.pages));
  });
});
