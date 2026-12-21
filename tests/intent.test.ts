import { describe, expect, it } from 'vitest';
import { filterActions, gateFor, wantsCanvasChange } from '../src/ai/intent';
import { runAgent } from '../src/ai/agent';

describe('intent gate', () => {
  it.each(['Was kannst du alles?', 'Hallo', 'Welche Schrift passt zu einem Architekturbüro?', 'Wie kann ich einen Button bauen?', 'Wie importiere ich eine fig Datei?', 'Wo finde ich den Export?', 'How do I add a frame?', 'Was machst du so?', 'Erklär mir Auto Layout', 'Was denkst du über das Design?'])(
    'no canvas for "%s"',
    (t) => expect(wantsCanvasChange(t)).toBe(false),
  );
  it.each(['Leg mir einen schwarzen Button „Kontakt“ an.', 'Bau mir eine Landing Page', 'mach das rot', 'Erstelle ein Logo', 'Lösch den Kreis', 'Kannst du mir einen Header gestalten?', 'design a poster', 'Verschieb den Titel nach links', 'Animier den Würfel'])(
    'canvas allowed for "%s"',
    (t) => expect(wantsCanvasChange(t)).toBe(true),
  );
  it('blocks doc and self tools, keeps web', () => {
    const r = filterActions(
      [
        { tool: 'create_text', args: {} },
        { tool: 'set_ui', args: {} },
        { tool: 'web_search', args: {} },
      ] as any,
      gateFor('Was kannst du alles?'),
    );
    expect(r.allowed.map((a) => a.tool)).toEqual(['web_search']);
    expect(r.blocked.map((a) => a.tool)).toEqual(['create_text', 'set_ui']);
  });
  it('allows set_ui when asked to adapt NOVA', () => expect(gateFor('Pass dein Aussehen an, Akzent grün').self).toBe(true));
  it('runAgent never executes canvas actions for a plain question', async () => {
    const executed: string[] = [];
    const blocked: string[] = [];
    const reply = 'Ich bin NOVA.\n```nova\n{"actions":[{"tool":"create_text","args":{"x":0,"y":0,"text":"Hallo"}}]}\n```';
    await runAgent(
      { stream: async (_s, _m, on) => (on(reply), reply) },
      [],
      'Was kannst du alles?',
      {
        context: () => '',
        execute: (a) => (executed.push(...a.map((x) => x.tool)), a.map((x) => ({ tool: x.tool, ok: true, message: 'ok' }))),
        onAssistantText: () => {},
        onResults: () => {},
        onBlocked: (a) => blocked.push(...a.map((x) => x.tool)),
      },
      new AbortController().signal,
    );
    expect(executed).toEqual([]);
    expect(blocked).toEqual(['create_text']);
  });
});
