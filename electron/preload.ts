// Minimal, explicit bridge between the sandboxed renderer and the main process.
import { contextBridge, ipcRenderer } from 'electron';

const on = (channel: string, cb: (...args: any[]) => void) => {
  const h = (_e: unknown, ...args: any[]) => cb(...args);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('nova', {
  isElectron: true,
  openProject: () => ipcRenderer.invoke('project:open'),
  openPath: (p: string) => ipcRenderer.invoke('project:openPath', p),
  saveProject: (content: string, path: string | null, saveAs: boolean) => ipcRenderer.invoke('project:save', content, path, saveAs),
  saveFile: (data: string, name: string, encoding: 'utf8' | 'base64') => ipcRenderer.invoke('file:save', data, name, encoding),
  exportPdf: (svg: string, w: number, h: number, name: string) => ipcRenderer.invoke('file:exportPdf', svg, w, h, name),
  autosave: (content: string) => ipcRenderer.invoke('autosave:write', content),
  loadAutosave: () => ipcRenderer.invoke('autosave:read'),
  recent: () => ipcRenderer.invoke('recent:list'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s: unknown) => ipcRenderer.invoke('settings:set', s),
  githubTest: () => ipcRenderer.invoke('github:test'),
  githubPush: (name: string, files: unknown[]) => ipcRenderer.invoke('github:push', name, files),
  mcpStatus: () => ipcRenderer.invoke('mcp:status'),
  mcpSet: (name: string, patch: unknown) => ipcRenderer.invoke('mcp:set', name, patch),
  mcpAdd: (name: string, command: string, args: string[]) => ipcRenderer.invoke('mcp:add', name, command, args),
  mcpRemove: (name: string) => ipcRenderer.invoke('mcp:remove', name),
  mcpImportClaude: () => ipcRenderer.invoke('mcp:importClaude'),
  mcpCall: (server: string, tool: string, args: unknown) => ipcRenderer.invoke('mcp:call', server, tool, args),
  profileGet: () => ipcRenderer.invoke('profile:get'),
  profileSet: (p: unknown, reason?: string) => ipcRenderer.invoke('profile:set', p, reason),
  profileUpdate: (patch: unknown, reason?: string) => ipcRenderer.invoke('profile:update', patch, reason),
  profileUndo: () => ipcRenderer.invoke('profile:undo'),
  webSearch: (q: string) => ipcRenderer.invoke('web:search', q),
  webFetch: (url: string) => ipcRenderer.invoke('web:fetch', url),
  figStatus: () => ipcRenderer.invoke('fig:status'),
  figInstall: (reqId: string) => ipcRenderer.invoke('fig:install', reqId),
  figImport: (reqId: string, path?: string) => ipcRenderer.invoke('fig:import', reqId, path),
  onFigProgress: (cb: (reqId: string, p: unknown) => void) => on('fig:progress', cb),
  hardware: () => ipcRenderer.invoke('system:hardware'),
  aiStream: (reqId: string, system: string, messages: unknown[]) => ipcRenderer.invoke('ai:stream', reqId, system, messages),
  aiAbort: (reqId: string) => ipcRenderer.send('ai:abort', reqId),
  onAiChunk: (cb: (reqId: string, t: string) => void) => on('ai:chunk', cb),
  aiListModels: () => ipcRenderer.invoke('ai:models'),
  aiPull: (reqId: string, model: string) => ipcRenderer.invoke('ai:pull', reqId, model),
  onAiPull: (cb: (reqId: string, p: unknown) => void) => on('ai:pull', cb),
  libraryReadIndex: () => ipcRenderer.invoke('library:index:read'),
  libraryWriteIndex: (index: unknown) => ipcRenderer.invoke('library:index:write', index),
  libraryReadDoc: (id: string) => ipcRenderer.invoke('library:doc:read', id),
  libraryWriteDoc: (id: string, content: string) => ipcRenderer.invoke('library:doc:write', id, content),
  libraryReadChat: (id: string) => ipcRenderer.invoke('library:chat:read', id),
  libraryWriteChat: (id: string, content: string) => ipcRenderer.invoke('library:chat:write', id, content),
  libraryDelete: (id: string) => ipcRenderer.invoke('library:delete', id),
  setTitle: (t: string) => ipcRenderer.send('window:title', t),
  notify: (title: string, body: string) => ipcRenderer.send('notify', title, body),
  onMenu: (cb: (cmd: string) => void) => on('menu', cb),
});
