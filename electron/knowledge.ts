// Knowledge library on disk (userData/knowledge/index.json) plus the NOVA docs
// that ship with the app. Files are only read when the user adds them; the model
// can search the library but never add, change or delete sources.
//  - knowledge:status       sources with file/chunk counts
//  - knowledge:addFiles     file picker → adds the picked text files as one source
//  - knowledge:addFolder    folder picker → adds all text files below it (skips node_modules, .git, builds)
//  - knowledge:refresh      re-reads a folder/file source from disk
//  - knowledge:remove       removes a user source
//  - knowledge:setEnabled   switches a source on/off for automatic lookup
//  - knowledge:search       top hits for a query (used before every chat answer and by search_knowledge)

import { app, dialog, type BrowserWindow, type IpcMain } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, relative } from 'node:path';
import { chunkText, KnowledgeIndex, SKIP_DIRS, TEXT_EXTENSIONS, type KnowledgeChunk } from '../src/ai/knowledge';

export interface KnowledgeSource {
  id: string;
  name: string;
  kind: 'builtin' | 'folder' | 'files';
  paths: string[];
  files: number;
  chunks: number;
  enabled: boolean;
  addedAt: number;
}

interface Store {
  sources: KnowledgeSource[];
  chunks: KnowledgeChunk[];
}

const MAX_FILE = 1024 * 1024;
const MAX_FILES = 4000;
const MAX_CHUNKS = 40000;
const BUILTIN = 'nova-docs';

const dir = () => join(app.getPath('userData'), process.env.NOVA_E2E === '1' ? 'knowledge-e2e' : 'knowledge');
const file = () => join(dir(), 'index.json');

/** Docs shipped with NOVA: resources/knowledge in the build, docs/ in development. */
function builtinDir(): string | null {
  const c = [join(process.resourcesPath ?? '', 'knowledge'), join(app.getAppPath(), 'docs')];
  return c.find((p) => existsSync(p)) ?? null;
}

async function listFiles(root: string, out: string[] = []): Promise<string[]> {
  if (out.length >= MAX_FILES) return out;
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (out.length >= MAX_FILES) break;
    if (e.name.startsWith('.') && e.name !== '.github') continue;
    const p = join(root, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.includes(e.name)) await listFiles(p, out);
    } else if (e.isFile() && TEXT_EXTENSIONS.includes(extname(e.name).slice(1).toLowerCase())) out.push(p);
  }
  return out;
}

async function chunkFiles(sourceId: string, root: string | null, files: string[]): Promise<{ chunks: KnowledgeChunk[]; files: number }> {
  const chunks: KnowledgeChunk[] = [];
  let n = 0;
  for (const f of files) {
    try {
      if ((await stat(f)).size > MAX_FILE) continue;
      const text = await readFile(f, 'utf8');
      if (text.includes('\u0000')) continue; // binary
      const rel = root ? relative(root, f).replace(/\\/g, '/') : basename(f);
      for (const t of chunkText(text)) chunks.push({ s: sourceId, f: rel, t });
      n++;
    } catch {
      /* unreadable file: skip */
    }
  }
  return { chunks, files: n };
}


