import { describe, expect, it } from 'vitest';
import { runAgent, systemPrompt } from '../src/ai/agent';

const block = (o: unknown) => '```nova\n' + JSON.stringify(o) + '\n```';

describe('agent with MCP tools', () => {
  it('lists MCP tools and the user memory in the system prompt', () => {
    const p = systemPrompt({ mcpTools: [{ server: 'Blender', name: 'scene_info', description: 'Szene lesen', params: 'detail?:string' }], memory: '- mag Orange' });
    expect(p).toContain('mcp.Blender.scene_info(detail?:string)');
    expect(p).toContain('mag Orange');
    expect(p).toContain('set_ui');
  });

  it('feeds MCP output back and lets the model chain more rounds', async () => {
    const replies = [
      'Ich schaue in Blender nach.' + block({ actions: [{ tool: 'mcp.Blender.scene_info', args: {} }] }),
      'Ich füge eine Kugel hinzu.' + block({ actions: [{ tool: 'mcp.Blender.add', args: { type: 'sphere' } }] }),
      'Fertig: Die Szene hat jetzt eine Kugel.',
    ];
    const seen: string[] = [];
    let call = 0;
    const transport = {
      stream: async (_s: string, msgs: any[], onText: (t: string) => void) => {
        seen.push(msgs[msgs.length - 1].content);
        const r = replies[call++];
        onText(r);
        return r;
      },
    };
    const executed: string[] = [];
    await runAgent(
      transport,
      [],
      'Was ist in meiner Blender-Szene? Füg eine Kugel hinzu.',
      {
        context: () => '(leer)',
        execute: async (actions) => {
          executed.push(...actions.map((a) => a.tool));
          return actions.map((a) => ({ tool: a.tool, ok: true, message: 'ok', output: a.tool.endsWith('scene_info') ? 'Szene: Cube, Camera' : 'Sphere added' }));
        },
        onAssistantText: () => {},
        onResults: () => {},
      },
      new AbortController().signal,
    );
    expect(call).toBe(3);
    expect(executed).toEqual(['mcp.Blender.scene_info', 'mcp.Blender.add']);
    expect(seen[1]).toContain('Szene: Cube, Camera');
  });
});
