// Developer/test hooks (used by the E2E smoke test and handy in DevTools).
import { executeActions, type Action } from './ai/tools';
import { parseDocument, serializeDocument } from './core/serialize';
import { useAnim } from './store/anim';
import { useEditor } from './store/editor';
import { zoomToFit } from './ui/App';
import { importFigFile, useLibrary } from './store/library';

declare global {
  interface Window {
    __nova?: typeof useEditor;
    __novaTest?: Record<string, (...a: any[]) => unknown>;
    __novaAnim?: typeof useAnim;
    __nova3d?: any;
  }
}

window.__nova = useEditor;
window.__novaAnim = useAnim;
window.__novaTest = {
  runActions: (actions: Action[]) => {
    let results: unknown[] = [];
    useEditor.getState().apply('KI-Test', (d) => {
      results = executeActions(d, actions, { prompt: 'e2e' }).results;
    });
    return results;
  },
  zoomToFit: () => zoomToFit(),
  importFig: (path: string) => importFigFile(path),
  library: () => ({ projects: useLibrary.getState().projects, chats: useLibrary.getState().chats, active: useLibrary.getState().activeChatId }),
  load: (text: string) => useEditor.getState().loadDocument(parseDocument(text)),
  showPage: (i: number) =>
    useEditor.setState((st) => ({ doc: { ...st.doc, activePageId: st.doc.pages[i]?.id ?? st.doc.activePageId }, selection: [] })),
  roundTrip: () => {
    const d = useEditor.getState().doc;
    const back = parseDocument(serializeDocument(d));
    // Compare canonically: key order may differ after schema parsing.
    const canon = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(canon)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.keys(v as object).sort().filter((k) => (v as any)[k] !== undefined).map((k) => [k, canon((v as any)[k])]))
          : v;
    const a = JSON.stringify(canon(back.pages));
    const b = JSON.stringify(canon(d.pages));
    if (a !== b) console.warn('[roundTrip] mismatch', a.length, b.length);
    return a === b && back.scene3d.order.length === d.scene3d.order.length;
  },
};
