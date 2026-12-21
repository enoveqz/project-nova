import { describe, expect, it } from 'vitest';
import { runAgentTool } from '../src/ai/agentTools';
import { parseSkill, skillSuggestions } from '../src/ai/skills';
import { runSubagent } from '../src/ai/subagents';
import { filterActions, gateFor } from '../src/ai/intent';

const block = (o: unknown) => '```nova\n' + JSON.stringify(o) + '\n```';

/** Fake model: answers from a script, records what it was sent. */
function scripted(replies: string[]) {
  const calls: { system: string; messages: { role: string; content: string }[] }[] = [];
  return {
    calls,
    transport: {
      stream: async (system: string, messages: any[]) => {
        calls.push({ system, messages: messages.map((m) => ({ ...m })) });
        return replies.shift() ?? 'fertig';
      },
    },
  };
}

describe('subagents', () => {
  it('research agent searches, reads results and returns its report', async () => {
    const m = scripted([block({ actions: [{ tool: 'web_search', args: { query: 'Bauhaus Farben' } }] }), 'Bericht: Rot, Gelb, Blau.\n\nQuellen:\n- Wiki – https://x']);
    const used: string[] = [];
    const out = await runSubagent(
      'research',
      'Welche Farben nutzte das Bauhaus?',
      { transport: m.transport, webEnabled: true, runTool: async (a) => (used.push(a.tool), { tool: a.tool, ok: true, message: '1 Treffer', output: 'Bauhaus – Primärfarben' }) },
      new AbortController().signal,
    );
    expect(used).toEqual(['web_search']);
    expect(out).toContain('Quellen');
    expect(m.calls[1].messages.at(-1)!.content).toContain('Primärfarben');
    expect(m.calls[0].system).toContain('web_search');
  });

  it('ignores tools outside its own set (no canvas, no settings)', async () => {
    const m = scripted([block({ actions: [{ tool: 'create_rectangle', args: {} }, { tool: 'set_ui', args: {} }] }) + 'Text fertig.']);
    const used: string[] = [];
    const out = await runSubagent('writer', 'Headline', { transport: m.transport, webEnabled: true, runTool: async (a) => (used.push(a.tool), { tool: a.tool, ok: true, message: '' }) }, new AbortController().signal);
    expect(used).toEqual([]);
    expect(out).toBe('Text fertig.');
  });

  it('hides web tools when the internet is off', async () => {
    const m = scripted(['ok']);
    await runSubagent('research', 'x', { transport: m.transport, webEnabled: false, runTool: async (a) => ({ tool: a.tool, ok: true, message: '' }) }, new AbortController().signal);
    expect(m.calls[0].system).not.toContain('web_search');
    expect(m.calls[0].system).toContain('search_knowledge');
  });

  it('forces an answer when the agent only called tools', async () => {
    const call = block({ actions: [{ tool: 'search_knowledge', args: { query: 'x' } }] });
    const m = scripted([call, call, 'Endlich die Antwort.']);
    const out = await runSubagent('critic', 'Review', { transport: m.transport, webEnabled: false, runTool: async (a) => ({ tool: a.tool, ok: true, message: 'nichts' }) }, new AbortController().signal);
    expect(out).toBe('Endlich die Antwort.');
  });

  it('delegate tool hands the task to a subagent and returns its answer as output', async () => {
    const r = await runAgentTool(
      { tool: 'delegate', args: { agent: 'writer', task: 'Schreib eine Headline' } },
      { webEnabled: true, webSearch: async () => [], webFetch: async () => ({ title: '', text: '' }), updateProfile: async () => ({}) as any, delegate: async (agent: string, task: string) => `${agent}: ${task}` } as any,
    );
    expect(r.ok).toBe(true);
    expect(r.output).toContain('writer: Schreib eine Headline');
    const missing = await runAgentTool({ tool: 'delegate', args: { agent: 'writer', task: 'abc' } }, { webEnabled: true } as any);
    expect(missing.ok).toBe(false);
  });

  it('delegate is allowed in plain chat (it never touches the canvas)', () => {
    const { allowed } = filterActions([{ tool: 'delegate', args: { agent: 'research', task: 'x' } }], gateFor('Was ist gerade los bei Figma?'));
    expect(allowed.map((a) => a.tool)).toEqual(['delegate']);
  });
});

describe('skills', () => {
  it('parses slash commands and aliases', () => {
    expect(parseSkill('/recherche Designtrends 2027')?.skill.agent).toBe('research');
    expect(parseSkill('/research x')?.skill.command).toBe('recherche');
    expect(parseSkill('/feedback')?.skill.agent).toBe('critic');
    expect(parseSkill('/kritik das Logo')?.input).toBe('das Logo');
    expect(parseSkill('/text')).toBeNull();
    expect(parseSkill('/gibtsnicht abc')).toBeNull();
    expect(parseSkill('bitte /recherche x')).toBeNull();
  });
  it('suggests skills while typing', () => {
    expect(skillSuggestions('/').length).toBeGreaterThan(3);
    expect(skillSuggestions('/re').map((s) => s.command)).toEqual(['recherche', 'kritik']);
    expect(skillSuggestions('/recherche x')).toEqual([]);
    expect(skillSuggestions('hallo')).toEqual([]);
  });
});
