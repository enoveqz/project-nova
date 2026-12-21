// Chat library: every chat is its own document (canvas + conversation).
// Layout under userData/library/:
//   index.json            { projects: [...], chats: [...] }
//   chats/<id>.nova       serialized NovaDocument
//   chats/<id>.chat.json  conversation (opaque JSON for the main process)
import { app, ipcMain } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ID = /^[a-z0-9-]{6,64}$/i;
const MAX_DOC = 300 * 1024 * 1024; // embedded images can make documents large
const MAX_CHAT = 50 * 1024 * 1024;

// E2E runs get a fresh, separate library so tests start from an empty canvas.
const E2E = process.env.NOVA_E2E === '1';
const root = () => join(app.getPath('userData'), E2E ? 'library-e2e' : 'library');
const chatsDir = () => join(root(), 'chats');

function checkId(id: unknown): string {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('Ungültige Chat-ID');
  return id;
}

function atomicWrite(file: string, content: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, file);
}

function readOrNull(file: string): string | null {
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

const str = (v: unknown, max: number, fallback = '') => (typeof v === 'string' ? v.slice(0, max) : fallback);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Date.now());

/** Keeps only well-formed entries; never trusts the renderer blindly. */
export function sanitizeIndex(raw: any) {
  const projects = (Array.isArray(raw?.projects) ? raw.projects : [])
    .filter((p: any) => typeof p?.id === 'string' && ID.test(p.id))
    .map((p: any) => ({ id: p.id, name: str(p.name, 120, 'Projekt') || 'Projekt', createdAt: num(p.createdAt) }));
  const ids = new Set(projects.map((p: any) => p.id));
  const chats = (Array.isArray(raw?.chats) ? raw.chats : [])
    .filter((c: any) => typeof c?.id === 'string' && ID.test(c.id))
    .map((c: any) => ({
      id: c.id,
      title: str(c.title, 200, 'Neuer Chat') || 'Neuer Chat',
      projectId: typeof c.projectId === 'string' && ids.has(c.projectId) ? c.projectId : null,
      updatedAt: num(c.updatedAt),
    }));
  return { projects, chats };
}

export function registerLibraryIpc() {
  if (E2E) rmSync(root(), { recursive: true, force: true });
  const ensure = () => mkdirSync(chatsDir(), { recursive: true });
  const docFile = (id: unknown) => join(chatsDir(), `${checkId(id)}.nova`);
  const chatFile = (id: unknown) => join(chatsDir(), `${checkId(id)}.chat.json`);

  ipcMain.handle('library:index:read', async () => {
    const raw = readOrNull(join(root(), 'index.json'));
    if (!raw) return null;
    try {
      return sanitizeIndex(JSON.parse(raw));
    } catch {
      return null;
    }
  });
  ipcMain.handle('library:index:write', async (_e, index: unknown) => {
    ensure();
    const clean = sanitizeIndex(index);
    atomicWrite(join(root(), 'index.json'), JSON.stringify(clean, null, 1));
    return clean;
  });
  ipcMain.handle('library:doc:read', async (_e, id: unknown) => readOrNull(docFile(id)));
  ipcMain.handle('library:doc:write', async (_e, id: unknown, content: unknown) => {
    if (typeof content !== 'string' || content.length > MAX_DOC) throw new Error('Ungültiges Dokument');
    ensure();
    atomicWrite(docFile(id), content);
  });
  ipcMain.handle('library:chat:read', async (_e, id: unknown) => readOrNull(chatFile(id)));
  ipcMain.handle('library:chat:write', async (_e, id: unknown, content: unknown) => {
    if (typeof content !== 'string' || content.length > MAX_CHAT) throw new Error('Ungültiger Chatverlauf');
    JSON.parse(content); // must be valid JSON
    ensure();
    atomicWrite(chatFile(id), content);
  });
  ipcMain.handle('library:delete', async (_e, id: unknown) => {
    rmSync(docFile(id), { force: true });
    rmSync(chatFile(id), { force: true });
  });
}
