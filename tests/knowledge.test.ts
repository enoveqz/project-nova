import { describe, expect, it } from 'vitest';
import { chunkText, formatHits, KnowledgeIndex, tokenize } from '../src/ai/knowledge';
import { defaultProfile, loadProfile, profilePrompt } from '../src/ai/profile';
import { systemPrompt, userTurn } from '../src/ai/agent';
import { runAgentTool } from '../src/ai/agentTools';

describe('knowledge library', () => {
  it('chunks long text at paragraphs', () => {
    const text = Array.from({ length: 30 }, (_, i) => `## Abschnitt ${i}\nInhalt ${i} `.repeat(4)).join('\n\n');
    const c = chunkText(text);
    expect(c.length).toBeGreaterThan(3);
    expect(c.every((x) => x.length <= 1100)).toBe(true);
  });
  it('tokenizes umlauts and camelCase', () => expect(tokenize('FigCraft Größe')).toEqual(['fig', 'craft', 'groesse']));
  it('finds the right chunk and ignores small talk', () => {
    const ix = new KnowledgeIndex([
      { s: 'a', f: 'farben.md', t: 'Akzentfarbe ist Blau #0071e3, Orange #ff5102 nur sparsam. Kein Lila.' },
      { s: 'a', f: 'mcp.md', t: 'MCP-Server werden aus der Claude-Desktop-Konfiguration importiert.' },
      { s: 'b', f: 'x.md', t: 'Rezepte für Pasta und Pizza.' },
    ]);
    expect(ix.search('Welche Akzentfarbe nutzt NOVA?', 2, undefined, 0.5)[0].file).toBe('farben.md');
    expect(ix.search('Was kannst du alles?', 3, undefined, 0.5)).toEqual([]);
    expect(ix.search('Pasta', 3, new Set(['a']))).toEqual([]);
    const txt = formatHits(ix.search('MCP Claude', 1), () => 'Doku');
    expect(txt).toContain('[Doku › mcp.md]');
  });
  it('puts knowledge before the request in the user turn', () => {
    const t = userTurn('Wie heißt die Akzentfarbe?', 'ctx', '', '[Doku › farben.md]\nBlau');
    expect(t.indexOf('WISSEN AUS DER BIBLIOTHEK')).toBeLessThan(t.indexOf('ANFRAGE:'));
  });
  it('search_knowledge returns passages as output', async () => {
    const r = await runAgentTool({ tool: 'search_knowledge', args: { query: 'Farben' } } as any, {
      webEnabled: false,
      webSearch: async () => [],
      webFetch: async () => ({ url: '', title: '', text: '' }),
      updateProfile: async () => defaultProfile(),
      searchKnowledge: async () => '[Doku › farben.md]\nBlau',
    });
    expect(r.ok).toBe(true);
    expect(r.output).toContain('Blau');
  });
});

describe('profile about', () => {
  it('fills about for old profiles and puts it into the prompt', () => {
    const old = { ...defaultProfile() } as any;
    delete old.about;
    const p = loadProfile(old);
    expect(p.about).toContain('Enis');
    expect(profilePrompt(p)).toContain('ÜBER DEN NUTZER');
    expect(systemPrompt({ profile: p })).toContain('Kein Lila');
  });
});
