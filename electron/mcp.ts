// MCP client host (Electron main process only).
// NOVA connects to local MCP servers (e.g. Blender, Figma) over stdio.
// Every tool call is approved by the user in a native dialog unless the user
// has explicitly allowed that server to run without asking.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface McpServerConfig {
  command: string;
  args: string[];
  /** Encrypted by the caller (may hold secrets). */
  envEnc?: string;
  enabled: boolean;
  autoApprove: boolean;
  source?: string;
}

export interface McpToolInfo {
  name: string;
  description: string;
  params: string;
}

export interface McpServerStatus {
  name: string;
  command: string;
  args: string[];
  enabled: boolean;
  autoApprove: boolean;
  source?: string;
  status: 'off' | 'connecting' | 'connected' | 'error';
  error?: string;
  tools: McpToolInfo[];
}

interface Live {
  client: Client;
  tools: McpToolInfo[];
}

const live = new Map<string, Live>();
const errors = new Map<string, string>();
const connecting = new Set<string>();

/** Compact one-line parameter summary from a JSON schema (keeps the prompt small). */
function summarizeParams(schema: any): string {
  const props = schema?.properties ?? {};
  const req = new Set<string>(schema?.required ?? []);
  return Object.entries(props)
    .slice(0, 12)
    .map(([k, v]: [string, any]) => `${k}${req.has(k) ? '' : '?'}:${Array.isArray(v?.type) ? v.type.join('|') : v?.type ?? (v?.enum ? 'enum' : 'any')}`)
    .join(', ');
}

export async function connectServer(name: string, cfg: McpServerConfig, env: Record<string, string>) {
  await disconnectServer(name);
  connecting.add(name);
  errors.delete(name);
  try {
    const transport = new StdioClientTransport({ command: cfg.command, args: cfg.args, env: { ...getDefaultEnvironment(), ...env }, stderr: 'ignore' });
    const client = new Client({ name: 'nova', version: '0.1.0' });
    await Promise.race([client.connect(transport), new Promise((_, rej) => setTimeout(() => rej(new Error('Zeitüberschreitung beim Start (20 s)')), 20000))]);
    const list = await client.listTools();
    const tools = list.tools.map((t) => ({ name: t.name, description: (t.description ?? '').replace(/\s+/g, ' ').slice(0, 180), params: summarizeParams(t.inputSchema) }));
    live.set(name, { client, tools });
  } catch (e: any) {
    errors.set(name, e?.message ?? String(e));
  } finally {
    connecting.delete(name);
  }
}

export async function disconnectServer(name: string) {
  const l = live.get(name);
  live.delete(name);
  if (l) await l.client.close().catch(() => undefined);
}

export async function disconnectAll() {
  await Promise.all([...live.keys()].map(disconnectServer));
}

export function status(servers: Record<string, McpServerConfig>): McpServerStatus[] {
  return Object.entries(servers).map(([name, c]) => ({
    name,
    command: c.command,
    args: c.args,
    enabled: c.enabled,
    autoApprove: c.autoApprove,
    source: c.source,
    status: !c.enabled ? 'off' : connecting.has(name) ? 'connecting' : live.has(name) ? 'connected' : errors.has(name) ? 'error' : 'off',
    error: errors.get(name),
    tools: live.get(name)?.tools ?? [],
  }));
}

/** Runs a tool and returns its text output (images are summarized, output is capped). */
export async function callTool(server: string, tool: string, args: Record<string, unknown>): Promise<string> {
  const l = live.get(server);
  if (!l) throw new Error(`MCP-Server "${server}" ist nicht verbunden.`);
  if (!l.tools.some((t) => t.name === tool)) throw new Error(`"${server}" hat kein Werkzeug "${tool}".`);
  const r: any = await l.client.callTool({ name: tool, arguments: args }, undefined, { timeout: 120000 });
  const parts = (r.content ?? []).map((c: any) => (c.type === 'text' ? c.text : c.type === 'image' ? `[Bild ${c.mimeType}]` : `[${c.type}]`));
  const text = parts.join('\n').slice(0, 8000);
  if (r.isError) throw new Error(text || 'Werkzeug meldet einen Fehler');
  return text || 'ok';
}

/**
 * Reads MCP servers the user already set up in Claude Desktop:
 * claude_desktop_config.json and installed desktop extensions (manifest.json).
 * Servers that need extension settings NOVA cannot fill in are skipped.
 */
export function readClaudeDesktopServers(): { servers: Record<string, { command: string; args: string[]; env: Record<string, string> }>; skipped: string[] } {
  const base = process.platform === 'win32' ? join(process.env.APPDATA ?? '', 'Claude') : process.platform === 'darwin' ? join(process.env.HOME ?? '', 'Library/Application Support/Claude') : join(process.env.HOME ?? '', '.config/Claude');
  const servers: Record<string, { command: string; args: string[]; env: Record<string, string> }> = {};
  const skipped: string[] = [];
  try {
    const cfg = JSON.parse(readFileSync(join(base, 'claude_desktop_config.json'), 'utf8'));
    for (const [n, s] of Object.entries<any>(cfg.mcpServers ?? {})) if (s?.command) servers[n] = { command: String(s.command), args: (s.args ?? []).map(String), env: s.env ?? {} };
  } catch {
    /* no config */
  }
  const extDir = join(base, 'Claude Extensions');
  if (existsSync(extDir)) {
    for (const d of readdirSync(extDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      try {
        const dir = join(extDir, d.name);
        const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
        const mc = m.server?.mcp_config;
        if (!mc?.command) continue;
        // Extension settings: use the manifest's defaults where they exist.
        const defaults: Record<string, string> = {};
        for (const [k, u] of Object.entries<any>(m.user_config ?? {})) if (u?.default !== undefined) defaults[k] = Array.isArray(u.default) ? u.default.join(' ') : String(u.default);
        const fill = (v: string) => String(v).replaceAll('${__dirname}', dir).replace(/\$\{user_config\.([\w-]+)\}/g, (all, k) => defaults[k] ?? all);
        const name = m.display_name || m.name || d.name;
        const all = [mc.command, ...(mc.args ?? []), ...Object.values(mc.env ?? {})].map(fill);
        if (all.some((v) => /\$\{user_config\./.test(v))) {
          skipped.push(name);
          continue;
        }
        const env: Record<string, string> = {};
        for (const [k, v] of Object.entries<any>(mc.env ?? {})) env[k] = fill(v);
        servers[name] = { command: fill(mc.command), args: (mc.args ?? []).map(fill), env };
      } catch {
        /* unreadable extension */
      }
    }
  }
  return { servers, skipped };
}
