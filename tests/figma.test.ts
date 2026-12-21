import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { computeAutoLayout, layoutPage, moveInAutoLayout, setAutoLayout, wrapInAutoLayout } from '../src/core/autolayout';
import { constrainRect } from '../src/core/constraints';
import { createComponent, createInstance, detachInstance, detachInstancesOfDeleted, resolveInstance, setInstanceOverride, virtualId } from '../src/core/components';
import { createDocument, createNode } from '../src/core/factory';
import * as ops from '../src/core/ops';
import { parseDocument, serializeDocument } from '../src/core/serialize';
import { applyStyle, createColorStyle, createTextStyle, deleteStyle, styleFromNode, updateStyle } from '../src/core/styles';
import type { AutoLayout, FrameNode, NovaDocument, TextNode } from '../src/core/types';
import { executeActions, describeContext } from '../src/ai/tools';
import { useEditor } from '../src/store/editor';

const P = (d: NovaDocument) => ops.activePage(d);
const L = (p: Partial<AutoLayout> = {}): AutoLayout => ({ mode: 'horizontal', gap: 10, padding: { t: 5, r: 5, b: 5, l: 5 }, align: 'start', crossAlign: 'start', ...p });

describe('computeAutoLayout', () => {
  it('stacks fixed children horizontally with gap and padding', () => {
    const r = computeAutoLayout(L(), { width: 300, height: 100 }, [
      { width: 50, height: 20 },
      { width: 70, height: 40 },
    ]);
    expect(r.boxes).toEqual([
      { x: 5, y: 5, width: 50, height: 20 },
      { x: 65, y: 5, width: 70, height: 40 },
    ]);
    expect(r.width).toBe(300);
  });

  it('hugs content and centres on the cross axis', () => {
    const r = computeAutoLayout(L({ crossAlign: 'center' }), { width: 999, height: 999, widthMode: 'hug', heightMode: 'hug' }, [
      { width: 50, height: 20 },
      { width: 70, height: 40 },
    ]);
    expect(r.width).toBe(5 + 50 + 10 + 70 + 5);
    expect(r.height).toBe(50);
    expect(r.boxes[0].y).toBe(15);
  });

  it('shares remaining space between fill children and stretches', () => {
    const r = computeAutoLayout(L({ mode: 'vertical', crossAlign: 'stretch' }), { width: 200, height: 210 }, [
      { width: 10, height: 50 },
      { width: 10, height: 10, heightMode: 'fill' },
      { width: 10, height: 10, heightMode: 'fill' },
    ]);
    expect(r.boxes.map((b) => b.height)).toEqual([50, 65, 65]);
    expect(r.boxes.every((b) => b.width === 190)).toBe(true);
    expect(r.boxes[2].y).toBe(5 + 50 + 10 + 65 + 10);
  });

  it('supports end, center and space-between alignment', () => {
    const items = [{ width: 20, height: 10 }, { width: 20, height: 10 }];
    expect(computeAutoLayout(L({ align: 'end' }), { width: 100, height: 20 }, items).boxes[0].x).toBe(100 - 5 - 50);
    expect(computeAutoLayout(L({ align: 'center' }), { width: 100, height: 20 }, items).boxes[0].x).toBe(5 + (90 - 50) / 2);
    expect(computeAutoLayout(L({ align: 'space-between' }), { width: 100, height: 20 }, items).boxes[1].x).toBe(75);
  });

  it('wraps into rows', () => {
    const items = [0, 1, 2].map(() => ({ width: 40, height: 10 }));
    const r = computeAutoLayout(L({ wrap: true }), { width: 110, height: 100, heightMode: 'hug' }, items);
    expect(r.boxes[2]).toMatchObject({ x: 5, y: 25 });
    expect(r.height).toBe(5 + 10 + 10 + 10 + 5);
  });
});

