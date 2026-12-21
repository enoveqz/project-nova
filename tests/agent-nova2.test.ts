import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { compactHistory, isMegaPromptRequest, MEGA_PROMPT_REMINDER, runAgent, systemPrompt, userTurn } from '../src/ai/agent';
import { activityLabel, runAgentTool, type AgentToolDeps } from '../src/ai/agentTools';
import { diffDocuments, userChangesNote } from '../src/ai/diff';
import { addStylePreference, applyPatch, deepMerge, defaultProfile, loadProfile, migrateMemory, popHistory, pushHistory, validateProfile, HISTORY_LIMIT } from '../src/ai/profile';
import { ollamaOptions } from '../src/ai/providers';
import { executeActions } from '../src/ai/tools';
import { checkFetchUrl, htmlToText, isPrivateAddress, parseDuckDuckGo } from '../src/ai/webparse';
import { createDocument } from '../src/core/factory';
import { activePage, updateNode } from '../src/core/ops';
import type { NovaDocument } from '../src/core/types';

const block = (o: unknown) => '```nova\n' + JSON.stringify(o) + '\n```';

const withActions = (d: NovaDocument, actions: any[]) => {
  let ids: string[] = [];
  const next = produce(d, (x) => {
    ids = executeActions(x, actions).results.map((r) => r.id!);
  });
  return { doc: next, ids };
};

describe('status quo diff', () => {
  const base = withActions(createDocument(), [
    { tool: 'create_rectangle', args: { name: 'Karte', x: 10, y: 20, width: 100, height: 50, fill: '#ffffff' } },
    { tool: 'create_text', args: { name: 'Titel', x: 0, y: 0, text: 'Hallo', fontSize: 32 } },
    { tool: 'create_3d_object', args: { primitive: 'box', name: 'Würfel', position: [0, 0.5, 0] } },
  ]);
  const [rectId, textId, boxId] = base.ids;

  it('is empty without a snapshot or without changes', () => {
    expect(diffDocuments(null, base.doc)).toEqual([]);
    expect(diffDocuments(base.doc, base.doc)).toEqual([]);
    expect(userChangesNote([])).toBe('');
  });

  it('lists moved, recoloured, retexted, added and removed nodes and 3D changes', () => {
    const after = produce(base.doc, (d) => {
      const page = activePage(d);
      updateNode(page, rectId, { x: 40, fill: { type: 'solid', color: '#ff0000' } });
      updateNode(page, textId, { text: 'Willkommen' });
      d.scene3d.objects[boxId].position = [1, 0.5, 0];
    });
    const added = withActions(after, [{ tool: 'create_ellipse', args: { name: 'Punkt', x: 5, y: 5, width: 8, height: 8 } }, { tool: 'delete_objects', args: { ids: [textId] } }]);
    const lines = diffDocuments(base.doc, added.doc);
    const all = lines.join('\n');
    expect(all).toContain(`~ rect "Karte" (${rectId}): x 10→40, fill #ffffff→#ff0000`);
    expect(all).toContain('+ ellipse "Punkt"');
    expect(all).toContain(`- text "Titel" (${textId}) gelöscht`);
    expect(all).toContain(`~ 3D box "Würfel" (${boxId}): position 0,0.5,0→1,0.5,0`);
    const note = userChangesNote(lines);
    expect(note).toMatch(/^ÄNDERUNGEN DES NUTZERS SEIT DEINER LETZTEN ANTWORT:/);
    expect(note).toContain('nie rückgängig');
  });

  it('reports text edits and caps long lists', () => {
    const edited = produce(base.doc, (d) => updateNode(activePage(d), textId, { text: 'Neu' }));
    expect(diffDocuments(base.doc, edited)[0]).toContain('text "Hallo"→"Neu"');
    const many = withActions(base.doc, Array.from({ length: 40 }, (_, i) => ({ tool: 'create_rectangle', args: { x: i, y: 0, width: 4, height: 4 } })));
    const lines = diffDocuments(base.doc, many.doc, 25);
    expect(lines).toHaveLength(25);
    expect(lines[24]).toBe('… 16 weitere Änderungen');
  });

  it('notices another project', () => {
    expect(diffDocuments(base.doc, createDocument('Zweites'))).toEqual(['Anderes Projekt geöffnet: "Zweites"']);
  });
});

