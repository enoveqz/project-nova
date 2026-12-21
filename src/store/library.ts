// Chat library: projects (folders) → chats. Every chat is its own document
// (canvas + 3D scene) with its own conversation. Persisted through
// platform.library (Electron userData/library, browser localStorage).
import { create } from 'zustand';
import { createDocument } from '../core/factory';
import { documentFromFigPage } from '../core/figImport';
import { parseDocument, serializeDocument } from '../core/serialize';
import type { NovaDocument } from '../core/types';
import { bridge, library, pickFile, type LibraryChat, type LibraryProject } from '../platform';
import { useEditor } from './editor';

export const DEFAULT_CHAT_TITLE = 'Neuer Chat';
const LS_ACTIVE = 'nova.library.active';
const AUTOSAVE_MS = 1500;

export interface LibraryState {
  ready: boolean;
  projects: LibraryProject[];
  chats: LibraryChat[];
  activeChatId: string | null;
  init: () => Promise<void>;
  newProject: (name?: string) => Promise<string>;
  renameProject: (id: string, name: string) => void;
  /** Deletes the project together with its chats. Ask the user first. */
  deleteProject: (id: string) => Promise<void>;
  newChat: (projectId?: string | null, doc?: NovaDocument, title?: string) => Promise<string>;
  openChat: (id: string) => Promise<void>;
  renameChat: (id: string, title: string) => void;
  moveChat: (id: string, projectId: string | null) => void;
  /** Deletes the chat and its document. Ask the user first. */
  deleteChat: (id: string) => Promise<void>;
}

const newId = () => crypto.randomUUID();

let loadedDoc: NovaDocument | null = null; // last document written or loaded (skip no-op saves)
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribe: (() => void) | null = null;

function persistIndex() {
  const { projects, chats } = useLibrary.getState();
  return library.writeIndex({ projects, chats }).catch((e) => console.warn('[library] index', e));
}

function touch(id: string) {
  useLibrary.setState((s) => ({ chats: s.chats.map((c) => (c.id === id ? { ...c, updatedAt: Date.now() } : c)) }));
}

async function saveActiveDoc() {
  saveTimer = null;
  const id = useLibrary.getState().activeChatId;
  const ed = useEditor.getState();
  if (!id || ed.doc === loadedDoc) return;
  const doc = ed.doc;
  try {
    await library.writeDoc(id, serializeDocument(doc));
    loadedDoc = doc;
    touch(id);
    await persistIndex();
    if (!useEditor.getState().filePath && useEditor.getState().doc === doc) useEditor.getState().setSaveStatus('saved');
  } catch (e) {
    console.warn('[library] autosave', e);
    useEditor.getState().setSaveStatus('error');
  }
}

function cancelAutosave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
}

/** Writes a pending autosave immediately (before switching chats). */
export async function flushAutosave() {
  if (saveTimer) clearTimeout(saveTimer);
  await saveActiveDoc();
}

function startAutosave() {
  unsubscribe?.();
  unsubscribe = useEditor.subscribe((s, prev) => {
    if (s.doc === prev.doc || s.doc === loadedDoc) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveActiveDoc, AUTOSAVE_MS);
  });
}

function activate(id: string, doc: NovaDocument) {
  loadedDoc = doc;
  useLibrary.setState({ activeChatId: id });
  try {
    localStorage.setItem(LS_ACTIVE, id);
  } catch {
    /* ignore */
  }
  useEditor.getState().loadDocument(doc, null);
  window.dispatchEvent(new CustomEvent('nova:chat-opened', { detail: id }));
}

async function readDoc(id: string): Promise<NovaDocument> {
  try {
    const raw = await library.readDoc(id);
    if (raw) return parseDocument(raw);
  } catch (e) {
    console.warn('[library] corrupt document', id, e);
  }
  return createDocument();
}

const byRecent = (a: LibraryChat, b: LibraryChat) => b.updatedAt - a.updatedAt;

