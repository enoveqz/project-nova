import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/core/factory';
import { activePage, addNode } from '../src/core/ops';
import { DocumentError, parseDocument, serializeDocument } from '../src/core/serialize';

describe('project format', () => {
  it('round-trips a document', () => {
    const d = produce(createDocument('Test'), (x) => {
      addNode(activePage(x), createNode('text', { text: 'Hallo' }));
    });
    const back = parseDocument(serializeDocument(d));
    expect(back.name).toBe('Test');
    expect(Object.values(activePage(back).nodes)[0]).toMatchObject({ type: 'text', text: 'Hallo' });
  });
  it('rejects invalid files with a readable error', () => {
    expect(() => parseDocument('nope')).toThrow(DocumentError);
    expect(() => parseDocument('{"format":"other"}')).toThrow(/NOVA/);
  });
  it('repairs dangling references and fills defaults', () => {
    const d: any = JSON.parse(serializeDocument(createDocument()));
    d.pages[0].rootIds.push('missing');
    delete d.scene3d;
    const back = parseDocument(JSON.stringify(d));
    expect(back.pages[0].rootIds).toEqual([]);
    expect(back.scene3d.lights.length).toBeGreaterThan(0);
  });
  it('refuses files from a newer format', () => {
    const d: any = JSON.parse(serializeDocument(createDocument()));
    d.version = 99;
    expect(() => parseDocument(JSON.stringify(d))).toThrow(/neueren/);
  });
});
