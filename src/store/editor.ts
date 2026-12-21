import { produce, setAutoFreeze } from 'immer';
import { create } from 'zustand';
import { createDocument } from '../core/factory';
import { normalizeDocument } from '../core/normalize';
import { activePage } from '../core/ops';
import type { NovaDocument, SceneNode } from '../core/types';

setAutoFreeze(true);

export type Tool = 'select' | 'hand' | 'frame' | 'rect' | 'ellipse' | 'polygon' | 'star' | 'line' | 'pen' | 'text';
export type Mode = '2d' | '3d';
export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error';

export interface Viewport {
  x: number; // screen offset of page origin
  y: number;
  zoom: number;
}

const HISTORY_LIMIT = 200;

export interface EditorState {
  doc: NovaDocument;
  past: NovaDocument[];
  future: NovaDocument[];
  txBase: NovaDocument | null;
  lastLabel: string;

  selection: string[];
  selection3d: string[];
  tool: Tool;
  mode: Mode;
  viewport: Viewport;
  editingTextId: string | null;
  clipboard: SceneNode[][] | null;

  filePath: string | null;
  saveStatus: SaveStatus;
  showGrid: boolean;
  showLayoutGrids: boolean;
  showRulers: boolean;
  snapping: boolean;
  chatOpen: boolean;
  toast: { id: number; text: string; kind: 'info' | 'error' } | null;

  /**
   * Applies a mutation as one undoable step. Calls with the same mergeKey within
   * a second are merged into one step (colour pickers, sliders, typing).
   */
  apply: (label: string, fn: (d: NovaDocument) => void, mergeKey?: string) => void;
  mergeKey: string | null;
  mergeAt: number;
  /** Starts a continuous gesture (drag/resize). */
  begin: () => void;
  /** Mutates the document during a gesture without recording history. */
  preview: (fn: (d: NovaDocument) => void) => void;
  /** Recomputes the document from the gesture's start state (lossless for drags/resizes). */
  previewFromBase: (fn: (d: NovaDocument) => void) => void;
  /** Ends a gesture and records a single undo step if anything changed. */
  commit: (label: string) => void;
  cancel: () => void;
  undo: () => void;
  redo: () => void;
  loadDocument: (doc: NovaDocument, filePath?: string | null) => void;
  newDocument: () => void;

  setSelection: (ids: string[]) => void;
  setSelection3d: (ids: string[]) => void;
  setTool: (t: Tool) => void;
  setMode: (m: Mode) => void;
  setViewport: (v: Partial<Viewport>) => void;
  setEditingText: (id: string | null) => void;
  setClipboard: (c: SceneNode[][] | null) => void;
  setFilePath: (p: string | null) => void;
  setSaveStatus: (s: SaveStatus) => void;
  toggle: (k: 'showGrid' | 'showLayoutGrids' | 'showRulers' | 'snapping' | 'chatOpen') => void;
  notify: (text: string, kind?: 'info' | 'error') => void;
}

function pruneSelection(doc: NovaDocument, sel: string[]) {
  const page = activePage(doc);
  return sel.filter((id) => page.nodes[id]);
}

export const useEditor = create<EditorState>((set, get) => ({
  doc: createDocument(),
  past: [],
  future: [],
  txBase: null,
  lastLabel: '',
  selection: [],
  selection3d: [],
  tool: 'select',
  mode: '2d',
  viewport: { x: 0, y: 0, zoom: 1 },
  editingTextId: null,
  clipboard: null,
  filePath: null,
  saveStatus: 'saved',
  showGrid: true,
  showLayoutGrids: true,
  showRulers: true,
  snapping: true,
  chatOpen: true,
  toast: null,

  mergeKey: null,
  mergeAt: 0,
  apply: (label, fn, mergeKey) => {
    const { doc, past } = get();
    const next = produce(doc, (d) => {
      fn(d);
      normalizeDocument(d);
    });
    if (next === doc) return;
    const now = Date.now();
    const merge = !!mergeKey && mergeKey === get().mergeKey && now - get().mergeAt < 1000 && past.length > 0;
    set({
      doc: next,
      past: merge ? past : [...past, doc].slice(-HISTORY_LIMIT),
      mergeKey: mergeKey ?? null,
      mergeAt: now,
      future: [],
      lastLabel: label,
      saveStatus: 'unsaved',
      selection: pruneSelection(next, get().selection),
      selection3d: get().selection3d.filter((id) => next.scene3d.objects[id]),
    });
  },
  begin: () => set({ txBase: get().doc }),
  preview: (fn) => {
    const next = produce(get().doc, (d) => {
      fn(d);
      normalizeDocument(d);
    });
    if (next !== get().doc) set({ doc: next });
  },
  previewFromBase: (fn) => {
    const base = get().txBase ?? get().doc;
    set({
      doc: produce(base, (d) => {
        fn(d);
        normalizeDocument(d);
      }),
    });
  },
  commit: (label) => {
    const { txBase, doc, past } = get();
    if (!txBase) return;
    if (txBase === doc) return set({ txBase: null });
    set({ txBase: null, past: [...past, txBase].slice(-HISTORY_LIMIT), future: [], lastLabel: label, saveStatus: 'unsaved' });
  },
  cancel: () => {
    const { txBase } = get();
    if (txBase) set({ doc: txBase, txBase: null });
  },
  undo: () => {
    const { past, doc, future } = get();
    if (!past.length) return;
    const prev = past[past.length - 1];
    set({
      doc: prev,
      past: past.slice(0, -1),
      future: [doc, ...future],
      selection: pruneSelection(prev, get().selection),
      selection3d: get().selection3d.filter((id) => prev.scene3d.objects[id]),
      saveStatus: 'unsaved',
      editingTextId: null,
    });
  },
  redo: () => {
    const { past, doc, future } = get();
    if (!future.length) return;
    const next = future[0];
    set({
      doc: next,
      past: [...past, doc],
      future: future.slice(1),
      selection: pruneSelection(next, get().selection),
      selection3d: get().selection3d.filter((id) => next.scene3d.objects[id]),
      saveStatus: 'unsaved',
    });
  },
  loadDocument: (doc, filePath = null) =>
    set({ doc, past: [], future: [], selection: [], selection3d: [], filePath, saveStatus: 'saved', editingTextId: null }),
  newDocument: () => get().loadDocument(createDocument(), null),

  setSelection: (ids) => set({ selection: ids }),
  setSelection3d: (ids) => set({ selection3d: ids }),
  setTool: (tool) => set({ tool, editingTextId: null }),
  setMode: (mode) => set({ mode }),
  setViewport: (v) => set({ viewport: { ...get().viewport, ...v } }),
  setEditingText: (id) => set({ editingTextId: id }),
  setClipboard: (clipboard) => set({ clipboard }),
  setFilePath: (filePath) => set({ filePath }),
  setSaveStatus: (saveStatus) => set({ saveStatus }),
  toggle: (k) => set({ [k]: !get()[k] } as any),
  notify: (text, kind = 'info') => set({ toast: { id: Date.now(), text, kind } }),
}));

export const usePage = () => useEditor((s) => activePage(s.doc));