export const useLibrary = create<LibraryState>((set, get) => ({
  ready: false,
  projects: [],
  chats: [],
  activeChatId: null,

  init: async () => {
    if (get().ready) return;
    const idx = await library.readIndex().catch(() => null);
    startAutosave();
    if (!idx || !idx.chats.length) {
      const project: LibraryProject = idx?.projects[0] ?? { id: newId(), name: 'Allgemein', createdAt: Date.now() };
      const chat: LibraryChat = { id: newId(), title: DEFAULT_CHAT_TITLE, projectId: project.id, updatedAt: Date.now() };
      set({ projects: idx?.projects.length ? idx.projects : [project], chats: [chat] });
      const doc = useEditor.getState().doc;
      await library.writeDoc(chat.id, serializeDocument(doc)).catch(() => {});
      await persistIndex();
      activate(chat.id, doc);
      set({ ready: true });
      return;
    }
    set({ projects: idx.projects, chats: idx.chats });
    let last: string | null = null;
    try {
      last = localStorage.getItem(LS_ACTIVE);
    } catch {
      /* ignore */
    }
    const chat = idx.chats.find((c) => c.id === last) ?? [...idx.chats].sort(byRecent)[0];
    activate(chat.id, await readDoc(chat.id));
    set({ ready: true });
  },

  newProject: async (name = 'Neues Projekt') => {
    const p: LibraryProject = { id: newId(), name: name.trim().slice(0, 120) || 'Neues Projekt', createdAt: Date.now() };
    set((s) => ({ projects: [...s.projects, p] }));
    await persistIndex();
    return p.id;
  },

  renameProject: (id, name) => {
    const v = name.trim().slice(0, 120);
    if (!v) return;
    set((s) => ({ projects: s.projects.map((p) => (p.id === id ? { ...p, name: v } : p)) }));
    persistIndex();
  },

  deleteProject: async (id) => {
    const doomed = get().chats.filter((c) => c.projectId === id);
    const wasActive = doomed.some((c) => c.id === get().activeChatId);
    if (wasActive) cancelAutosave();
    set((s) => ({ projects: s.projects.filter((p) => p.id !== id), chats: s.chats.filter((c) => c.projectId !== id) }));
    await Promise.all(doomed.map((c) => library.remove(c.id).catch(() => {})));
    await persistIndex();
    if (wasActive) {
      const next = [...get().chats].sort(byRecent)[0];
      if (next) await get().openChat(next.id);
      else await get().newChat(get().projects[0]?.id ?? null);
    }
  },

  newChat: async (projectId = null, doc, title = DEFAULT_CHAT_TITLE) => {
    await flushAutosave();
    const d = doc ?? createDocument();
    const valid = projectId && get().projects.some((p) => p.id === projectId) ? projectId : null;
    const chat: LibraryChat = { id: newId(), title: title.slice(0, 200) || DEFAULT_CHAT_TITLE, projectId: valid, updatedAt: Date.now() };
    set((s) => ({ chats: [chat, ...s.chats] }));
    await library.writeDoc(chat.id, serializeDocument(d)).catch((e) => console.warn('[library]', e));
    await persistIndex();
    activate(chat.id, d);
    return chat.id;
  },

  openChat: async (id) => {
    if (id === get().activeChatId || !get().chats.some((c) => c.id === id)) return;
    await flushAutosave();
    activate(id, await readDoc(id));
  },

  renameChat: (id, title) => {
    const v = title.trim().replace(/\s+/g, ' ').slice(0, 200);
    if (!v) return;
    set((s) => ({ chats: s.chats.map((c) => (c.id === id ? { ...c, title: v } : c)) }));
    persistIndex();
  },

  moveChat: (id, projectId) => {
    const valid = projectId && get().projects.some((p) => p.id === projectId) ? projectId : null;
    set((s) => ({ chats: s.chats.map((c) => (c.id === id ? { ...c, projectId: valid } : c)) }));
    persistIndex();
  },

  deleteChat: async (id) => {
    const chat = get().chats.find((c) => c.id === id);
    if (!chat) return;
    const wasActive = get().activeChatId === id;
    if (wasActive) cancelAutosave();
    set((s) => ({ chats: s.chats.filter((c) => c.id !== id) }));
    await library.remove(id).catch(() => {});
    await persistIndex();
    if (wasActive) {
      const next = get().chats.filter((c) => c.projectId === chat.projectId).sort(byRecent)[0] ?? [...get().chats].sort(byRecent)[0];
      if (next) await get().openChat(next.id);
      else await get().newChat(chat.projectId);
    }
  },
}));

// ---------- Conversation helpers (used by the chat panel) ----------