export function createKnowledgeStore() {
  let store: Store = { sources: [], chunks: [] };
  let index: KnowledgeIndex | null = null;
  let loaded = false;

  const rebuild = () => {
    index = new KnowledgeIndex(store.chunks);
  };
  const save = async () => {
    await mkdir(dir(), { recursive: true });
    // The builtin docs are re-read at every start; only user sources are stored.
    const keep: Store = { sources: store.sources, chunks: store.chunks.filter((c) => c.s !== BUILTIN) };
    await writeFile(file(), JSON.stringify(keep));
  };

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      if (process.env.NOVA_E2E === '1') throw new Error('fresh');
      const raw = JSON.parse(await readFile(file(), 'utf8')) as Store;
      if (Array.isArray(raw.sources) && Array.isArray(raw.chunks)) store = raw;
    } catch {
      /* first start */
    }
    const bdir = builtinDir();
    const prev = store.sources.find((s) => s.id === BUILTIN);
    store.sources = store.sources.filter((s) => s.id !== BUILTIN);
    store.chunks = store.chunks.filter((c) => c.s !== BUILTIN);
    if (bdir) {
      const r = await chunkFiles(BUILTIN, bdir, await listFiles(bdir));
      store.sources.unshift({ id: BUILTIN, name: 'NOVA-Doku', kind: 'builtin', paths: [], files: r.files, chunks: r.chunks.length, enabled: prev?.enabled ?? true, addedAt: 0 });
      store.chunks.push(...r.chunks);
    }
    rebuild();
  }

  async function add(kind: 'folder' | 'files', paths: string[]): Promise<KnowledgeSource> {
    await load();
    const id = crypto.randomUUID();
    const root = kind === 'folder' ? paths[0] : null;
    const files = kind === 'folder' ? await listFiles(paths[0]) : paths.filter((p) => TEXT_EXTENSIONS.includes(extname(p).slice(1).toLowerCase()));
    const r = await chunkFiles(id, root, files);
    if (!r.chunks.length) throw new Error('Keine lesbaren Textdateien gefunden (z. B. .md, .txt, .ts, .json).');
    if (store.chunks.length + r.chunks.length > MAX_CHUNKS) throw new Error('Die Bibliothek ist voll. Entferne zuerst eine Quelle.');
    const src: KnowledgeSource = {
      id,
      name: root ? basename(root) : paths.length === 1 ? basename(paths[0]) : `${paths.length} Dateien`,
      kind,
      paths,
      files: r.files,
      chunks: r.chunks.length,
      enabled: true,
      addedAt: Date.now(),
    };
    store.sources.push(src);
    store.chunks.push(...r.chunks);
    rebuild();
    await save();
    return src;
  }

  return {
    load,
    add,
    async status() {
      await load();
      return store.sources;
    },
    async refresh(id: string) {
      await load();
      const s = store.sources.find((x) => x.id === id);
      if (!s || s.kind === 'builtin') return store.sources;
      const root = s.kind === 'folder' ? s.paths[0] : null;
      const files = root ? await listFiles(root) : s.paths.filter((p) => existsSync(p));
      const r = await chunkFiles(id, root, files);
      store.chunks = store.chunks.filter((c) => c.s !== id).concat(r.chunks);
      Object.assign(s, { files: r.files, chunks: r.chunks.length });
      rebuild();
      await save();
      return store.sources;
    },
    async remove(id: string) {
      await load();
      if (id === BUILTIN) return store.sources;
      store.sources = store.sources.filter((s) => s.id !== id);
      store.chunks = store.chunks.filter((c) => c.s !== id);
      rebuild();
      await save();
      return store.sources;
    },
    async setEnabled(id: string, enabled: boolean) {
      await load();
      const s = store.sources.find((x) => x.id === id);
      if (s) s.enabled = !!enabled;
      await save();
      return store.sources;
    },
    async search(query: string, k = 4) {
      await load();
      const on = new Set(store.sources.filter((s) => s.enabled).map((s) => s.id));
      const names = new Map(store.sources.map((s) => [s.id, s.name]));
      return (index?.search(String(query).slice(0, 500), Math.min(Math.max(1, k), 10), on, 3) ?? []).map((h) => ({ ...h, sourceName: names.get(h.source) ?? h.source }));
    },
  };
}

export type KnowledgeStore = ReturnType<typeof createKnowledgeStore>;

export function registerKnowledgeIpc(ipc: IpcMain, kb: KnowledgeStore, getWin: () => BrowserWindow | null) {
  const pick = async (props: ('openFile' | 'openDirectory' | 'multiSelections')[], title: string) => {
    const win = getWin();
    const opts = { title, properties: props, ...(props.includes('openFile') ? { filters: [{ name: 'Textdateien', extensions: TEXT_EXTENSIONS }] } : {}) };
    const r = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts));
    return r.canceled ? [] : r.filePaths;
  };
  ipc.handle('knowledge:status', () => kb.status());
  ipc.handle('knowledge:addFiles', async () => {
    const files = await pick(['openFile', 'multiSelections'], 'Dateien zur Bibliothek hinzufügen');
    if (files.length) await kb.add('files', files);
    return kb.status();
  });
  ipc.handle('knowledge:addFolder', async () => {
    const [folder] = await pick(['openDirectory'], 'Ordner zur Bibliothek hinzufügen');
    if (folder) await kb.add('folder', [folder]);
    return kb.status();
  });
  ipc.handle('knowledge:refresh', (_e, id: string) => kb.refresh(String(id)));
  ipc.handle('knowledge:remove', (_e, id: string) => kb.remove(String(id)));
  ipc.handle('knowledge:setEnabled', (_e, id: string, on: boolean) => kb.setEnabled(String(id), !!on));
  ipc.handle('knowledge:search', (_e, q: string, k?: number) => kb.search(String(q ?? ''), Number(k) || 4));
}