describe('agent profile', () => {
  it('has valid defaults including the short-answer rule', () => {
    const p = defaultProfile();
    expect(validateProfile(p).ok).toBe(true);
    expect(p.rules.join(' ')).toMatch(/kurz und knapp/);
    expect(p.model).toEqual({ temperature: 0.4, num_ctx: 16384, think: false });
  });

  it('validates limits and unknown keys', () => {
    const p = defaultProfile();
    expect(validateProfile({ ...p, persona: 'x'.repeat(2001) }).ok).toBe(false);
    expect(validateProfile({ ...p, rules: Array.from({ length: 31 }, (_, i) => `r${i}`) }).ok).toBe(false);
    const bad = validateProfile({ ...p, model: { ...p.model, temperature: 2 } });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error).toMatch(/^model\.temperature/);
    expect(validateProfile({ ...p, model: { ...p.model, num_ctx: 1024 } }).ok).toBe(false);
    expect(validateProfile({ ...p, code: 'rm -rf' }).ok).toBe(false);
  });

  it('deep-merges patches (arrays replace) and validates the result', () => {
    expect(deepMerge({ a: { b: 1, c: 2 }, l: [1] }, { a: { c: 3 }, l: [2, 3] })).toEqual({ a: { b: 1, c: 3 }, l: [2, 3] });
    const r = applyPatch(defaultProfile(), { model: { temperature: 0.8 }, rules: ['Duze den Nutzer'] });
    expect(r.ok && r.profile.model).toEqual({ temperature: 0.8, num_ctx: 16384, think: false });
    expect(r.ok && r.profile.rules).toEqual(['Duze den Nutzer']);
    expect(applyPatch(defaultProfile(), { model: { num_ctx: 999999 } }).ok).toBe(false);
    expect(applyPatch(defaultProfile(), 'kaputt').ok).toBe(false);
  });

  it('keeps a bounded history and undoes', () => {
    let h: ReturnType<typeof pushHistory> = [];
    for (let i = 0; i < 25; i++) h = pushHistory(h, { ...defaultProfile(), persona: `v${i}` }, `r${i}`);
    expect(h).toHaveLength(HISTORY_LIMIT);
    const u = popHistory(h)!;
    expect(u.profile.persona).toBe('v24');
    expect(u.history).toHaveLength(HISTORY_LIMIT - 1);
    expect(popHistory([])).toBeNull();
  });

  it('loads broken files tolerantly and migrates old memory', () => {
    expect(loadProfile('nonsense')).toEqual(defaultProfile());
    expect(loadProfile({ persona: 'Hi' }).persona).toBe('Hi');
    expect(loadProfile({ model: { temperature: 99 } })).toEqual(defaultProfile());
    const m = migrateMemory(defaultProfile(), '- Mag Orange\n- Mag Orange\n* Dunkle Designs\n');
    expect(m.stylePreferences).toEqual(['Mag Orange', 'Dunkle Designs']);
    const p = addStylePreference(m, 'Mag Orange');
    expect(p).toBe(m);
  });
});