/** The stored conversation of a chat (opaque JSON), or null. */
export async function loadChatMessages<T = unknown>(id: string): Promise<T | null> {
  try {
    const raw = await library.readChat(id);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Stores the conversation; names a still untitled chat after the first user message. */
export async function saveChatMessages(id: string, messages: unknown, firstUserText?: string) {
  const lib = useLibrary.getState();
  const chat = lib.chats.find((c) => c.id === id);
  if (!chat) return;
  try {
    await library.writeChat(id, JSON.stringify(messages));
  } catch (e) {
    console.warn('[library] chat', e);
    return;
  }
  const first = firstUserText?.trim().replace(/\s+/g, ' ');
  if (chat.title === DEFAULT_CHAT_TITLE && first) lib.renameChat(id, first.length > 40 ? `${first.slice(0, 40).trimEnd()}…` : first);
  touch(id);
  persistIndex();
}

/** Opens a .nova file as a new chat (so it never overwrites the current one). */
export async function openDocumentAsChat(content: string, filePath: string | null) {
  const doc = parseDocument(content);
  const lib = useLibrary.getState();
  const projectId = lib.chats.find((c) => c.id === lib.activeChatId)?.projectId ?? null;
  await lib.newChat(projectId, doc, doc.name || DEFAULT_CHAT_TITLE);
  if (filePath) useEditor.getState().setFilePath(filePath);
}

/** File → Open: picks a .nova file (or opens the given path) as a new chat. */
export async function openFileAsChat(path?: string) {
  try {
    const b = bridge();
    let content: string | null = null;
    let filePath: string | null = null;
    if (b) {
      const r = path ? await b.openPath(path) : await b.openProject();
      if (!r) return;
      content = r.content;
      filePath = r.path;
    } else {
      const f = await pickFile('.nova,application/json');
      if (!f) return;
      content = await f.text();
    }
    await openDocumentAsChat(content, filePath);
    useEditor.getState().notify('Projekt als neuer Chat geöffnet.');
  } catch (e: any) {
    useEditor.getState().notify(String(e?.message ?? e), 'error');
  }
}

/**
 * File → Figma-Datei importieren: reads a .fig (or .sketch/.xd/.penpot) with FigCraft and
 * puts every page into its own chat, grouped in a new project named after the file.
 * FigCraft (~146 MB) is downloaded once, only after the user agreed.
 */
export async function importFigFile(path?: string) {
  const b = bridge();
  const ed = useEditor.getState();
  if (!b) return ed.notify('Figma-Dateien kann nur die Desktop-App importieren.', 'error');
  const reqId = crypto.randomUUID();
  const off = b.onFigProgress((id, p) => {
    if (id === reqId) ed.notify(p.progress != null && p.progress < 1 ? `${p.status} … ${Math.round(p.progress * 100)} %` : p.status);
  });
  try {
    const st = await b.figStatus();
    if (!st.installed) {
      if (!st.canDownload) return ed.notify('FigCraft gibt es für dieses System nicht als Download.', 'error');
      const mb = Math.round((st.downloadBytes ?? 0) / 1e6);
      const ok = window.confirm(
        `Für .fig-Dateien braucht NOVA einmalig FigCraft (Open Source, MIT/Apache-2.0).\nDownload von GitHub: ca. ${mb} MB, danach ca. 140 MB auf der Festplatte.\nJetzt herunterladen?`,
      );
      if (!ok) return;
      await b.figInstall(reqId);
    }
    const res = await b.figImport(reqId, path);
    if (!res) return;
    if (!res.pages.length) return ed.notify('In der Datei wurden keine Frames gefunden.', 'error');
    const lib = useLibrary.getState();
    const projectId = await lib.newProject(res.name);
    let frames = 0,
      failed = res.skipped;
    let firstChat: string | null = null;
    for (const p of res.pages) {
      const { doc, imported, failed: f } = documentFromFigPage(`${res.name} – ${p.name}`, p.name, p.frames);
      frames += imported;
      failed += f;
      const id = await useLibrary.getState().newChat(projectId, doc, p.name);
      firstChat ??= id;
    }
    if (firstChat) await useLibrary.getState().openChat(firstChat);
    void import('../ui/prefs').then((m) => m.updatePrefs({ canvasOpen: true }));
    const extra = [failed ? `${failed} Frames nicht lesbar` : '', res.missingFonts.length ? `fehlende Schriften: ${res.missingFonts.slice(0, 3).join(', ')}` : ''].filter(Boolean).join(', ');
    ed.notify(`${res.pages.length} Seiten als Chats importiert (${frames} Frames)${extra ? `. ${extra}` : ''}.`);
  } catch (e: any) {
    ed.notify(`Import fehlgeschlagen: ${String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 'error');
  } finally {
    off();
  }
}