describe('auto layout on documents', () => {
  function setup() {
    const f = createNode('frame', { x: 100, y: 100, width: 400, height: 300 });
    const a = createNode('rect', { x: 0, y: 0, width: 40, height: 40 });
    const b = createNode('rect', { x: 0, y: 0, width: 60, height: 30 });
    let d = produce(createDocument(), (x) => {
      ops.addNode(P(x), f);
      ops.addNode(P(x), a, f.id);
      ops.addNode(P(x), b, f.id);
      setAutoLayout(P(x), f.id, { mode: 'horizontal', gap: 8, padding: { t: 10, r: 10, b: 10, l: 10 } });
    });
    return { d, f, a, b };
  }

  it('positions children and hugs, nested layouts settle', () => {
    let { d, f, a, b } = setup();
    expect(P(d).nodes[a.id]).toMatchObject({ x: 110, y: 110 });
    expect(P(d).nodes[b.id]).toMatchObject({ x: 158, y: 110 });
    d = produce(d, (x) => {
      const fr = P(x).nodes[f.id] as FrameNode;
      fr.widthMode = 'hug';
      fr.heightMode = 'hug';
      layoutPage(P(x));
    });
    expect(P(d).nodes[f.id]).toMatchObject({ width: 10 + 40 + 8 + 60 + 10, height: 60 });
  });

  it('runs automatically through the store pipeline and reorders by drag position', () => {
    const { d, f, a, b } = setup();
    useEditor.getState().loadDocument(d);
    useEditor.getState().apply('w', (x) => ops.updateNode(P(x), a.id, { width: 100 }));
    expect(P(useEditor.getState().doc).nodes[b.id].x).toBe(110 + 100 + 8);
    useEditor.getState().apply('reorder', (x) => {
      moveInAutoLayout(P(x), a.id, { x: 400, y: 120 });
    });
    const st = P(useEditor.getState().doc);
    expect((st.nodes[f.id] as FrameNode).children).toEqual([b.id, a.id]);
    expect(st.nodes[b.id].x).toBe(110);
  });

  it('wraps a selection in an auto-layout frame (Shift+A)', () => {
    const a = createNode('rect', { x: 0, y: 0, width: 20, height: 20 });
    const b = createNode('rect', { x: 50, y: 0, width: 20, height: 20 });
    let fid: string | null = null;
    const d = produce(createDocument(), (x) => {
      ops.addNode(P(x), a);
      ops.addNode(P(x), b);
      fid = wrapInAutoLayout(P(x), [b.id, a.id]);
    });
    const f = P(d).nodes[fid!] as FrameNode;
    expect(f.layout).toMatchObject({ mode: 'horizontal', gap: 30 });
    expect(f.children).toEqual([a.id, b.id]);
    expect(f).toMatchObject({ x: 0, y: 0, width: 70, height: 20 });
  });
});

describe('constraints', () => {
  const from = { x: 0, y: 0, width: 100, height: 100 };
  const to = { x: 0, y: 0, width: 200, height: 150 };
  const c = { x: 10, y: 10, width: 20, height: 20 };
  it('computes every mode', () => {
    expect(constrainRect(c, from, to, { h: 'left', v: 'top' })).toEqual(c);
    expect(constrainRect(c, from, to, { h: 'right', v: 'bottom' })).toEqual({ x: 110, y: 60, width: 20, height: 20 });
    expect(constrainRect(c, from, to, { h: 'left-right', v: 'top-bottom' })).toEqual({ x: 10, y: 10, width: 120, height: 70 });
    expect(constrainRect(c, from, to, { h: 'center', v: 'center' })).toEqual({ x: 60, y: 35, width: 20, height: 20 });
    expect(constrainRect(c, from, to, { h: 'scale', v: 'scale' })).toEqual({ x: 20, y: 15, width: 40, height: 30 });
  });
  it('applies on frame resize', () => {
    const f = createNode('frame', { x: 0, y: 0, width: 100, height: 100 });
    const r = createNode('rect', { x: 70, y: 70, width: 20, height: 20, constraints: { h: 'right', v: 'bottom' } });
    let d = produce(createDocument(), (x) => {
      ops.addNode(P(x), f);
      ops.addNode(P(x), r, f.id);
    });
    d = produce(d, (x) => ops.updateNode(P(x), f.id, { width: 300, height: 200 }));
    expect(P(d).nodes[r.id]).toMatchObject({ x: 270, y: 170, width: 20 });
  });
});

