import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/core/factory';
import { nodeBounds, snapRect } from '../src/core/geometry';
import * as ops from '../src/core/ops';
import type { NovaDocument } from '../src/core/types';
import { useEditor } from '../src/store/editor';

function docWith(...nodes: any[]) {
  return produce(createDocument(), (d) => {
    for (const n of nodes) ops.addNode(ops.activePage(d), n);
  });
}
const P = (d: NovaDocument) => ops.activePage(d);

describe('document operations', () => {
  it('adds, moves and deletes nodes', () => {
    const r = createNode('rect', { x: 10, y: 20, width: 100, height: 50 });
    let d = docWith(r);
    expect(P(d).rootIds).toEqual([r.id]);
    d = produce(d, (x) => ops.moveNodes(P(x), [r.id], 5, -5));
    expect(P(d).nodes[r.id]).toMatchObject({ x: 15, y: 15 });
    d = produce(d, (x) => ops.deleteNodes(P(x), [r.id]));
    expect(P(d).rootIds).toEqual([]);
    expect(P(d).nodes[r.id]).toBeUndefined();
  });

  it('groups and ungroups while preserving stacking order', () => {
    const a = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
    const b = createNode('rect', { x: 50, y: 50, width: 10, height: 10 });
    const c = createNode('rect', { x: 100, y: 0, width: 10, height: 10 });
    let d = docWith(a, b, c);
    let gid = '';
    d = produce(d, (x) => {
      gid = ops.groupNodes(P(x), [a.id, b.id])!;
    });
    expect(P(d).rootIds).toEqual([gid, c.id]);
    expect(P(d).nodes[gid]).toMatchObject({ x: 0, y: 0, width: 60, height: 60 });
    // Moving the group moves children.
    d = produce(d, (x) => ops.moveNodes(P(x), [gid], 10, 10));
    expect(P(d).nodes[b.id]).toMatchObject({ x: 60, y: 60 });
    d = produce(d, (x) => {
      ops.ungroup(P(x), gid);
    });
    expect(P(d).rootIds).toEqual([a.id, b.id, c.id]);
    expect(P(d).nodes[a.id].parentId).toBeNull();
  });

  it('resizing a group scales its children', () => {
    const a = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    const b = createNode('rect', { x: 50, y: 50, width: 50, height: 50 });
    let d = docWith(a, b);
    let gid = '';
    d = produce(d, (x) => {
      gid = ops.groupNodes(P(x), [a.id, b.id])!;
    });
    d = produce(d, (x) => ops.resizeNode(P(x), gid, { x: 0, y: 0, width: 200, height: 200 }));
    expect(P(d).nodes[b.id]).toMatchObject({ x: 100, y: 100, width: 100, height: 100 });
  });

  it('deleting the last child removes the empty group', () => {
    const a = createNode('rect');
    const b = createNode('rect', { x: 200 });
    let d = docWith(a, b);
    let gid = '';
    d = produce(d, (x) => {
      gid = ops.groupNodes(P(x), [a.id, b.id])!;
    });
    d = produce(d, (x) => ops.deleteNodes(P(x), [a.id, b.id]));
    expect(P(d).nodes[gid]).toBeUndefined();
    expect(P(d).rootIds).toEqual([]);
  });

  it('duplicates and pastes deep copies with fresh ids', () => {
    const f = createNode('frame', { x: 0, y: 0, width: 300, height: 300 });
    const t = createNode('text', { text: 'Hi', x: 10, y: 10 });
    let d = docWith(f);
    d = produce(d, (x) => {
      ops.addNode(P(x), t, f.id);
    });
    let dup: string[] = [];
    d = produce(d, (x) => {
      dup = ops.duplicateNodes(P(x), [f.id]);
    });
    const copy = P(d).nodes[dup[0]] as any;
    expect(copy.id).not.toBe(f.id);
    expect(copy.children).toHaveLength(1);
    expect(copy.children[0]).not.toBe(t.id);
    expect(P(d).nodes[copy.children[0]].parentId).toBe(copy.id);
    const clip = ops.copyNodes(P(d), [f.id]);
    let pasted: string[] = [];
    d = produce(d, (x) => {
      pasted = ops.pasteNodes(P(x), clip);
    });
    expect(Object.keys(P(d).nodes)).toHaveLength(6);
    expect(P(d).nodes[pasted[0]].x).toBe(20);
  });

  it('reorders, aligns and distributes', () => {
    const a = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
    const b = createNode('rect', { x: 40, y: 30, width: 20, height: 10 });
    const c = createNode('rect', { x: 100, y: 5, width: 10, height: 10 });
    let d = docWith(a, b, c);
    d = produce(d, (x) => ops.reorder(P(x), [a.id], 'front'));
    expect(P(d).rootIds).toEqual([b.id, c.id, a.id]);
    d = produce(d, (x) => ops.alignNodes(P(x), [a.id, b.id, c.id], 'top'));
    expect([a, b, c].map((n) => P(d).nodes[n.id].y)).toEqual([0, 0, 0]);
    d = produce(d, (x) => ops.distributeNodes(P(x), [a.id, b.id, c.id], 'x'));
    // span 0..110, widths 40 → gap 35
    expect(P(d).nodes[b.id].x).toBe(45);
  });

  it('reparents into frames keeping page coordinates', () => {
    const f = createNode('frame', { x: 0, y: 0, width: 300, height: 300 });
    const r = createNode('rect', { x: 20, y: 20 });
    let d = docWith(f, r);
    d = produce(d, (x) => ops.reparent(P(x), [r.id], f.id));
    expect((P(d).nodes[f.id] as any).children).toEqual([r.id]);
    expect(P(d).rootIds).toEqual([f.id]);
    expect(P(d).nodes[r.id]).toMatchObject({ x: 20, y: 20, parentId: f.id });
    expect(ops.frameAt(P(d), 50, 50)).toBe(f.id);
  });

  it('updateNode routes geometry through move/resize', () => {
    const p = createNode('path', { points: [{ x: 0, y: 0 }, { x: 10, y: 10 }], x: 0, y: 0, width: 10, height: 10 });
    let d = docWith(p);
    d = produce(d, (x) => ops.updateNode(P(x), p.id, { width: 20, x: 5 }));
    expect((P(d).nodes[p.id] as any).points[1]).toMatchObject({ x: 25, y: 10 });
  });

  it('extrudes 2D shapes into 3D objects', () => {
    const star = createNode('star', { x: 0, y: 0, width: 100, height: 100, fill: { type: 'solid', color: '#ff0000' } });
    const o = ops.extrudeFromNode(star, 0.5)!;
    expect(o.kind).toBe('extrude');
    expect(o.shape).toHaveLength(10);
    expect(o.material.color).toBe('#ff0000');
    expect(ops.extrudeFromNode(createNode('line'))).toBeNull();
  });

  it('computes rotated bounds and snaps', () => {
    const page = P(createDocument());
    const r = createNode('rect', { x: 0, y: 0, width: 100, height: 100, rotation: 45 });
    const b = nodeBounds(page, r);
    expect(b.width).toBeCloseTo(141.42, 1);
    const snap = snapRect({ x: 103, y: 0, width: 10, height: 10 }, [{ x: 0, y: 0, width: 100, height: 100 }], 5);
    expect(snap.dx).toBe(-3);
    expect(snap.guides[0].axis).toBe('x');
  });
});