describe('web parsing', () => {
  const ddg = `<html><body>
    <div class="result results_links results_links_deep web-result">
      <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Follama.com%2Fblog&amp;rut=abc">Ollama <b>Blog</b> &amp; News</a></h2>
      <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Follama.com%2Fblog">Neue <b>Modelle</b> laufen lokal.</a>
    </div>
    <div class="result result--ad"><a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Werbung</a></div>
    <div class="result"><a class="result__a" href="https://example.org/a">Beispiel</a><div class="result__snippet">Zweiter Treffer</div></div>
  </body></html>`;

  it('extracts title, decoded url and snippet, skipping ads', () => {
    expect(parseDuckDuckGo(ddg)).toEqual([
      { title: 'Ollama Blog & News', url: 'https://ollama.com/blog', snippet: 'Neue Modelle laufen lokal.' },
      { title: 'Beispiel', url: 'https://example.org/a', snippet: 'Zweiter Treffer' },
    ]);
    expect(parseDuckDuckGo(ddg, 1)).toHaveLength(1);
    expect(parseDuckDuckGo('<html>nichts</html>')).toEqual([]);
  });

  it('turns html into capped plain text without scripts and styles', () => {
    const r = htmlToText('<html><head><title>Seite &amp; Co</title><style>p{}</style></head><body><script>alert(1)</script><h1>Titel</h1><p>Hallo&nbsp;Welt</p><ul><li>Eins</li></ul></body></html>');
    expect(r.title).toBe('Seite & Co');
    expect(r.text).not.toMatch(/alert|p\{\}/);
    expect(r.text).toContain('Titel');
    expect(r.text).toContain('Hallo Welt');
    expect(r.text).toContain('- Eins');
    expect(htmlToText('<p>' + 'a'.repeat(9000) + '</p>', 6000).text.length).toBeLessThanOrEqual(6002);
  });

  it('blocks private hosts and non-http schemes', () => {
    for (const h of ['127.0.0.1', '10.1.2.3', '192.168.0.4', '172.20.0.1', '169.254.169.254', 'localhost', '::1', '[::1]', 'fd00::1', '0.0.0.0', '::ffff:127.0.0.1']) expect(isPrivateAddress(h)).toBe(true);
    for (const h of ['8.8.8.8', '172.32.0.1', 'example.com', '2606:4700::1111']) expect(isPrivateAddress(h)).toBe(false);
    expect(checkFetchUrl('file:///etc/passwd').ok).toBe(false);
    expect(checkFetchUrl('http://localhost:11434/api/tags').ok).toBe(false);
    expect(checkFetchUrl('http://user:pw@example.com').ok).toBe(false);
    expect(checkFetchUrl('https://example.com/x').ok).toBe(true);
  });
});

describe('chat-first prompt', () => {
  const p = systemPrompt({ profile: defaultProfile() });

  it('contains the short-answer and no-offer rules and two examples', () => {
    expect(p).toMatch(/KURZ UND KNAPP/);
    expect(p).toMatch(/NIE mit Angeboten/);
    expect(p).toContain('Soll ich das bauen?');
    expect(p).toMatch(/NUR, wenn der Nutzer klar etwas im Projekt/);
    expect(p).toContain('Mega-Prompt');
    expect((p.match(/^Nutzer: /gm) ?? []).length).toBe(2);
    expect(p).toContain('web_search(query)');
    expect(p).toContain('update_profile(patch, reason)');
    // ~3k tokens incl. the Figma + animation tools: fits a 16k context.
    expect(p.length).toBeLessThan(12000);
  });

  it('uses persona, rules and preferences from the profile and honours tool switches', () => {
    const prof = { ...defaultProfile(), persona: 'Du bist Testa.', stylePreferences: ['Mag Schwarz-Weiß'], tools: { web: false, mcp: false } };
    const q = systemPrompt({ profile: prof, mcpTools: [{ server: 'Blender', name: 'scene_info', description: 'x', params: '' }] });
    expect(q.startsWith('Du bist Testa.')).toBe(true);
    expect(q).toContain('Mag Schwarz-Weiß');
    expect(q).not.toContain('web_search');
    expect(q).not.toContain('mcp.Blender');
  });

  it('detects mega prompt requests and appends the reminder', () => {
    expect(isMegaPromptRequest('Mach mir einen Mega-Prompt für eine Landingpage')).toBe(true);
    expect(isMegaPromptRequest('schreib einen ausführlichen Prompt')).toBe(true);
    expect(isMegaPromptRequest('megaprompt bitte')).toBe(true);
    expect(isMegaPromptRequest('Mach den Button größer')).toBe(false);
    expect(userTurn('Mach einen Mega Prompt zu X', 'ctx')).toContain(MEGA_PROMPT_REMINDER);
    expect(userTurn('Hallo', 'ctx')).not.toContain(MEGA_PROMPT_REMINDER);
    expect(userTurn('Mach den Button größer', 'ctx')).not.toContain('HINWEIS');
  });

  it('puts user changes into the turn and compacts them away later', () => {
    const t = userTurn('Weiter', 'ctx', 'ÄNDERUNGEN DES NUTZERS SEIT DEINER LETZTEN ANTWORT:\n~ x');
    expect(t.indexOf('ÄNDERUNGEN')).toBeLessThan(t.indexOf('ANFRAGE:'));
    const h = compactHistory([
      { role: 'user', content: userTurn('Mega-Prompt bitte', 'ctx', 'ÄNDERUNGEN …') },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'ERGEBNISSE deiner Aktionen:\n✓ web_search\n\nAKTUELLER KONTEXT:\nriesig' },
      { role: 'assistant', content: 'fertig' },
    ]);
    expect(h[0].content).toBe('Mega-Prompt bitte');
    expect(h[2].content).not.toContain('riesig');
  });
});