describe('components', () => {
  function setup() {
    const card = createNode('frame', { name: 'Card', x: 0, y: 0, width: 200, height: 100, fill: { type: 'solid', color: '#ffffff' } });
    const title = createNode('text', { text: 'Titel', x: 10, y: 10, width: 80, height: 20 });
    const dot = createNode('ellipse', { x: 150, y: 50, width: 20, height: 20, constraints: { h: 'right', v: 'top' } });
    let inst = '';
    const d = produce(createDocument(), (x) => {
      ops.addNode(P(x), card);
      ops.addNode(P(x), title, card.id);
      ops.addNode(P(x), dot, card.id);
      createComponent(P(x), card.id);
      inst = createInstance(x, P(x), card.id, { x: 500, y: 0 });
    });
    return { d, card, title, dot, inst };
  }

  it('resolves instance content at the instance position, with constraints on resize', () => {
    let { d, title, dot, inst } = setup();
    const r = resolveInstance(d.pages, P(d).nodes[inst] as FrameNode)!;
    expect(r.page.nodes[virtualId(inst, title.id)]).toMatchObject({ x: 510, y: 10 });
    d = produce(d, (x) => ops.updateNode(P(x), inst, { width: 300 }));
    const r2 = resolveInstance(d.pages, P(d).nodes[inst] as FrameNode)!;
    expect(r2.page.nodes[virtualId(inst, dot.id)].x).toBe(500 + 250);
  });

  it('applies overrides and propagates main edits', () => {
    let { d, card, title, dot, inst } = setup();
    d = produce(d, (x) => {
      setInstanceOverride(P(x), inst, title.id, { text: 'Hallo' });
      setInstanceOverride(P(x), inst, dot.id, { visible: false, fill: { type: 'solid', color: '#ff0000' } });
      ops.updateNode(P(x), card.id, { fill: { type: 'solid', color: '#000000' } });
      ops.updateNode(P(x), title.id, { fontSize: 50 });
    });
    const r = resolveInstance(d.pages, P(d).nodes[inst] as FrameNode)!;
    const t = r.page.nodes[virtualId(inst, title.id)] as TextNode;
    expect(t.text).toBe('Hallo');
    expect(t.fontSize).toBe(50);
    expect(r.page.nodes[virtualId(inst, dot.id)]).toMatchObject({ visible: false, fill: { color: '#ff0000' } });
    expect(r.root.fill).toEqual({ type: 'solid', color: '#000000' });
    d = produce(d, (x) => setInstanceOverride(P(x), inst, title.id, { text: null }));
    expect((P(d).nodes[inst] as FrameNode).overrides![title.id]).toBeUndefined();
  });

  it('detaches into real nodes and on main deletion', () => {
    let { d, card, title, inst } = setup();
    d = produce(d, (x) => setInstanceOverride(P(x), inst, title.id, { text: 'Lösen' }));
    let d2 = produce(d, (x) => {
      detachInstance(x, P(x), inst);
    });
    const f = P(d2).nodes[inst] as FrameNode;
    expect(f.instanceOf).toBeUndefined();
    expect(f.children.length).toBe(2);
    expect((P(d2).nodes[f.children[0]] as TextNode).text).toBe('Lösen');
    d2 = produce(d, (x) => {
      detachInstancesOfDeleted(x, P(x), [card.id]);
      ops.deleteNodes(P(x), [card.id]);
    });
    expect((P(d2).nodes[inst] as FrameNode).children.length).toBe(2);
  });

  it('turns a group into a component frame', () => {
    const a = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
    const b = createNode('rect', { x: 20, y: 20, width: 10, height: 10 });
    const d = produce(createDocument(), (x) => {
      ops.addNode(P(x), a);
      ops.addNode(P(x), b);
      const g = ops.groupNodes(P(x), [a.id, b.id])!;
      createComponent(P(x), g);
    });
    const comp = Object.values(P(d).nodes).find((n) => n.type === 'frame') as FrameNode;
    expect(comp).toMatchObject({ isComponent: true, width: 30, height: 30 });
  });
});

describe('shared styles', () => {
  it('creates, applies, propagates and unlinks', () => {
    const r = createNode('rect', { fill: { type: 'solid', color: '#123456' } });
    const t = createNode('text', { text: 'A', fontSize: 12 });
    let cs = '';
    let ts = '';
    let d = produce(createDocument(), (x) => {
      ops.addNode(P(x), r);
      ops.addNode(P(x), t);
      cs = styleFromNode(x, P(x), r.id, 'color', 'Primär');
      ts = createTextStyle(x, 'H1', { fontFamily: 'Inter', fontSize: 48, fontWeight: 700, lineHeight: 1.1, letterSpacing: 0 });
      applyStyle(x, P(x), [t.id], ts);
      applyStyle(x, P(x), [t.id], cs);
    });
    expect(P(d).nodes[t.id]).toMatchObject({ fontSize: 48, fontWeight: 700, textStyleId: ts, fillStyleId: cs, fill: { color: '#123456' } });
    d = produce(d, (x) => {
      updateStyle(x, cs, { color: '#abcdef' });
      updateStyle(x, ts, { fontSize: 64 });
    });
    expect(P(d).nodes[r.id].fill).toEqual({ type: 'solid', color: '#abcdef' });
    expect(P(d).nodes[t.id]).toMatchObject({ fontSize: 64, fill: { color: '#abcdef' } });
    d = produce(d, (x) => ops.updateNode(P(x), r.id, { fill: { type: 'solid', color: '#000' } }));
    expect(P(d).nodes[r.id].fillStyleId).toBeUndefined();
    d = produce(d, (x) => deleteStyle(x, ts));
    expect(P(d).nodes[t.id].textStyleId).toBeUndefined();
    expect(createColorStyle).toBeTypeOf('function');
  });
});