describe('editor store history', () => {
  it('undo/redo and gesture transactions', () => {
    const s = useEditor.getState();
    s.newDocument();
    const r = createNode('rect');
    s.apply('add', (d) => {
      ops.addNode(ops.activePage(d), r);
    });
    expect(useEditor.getState().past).toHaveLength(1);
    // A drag with many preview frames is one undo step.
    s.begin();
    for (let i = 1; i <= 10; i++) s.previewFromBase((d) => ops.moveNodes(ops.activePage(d), [r.id], i, 0));
    s.commit('move');
    expect(ops.activePage(useEditor.getState().doc).nodes[r.id].x).toBe(10);
    expect(useEditor.getState().past).toHaveLength(2);
    s.undo();
    expect(ops.activePage(useEditor.getState().doc).nodes[r.id].x).toBe(0);
    s.undo();
    expect(ops.activePage(useEditor.getState().doc).nodes[r.id]).toBeUndefined();
    s.redo();
    s.redo();
    expect(ops.activePage(useEditor.getState().doc).nodes[r.id].x).toBe(10);
  });

  it('merges rapid changes with the same merge key', () => {
    const s = useEditor.getState();
    s.newDocument();
    const r = createNode('rect');
    s.apply('add', (d) => {
      ops.addNode(ops.activePage(d), r);
    });
    for (let i = 0; i < 5; i++) s.apply('color', (d) => ops.updateNode(ops.activePage(d), r.id, { opacity: i / 10 }), 'op');
    expect(useEditor.getState().past).toHaveLength(2);
  });
});