describe('agent tools', () => {
  const deps = (over: Partial<AgentToolDeps> = {}): AgentToolDeps => ({
    webEnabled: true,
    webSearch: async (q) => [{ title: `Treffer zu ${q}`, url: 'https://ex.org', snippet: 'Kurz' }],
    webFetch: async (url) => ({ url, title: 'T', text: 'Inhalt' }),
    updateProfile: async (patch) => {
      const r = applyPatch(defaultProfile(), patch);
      if (!r.ok) throw new Error(r.error);
      return r.profile;
    },
    ...over,
  });

  it('returns web output for the model and respects the switch', async () => {
    const r = await runAgentTool({ tool: 'web_search', args: { query: 'Ollama' } }, deps());
    expect(r.ok).toBe(true);
    expect(r.output).toContain('Treffer zu Ollama');
    expect(r.output).toContain('https://ex.org');
    const off = await runAgentTool({ tool: 'web_fetch', args: { url: 'https://ex.org' } }, deps({ webEnabled: false }));
    expect(off.ok).toBe(false);
    expect(off.message).toMatch(/ausgeschaltet/);
    expect((await runAgentTool({ tool: 'web_search', args: {} }, deps())).ok).toBe(false);
  });

  it('updates the profile with validation', async () => {
    const ok = await runAgentTool({ tool: 'update_profile', args: { patch: { rules: ['Sei knapp'] }, reason: 'Nutzerwunsch' } }, deps());
    expect(ok.ok).toBe(true);
    expect(ok.output).toContain('Sei knapp');
    const bad = await runAgentTool({ tool: 'update_profile', args: { patch: { model: { temperature: 9 } }, reason: 'x' } }, deps());
    expect(bad.ok).toBe(false);
  });

  it('labels activity compactly', () => {
    expect(activityLabel({ tool: 'web_search', args: { query: 'Bauhaus' } })).toBe('Sucht im Web: „Bauhaus“ …');
    expect(activityLabel({ tool: 'web_fetch', args: { url: 'https://www.augen.pro/x' } })).toBe('Liest augen.pro …');
  });

  it('chains several tool rounds (search → fetch → answer) within the cap', async () => {
    const replies = [
      'Ich suche.' + block({ actions: [{ tool: 'web_search', args: { query: 'Bauhaus Farben' } }] }),
      'Ich lese.' + block({ actions: [{ tool: 'web_fetch', args: { url: 'https://ex.org' } }] }),
      'Rot, Gelb, Blau.',
    ];
    const seen: string[] = [];
    let i = 0;
    const msgs = await runAgent(
      { stream: async (_s, m, onText) => (seen.push(m[m.length - 1].content), onText(replies[i]), replies[i++]) },
      [],
      'Welche Farben nutzte das Bauhaus? Such im Web.',
      { context: () => '(leer)', execute: async (a) => Promise.all(a.map((x) => runAgentTool(x, deps()))), onAssistantText: () => {}, onResults: () => {} },
      new AbortController().signal,
    );
    expect(i).toBe(3);
    expect(seen[1]).toContain('Treffer zu Bauhaus Farben');
    expect(seen[2]).toContain('Inhalt');
    expect(msgs.at(-1)!.content).toBe('Rot, Gelb, Blau.');
  });
});

describe('provider parameters', () => {
  it('maps profile params to Ollama options and sends think only to thinking models', () => {
    expect(ollamaOptions('qwen3.5:9b', { temperature: 0.7, num_ctx: 8192, think: true })).toEqual({ think: true, options: { temperature: 0.7, num_ctx: 8192 } });
    expect(ollamaOptions('llama3.2', { temperature: 0.2, num_ctx: 4096, think: true })).toEqual({ options: { temperature: 0.2, num_ctx: 4096 } });
  });
});