describe('serialization of Figma features', () => {
  it('round-trips layout, components, styles, grids, constraints', () => {
    const f = createNode('frame', {
      x: 0, y: 0, width: 200, height: 100,
      layout: L(), widthMode: 'hug',
      layoutGrids: [{ type: 'columns', count: 12, gutter: 20, margin: 40, size: 8, color: 'rgba(255,0,0,0.1)', visible: true }],
    });
    const c = createNode('rect', { width: 10, height: 10, widthMode: 'fill', constraints: { h: 'center', v: 'scale' } });
    let d = produce(createDocument(), (x) => {
      ops.addNode(P(x), f);
      ops.addNode(P(x), c, f.id);
      createComponent(P(x), f.id);
      createInstance(x, P(x), f.id);
      styleFromNode(x, P(x), c.id, 'color', 'Blau');
    });
    const back = parseDocument(serializeDocument(d));
    expect(back.pages).toEqual(JSON.parse(JSON.stringify(d.pages)));
    expect(back.styles).toEqual(d.styles);
  });

  it('loads old files with defaults', () => {
    const old = JSON.parse(serializeDocument(createDocument()));
    delete old.styles;
    old.colorStyles = [{ id: 'c1', name: 'Rot', color: '#f00' }];
    old.pages[0].nodes.x = { id: 'x', type: 'rect', x: 0, y: 0, width: 1, height: 1, fillStyleId: 'missing' };
    old.pages[0].rootIds = ['x'];
    const d = parseDocument(JSON.stringify(old));
    expect(d.styles).toEqual([{ id: 'c1', name: 'Rot', type: 'color', color: '#f00' }]);
    expect(d.pages[0].nodes.x.fillStyleId).toBeUndefined();
  });
});

describe('AI tools for Figma features', () => {
  it('builds an auto-layout component with instances and styles', () => {
    let res: any;
    const d = produce(createDocument(), (x) => {
      res = executeActions(x, [
        { tool: 'create_frame', ref: 'btn', args: { name: 'Button', x: 0, y: 0, width: 100, height: 40 } },
        { tool: 'create_text', ref: 'lbl', args: { parentId: '$btn', x: 0, y: 0, text: 'Los', fontSize: 16 } },
        { tool: 'set_auto_layout', args: { id: '$btn', mode: 'horizontal', gap: 8, padding: [12, 24], align: 'center', crossAlign: 'center', width: 'hug', height: 'hug' } },
        { tool: 'create_component', ref: 'comp', args: { id: '$btn' } },
        { tool: 'create_instance', ref: 'i1', args: { componentId: '$comp', x: 300, y: 0 } },
        { tool: 'set_instance_override', args: { instanceId: '$i1', childId: '$lbl', text: 'Weiter' } },
        { tool: 'create_color_style', ref: 'cs', args: { name: 'Primär', color: '#3355ff' } },
        { tool: 'apply_style', args: { styleId: '$cs', ids: ['$btn'] } },
        { tool: 'create_text_style', ref: 'ts', args: { name: 'Body', fontSize: 18, fontWeight: 400 } },
        { tool: 'apply_style', args: { styleId: '$ts', ids: ['$lbl'] } },
        { tool: 'set_layout_grid', args: { id: '$btn', grids: [{ type: 'columns', count: 4 }] } },
        { tool: 'set_constraints', args: { id: '$lbl', horizontal: 'center', vertical: 'center' } },
        { tool: 'set_sizing', args: { id: '$lbl', width: 'hug' } },
        { tool: 'create_instance', ref: 'i2', args: { componentId: '$comp', x: 600, y: 0 } },
        { tool: 'detach_instance', args: { id: '$i2' } },
      ]);
    });
    expect(res.results.filter((r: any) => !r.ok)).toEqual([]);
    const ctx = describeContext(d, []);
    expect(ctx).toMatch(/AL h/);
    expect(ctx).toMatch(/Komponente/);
    expect(ctx).toMatch(/Instanz von/);
    expect(ctx).toMatch(/Stile:/);
  });
});
