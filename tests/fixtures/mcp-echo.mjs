// Minimal MCP server for tests: one tool that echoes its input.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'echo', version: '1.0.0' });
server.registerTool('scene_info', { description: 'Returns a fake Blender scene summary', inputSchema: { detail: z.string().optional() } }, async ({ detail }) => ({
  content: [{ type: 'text', text: `Szene: Cube, Camera, Light${detail ? ` (${detail})` : ''}` }],
}));
await server.connect(new StdioServerTransport());
