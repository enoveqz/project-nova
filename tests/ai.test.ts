import { produce } from 'immer';
import { describe, expect, it, vi } from 'vitest';
import { parseActions, runAgent, systemPrompt, visibleText } from '../src/ai/agent';
import { streamChat } from '../src/ai/providers';
import { describeContext, executeActions, toolCatalog } from '../src/ai/tools';
import { createDocument, createNode } from '../src/core/factory';
import { activePage, addNode } from '../src/core/ops';
import type { NovaDocument } from '../src/core/types';

const run = (d: NovaDocument, actions: any[]) => {
  let out: ReturnType<typeof executeActions> | null = null;
  const next = produce(d, (x) => {
    out = executeActions(x, actions, { prompt: 't' });
  });
  return { doc: next, out: out! as ReturnType<typeof executeActions> };
};

describe('AI tool execution', () => {
  it('creates nested, editable objects using refs', () => {
    const { doc, out } = run(createDocument(), [
      { tool: 'create_frame', ref: 'f', args: { name: 'Landing', x: 0, y: 0, width: 1440, height: 900, fill: '#0b0b12' } },
      { tool: 'create_text', ref: 'h', args: { parentId: '$f', x: 100, y: 100, text: 'Hello', fontSize: 80, color: '#fff' } },
      { tool: 'create_rectangle', args: { parentId: '$f', x: 100, y: 300, width: 200, height: 56, radius: 28, fill: { gradient: { angle: 90, stops: [{ offset: 0, color: '#f00' }, { offset: 1, color: '#00f' }] } } } },
    ]);
    expect(out.results.every((r) => r.ok)).toBe(true);
    const page = activePage(doc);
    const frame = page.nodes[out.results[0].id!] as any;
    expect(frame.children).toHaveLength(2);
    const text = page.nodes[out.results[1].id!] as any;
    expect(text.parentId).toBe(frame.id);
    expect(text.width).toBeGreaterThan(50);
    expect(text.meta.ai.prompt).toBe('t');
    expect((page.nodes[out.results[2].id!] as any).fill.type).toBe('linear');
  });

  it('modifies existing objects instead of rebuilding', () => {
    const t = createNode('text', { text: 'Title', fontSize: 40 });
    const d = produce(createDocument(), (x) => {
      addNode(activePage(x), t);
    });
    const { doc, out } = run(d, [
      { tool: 'set_typography', args: { id: t.id, fontSize: 96 } },
      { tool: 'move_object', args: { id: t.id, x: 500, y: 20 } },
      { tool: 'update_object', args: { id: t.id, props: { opacity: 0.5, evil: 'x' } } },
    ]);
    expect(out.results.map((r) => r.ok)).toEqual([true, true, true]);
    expect(out.results[2].message).toContain('evil');
    expect(activePage(doc).nodes[t.id]).toMatchObject({ fontSize: 96, x: 500, y: 20, opacity: 0.5 });
    expect(Object.keys(activePage(doc).nodes)).toHaveLength(1);
  });

  it('validates parameters and reports useful errors', () => {
    const { out } = run(createDocument(), [
      { tool: 'create_rectangle', args: { x: 0, y: 0, width: -5, height: 10 } },
      { tool: 'rm_rf', args: {} },
      { tool: 'delete_objects', args: { ids: ['nope'] } },
      { tool: 'set_color', args: { id: 'x', fill: 'javascript:alert(1)' } },
    ]);
    expect(out.results.every((r) => !r.ok)).toBe(true);
    expect(out.results[0].message).toMatch(/width/);
    expect(out.results[1].message).toMatch(/Unbekanntes/);
    expect(out.results[2].message).toMatch(/existiert nicht/);
  });

  it('creates 3D objects and extrusions', () => {
    const s = createNode('polygon', { x: 0, y: 0, width: 100, height: 100 });
    const d = produce(createDocument(), (x) => {
      addNode(activePage(x), s);
    });
    const { doc, out } = run(d, [
      { tool: 'create_3d_object', ref: 'c', args: { primitive: 'torus', color: '#c0c0c0', metalness: 1, rotation: [90, 0, 0] } },
      { tool: 'apply_material', args: { id: '$c', roughness: 0.1 } },
      { tool: 'extrude_shape', args: { id: s.id, depth: 0.3 } },
    ]);
    expect(out.results.every((r) => r.ok)).toBe(true);
    expect(doc.scene3d.order).toHaveLength(2);
    const torus = doc.scene3d.objects[out.results[0].id!];
    expect(torus.material).toMatchObject({ color: '#c0c0c0', metalness: 1, roughness: 0.1 });
    expect(torus.rotation[0]).toBeCloseTo(Math.PI / 2);
  });

  it('imports SVG via create_svg as a group', () => {
    const { doc, out } = run(createDocument(), [
      { tool: 'create_svg', args: { x: 10, y: 10, width: 48, name: 'Logo', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#8b7bff"/><path d="M8 12h8" stroke="#fff"/></svg>' } },
    ]);
    expect(out.results[0].ok).toBe(true);
    const g = activePage(doc).nodes[out.results[0].id!];
    expect(g).toMatchObject({ type: 'group', name: 'Logo' });
  });

  it('describes context including selection', () => {
    const t = createNode('text', { text: 'Headline' });
    const d = produce(createDocument(), (x) => {
      addNode(activePage(x), t);
    });
    const c = describeContext(d, [t.id]);
    expect(c).toContain(t.id);
    expect(c).toContain('[AUSGEWÄHLT]');
    expect(c).toContain('"Headline"');
  });

  it('builds a tool catalog from the schemas', () => {
    const cat = toolCatalog();
    expect(cat).toContain('create_rectangle(');
    expect(cat).toContain('primitive: "box"|"sphere"');
    expect(systemPrompt()).toContain('extrude_shape');
  });
});

describe('model output parsing', () => {
  it('extracts actions from a nova block and hides it from the user', () => {
    const txt = 'Ich mache das.\n```nova\n{"actions":[{"tool":"create_ellipse","args":{"x":0,"y":0,"width":10,"height":10}}]}\n```';
    expect(parseActions(txt).actions).toHaveLength(1);
    expect(visibleText(txt)).toBe('Ich mache das.');
  });
  it('accepts bare arrays and json fences, reports broken JSON', () => {
    expect(parseActions('```json\n[{"tool":"create_star","args":{}}]\n```').actions).toHaveLength(1);
    expect(parseActions('```nova\n{"actions":[{"tool": ]}\n```').error).toBeTruthy();
    expect(parseActions('Nur eine Antwort.').actions).toHaveLength(0);
  });
});

describe('agent loop', () => {
  it('repairs failed actions in a second round', async () => {
    const replies = [
      'Los.\n```nova\n{"actions":[{"tool":"create_rectangle","args":{"x":0,"y":0,"width":0,"height":10}}]}\n```',
      'Korrigiert.\n```nova\n{"actions":[{"tool":"create_rectangle","args":{"x":0,"y":0,"width":10,"height":10}}]}\n```',
    ];
    let call = 0;
    const transport = {
      stream: async (_s: string, _m: any, onText: (t: string) => void) => {
        const r = replies[call++];
        onText(r);
        return r;
      },
    };
    let doc = createDocument();
    const rounds: boolean[][] = [];
    const hist = await runAgent(
      transport,
      [],
      'Mach ein Rechteck',
      {
        context: () => describeContext(doc, []),
        execute: (actions) => {
          const r = run(doc, actions);
          doc = r.doc;
          return r.out.results;
        },
        onAssistantText: () => {},
        onResults: (res) => rounds.push(res.map((x) => x.ok)),
      },
      new AbortController().signal,
    );
    expect(call).toBe(2);
    expect(rounds).toEqual([[false], [true]]);
    expect(Object.keys(activePage(doc).nodes)).toHaveLength(1);
    // History keeps the request but drops the bulky context dump of earlier turns.
    expect(hist[0].content.startsWith('KONTEXT')).toBe(false);
  });
});

describe('providers (protocol level, mocked HTTP)', () => {
  const body = (chunks: string[]) =>
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch));
        c.close();
      },
    });

  it('streams Ollama NDJSON', async () => {
    const f = vi.fn(async () => new Response(body(['{"message":{"content":"Hal"},"done":false}\n{"message":{"content":"lo"},"do', 'ne":false}\n{"done":true}\n'])));
    vi.stubGlobal('fetch', f);
    let out = '';
    for await (const t of streamChat({ kind: 'ollama', baseUrl: 'http://x:11434/', model: 'm' }, 'sys', [{ role: 'user', content: 'hi' }])) out += t;
    expect(out).toBe('Hallo');
    const [url, init] = f.mock.calls[0] as any;
    expect(url).toBe('http://x:11434/api/chat');
    expect(JSON.parse(init.body).messages[0]).toEqual({ role: 'system', content: 'sys' });
    vi.unstubAllGlobals();
  });

  it('streams OpenAI-compatible SSE with auth', async () => {
    const f = vi.fn(async () => new Response(body(['data: {"choices":[{"delta":{"content":"A"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"B"}}]}\n\ndata: [DONE]\n\n'])));
    vi.stubGlobal('fetch', f);
    let out = '';
    for await (const t of streamChat({ kind: 'openai', baseUrl: 'http://x/v1', model: 'm', apiKey: 'k' }, 's', [])) out += t;
    expect(out).toBe('AB');
    expect((f.mock.calls[0] as any)[1].headers.authorization).toBe('Bearer k');
    vi.unstubAllGlobals();
  });

  it('gives a helpful error when Ollama is not running', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    const it = streamChat({ kind: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'm' }, 's', []);
    await expect(it.next()).rejects.toThrow(/ollama serve/);
    vi.unstubAllGlobals();
  });

  it('requires an API key for Anthropic', async () => {
    const it = streamChat({ kind: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-opus-5-5' }, 's', []);
    await expect(it.next()).rejects.toThrow(/API-Schlüssel/);
  });
});
