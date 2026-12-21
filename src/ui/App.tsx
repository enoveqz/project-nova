import { lazy, Suspense, useEffect, useState } from 'react';
import { selectionBounds } from '../core/geometry';
import { activePage } from '../core/ops';
import { bridge } from '../platform';
import { useEditor } from '../store/editor';
import { importFigFile, openFileAsChat, useLibrary } from '../store/library';
import * as A from './actions';
import { AIChat } from './AIChat';
import { applyPrefs, updatePrefs } from './prefs';
import { Canvas2D } from './Canvas2D';
import { ErrorBoundary } from './ErrorBoundary';
import { ExportDialog, SettingsDialog } from './Dialogs';
import { LeftPanel } from './LeftPanel';
import { RightPanel } from './RightPanel';
import { Toolbar, TOOL_KEYS } from './Toolbar';
import { prefsLayout, ThemeToggle, TopBar, zoomBy, zoomTo } from './TopBar';
import { Sidebar } from './Sidebar';
import { SIcon } from './shellIcons';
import { Icon } from './icons';

// The 3D engine (three.js) is only loaded when the 3D workspace is opened.
const Viewport3D = lazy(() => import('./Viewport3D').then((m) => ({ default: m.Viewport3D })));

export function zoomToFit(ids?: string[]) {
  const s = useEditor.getState();
  const page = activePage(s.doc);
  const b = selectionBounds(page, ids?.length ? ids : page.rootIds);
  const el = document.querySelector('.canvas-root') as HTMLElement | null;
  if (!b || !el) return;
  const pad = 80;
  const zoom = Math.min(8, Math.max(0.02, Math.min((el.clientWidth - pad * 2) / (b.width || 1), (el.clientHeight - pad * 2) / (b.height || 1))));
  s.setViewport({ zoom, x: el.clientWidth / 2 - (b.x + b.width / 2) * zoom, y: el.clientHeight / 2 - (b.y + b.height / 2) * zoom });
}

export function App() {
  const mode = useEditor((s) => s.mode);
  const chatOpen = useEditor((s) => s.chatOpen);
  const ready = useLibrary((s) => s.ready);
  const [layout, setLayout] = useState(prefsLayout);
  useEffect(() => {
    applyPrefs();
    useLibrary.getState().init();
    const on = () => setLayout(prefsLayout());
    window.addEventListener('nova:prefs-changed', on);
    // Fit the canvas to a chat's design when it is opened.
    const opened = () => setTimeout(() => activePage(useEditor.getState().doc).rootIds.length && zoomToFit(), 60);
    window.addEventListener('nova:chat-opened', opened);
    return () => {
      window.removeEventListener('nova:prefs-changed', on);
      window.removeEventListener('nova:chat-opened', opened);
    };
  }, []);
  const toast = useEditor((s) => s.toast);
  const docName = useEditor((s) => s.doc.name);
  const status = useEditor((s) => s.saveStatus);
  const [dialog, setDialog] = useState<'export' | 'settings' | null>(null);
  const [toastVisible, setToastVisible] = useState(false);

  useEffect(() => {
    bridge()?.setTitle(`${docName} – NOVA`);
    document.title = `${docName} – NOVA`;
  }, [docName, status]);

  useEffect(() => {
    if (!toast) return;
    setToastVisible(true);
    const t = setTimeout(() => setToastVisible(false), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const newChat = () => {
    const lib = useLibrary.getState();
    lib.newChat(lib.chats.find((c) => c.id === lib.activeChatId)?.projectId ?? null);
  };

  // Native menu commands (Electron).
  useEffect(() => {
    const b = bridge();
    if (!b) return;
    return b.onMenu((cmd) => {
      const s = useEditor.getState();
      if (cmd.startsWith('openPath:')) return void openFileAsChat(cmd.slice(9));
      const map: Record<string, () => void> = {
        new: newChat,
        open: () => openFileAsChat(),
        save: () => A.saveProject(),
        saveAs: () => A.saveProject(true),
        github: () => A.pushToGitHub(),
        importImage: A.pickAndImportImage,
        importSvg: A.pickAndImportImage,
        importFig: () => importFigFile(),
        export: () => setDialog('export'),
        undo: s.undo,
        redo: s.redo,
        mode2d: () => s.setMode('2d'),
        mode3d: () => s.setMode('3d'),
        toggleChat: () => s.toggle('chatOpen'),
      };
      map[cmd]?.();
    });
  }, []);

  // Warn before closing the window with unsaved work (browser build).
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (!bridge() && useEditor.getState().saveStatus === 'unsaved') e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);

  // Global keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.closest('input,textarea,select,[contenteditable]')) return;
      const s = useEditor.getState();
      if (s.editingTextId) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const handled = () => e.preventDefault();

      if (mod && k === 'z') return handled(), e.shiftKey ? s.redo() : s.undo();
      if (mod && k === 'y') return handled(), s.redo();
      if (mod && k === 's') return handled(), A.saveProject(e.shiftKey);
      if (mod && k === 'o') return handled(), openFileAsChat();
      if (mod && k === 'n') return handled(), newChat();
      if (mod && k === 'j') return handled(), s.toggle('chatOpen');
      if (mod && k === '1') return handled(), s.setMode('2d');
      if (mod && k === '2') return handled(), s.setMode('3d');
      if (mod && e.shiftKey && k === 'e') return handled(), setDialog('export');
      if (mod && e.altKey && e.code === 'KeyK' && s.mode === '2d') return handled(), A.createComponentFromSelection();
      if (mod && e.altKey && e.code === 'KeyB' && s.mode === '2d') return handled(), A.detachSelectedInstances();
      if (mod && e.shiftKey && k === 'k') return handled(), A.pickAndImportImage();
      if (s.mode === '3d') {
        if (mod && k === 'a') return handled(), A.selectAll();
        return; // the 3D viewport handles its own keys
      }
      if (mod && k === 'a') return handled(), A.selectAll();
      if (mod && k === 'c') return handled(), A.copySelection();
      if (mod && k === 'x') return handled(), A.copySelection(true);
      if (mod && k === 'v') return; // handled by the paste event (clipboard images)
      if (mod && k === 'd') return handled(), A.duplicateSelection();
      if (mod && k === 'g') return handled(), e.shiftKey ? A.ungroupSelection() : A.groupSelection();
      if (mod && k === 'e') return handled(), A.convertSelectionTo3D();
      if (mod && e.shiftKey && k === 'h') return handled(), A.toggleFlag('visible');
      if (mod && e.shiftKey && k === 'l') return handled(), A.toggleFlag('locked');
      if (k === 'delete' || k === 'backspace') return handled(), A.deleteSelection();
      if (k === 'escape') {
        if (s.tool !== 'select') s.setTool('select');
        else s.setSelection([]);
        return;
      }
      if (k === 'enter' && s.selection.length === 1) {
        const n = activePage(s.doc).nodes[s.selection[0]];
        if (n?.type === 'text') return handled(), s.setEditingText(n.id);
      }
      if (e.key.startsWith('Arrow')) {
        const d = e.shiftKey ? 10 : 1;
        handled();
        return A.nudge(k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0, k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0);
      }
      if (e.key === ']') return handled(), A.arrange(e.shiftKey || mod ? 'front' : 'forward');
      if (e.key === '[') return handled(), A.arrange(e.shiftKey || mod ? 'back' : 'backward');
      if (e.key === '}') return handled(), A.arrange('front');
      if (e.key === '{') return handled(), A.arrange('back');
      if (e.shiftKey && (e.code === 'Digit1' || k === '!')) return handled(), zoomToFit();
      if (e.shiftKey && (e.code === 'Digit2' || k === '"')) return handled(), zoomToFit(s.selection);
      if (e.shiftKey && (e.code === 'Digit0' || k === '=')) return handled(), zoomTo(1);
      if (k === '+' || k === '=') return handled(), zoomBy(1.25);
      if (k === '-') return handled(), zoomBy(0.8);
      if (!mod && !e.altKey && e.shiftKey && k === 'a') return handled(), A.autoLayoutSelection();
      if (!mod && !e.altKey && e.shiftKey && k === 'g') return handled(), s.toggle('showLayoutGrids');
      if (!mod && !e.altKey && TOOL_KEYS[k]) return handled(), s.setTool(TOOL_KEYS[k]);
    };
    const onPaste = async (e: ClipboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.closest('input,textarea,[contenteditable]')) return;
      if (useEditor.getState().mode !== '2d') return;
      const files = Array.from(e.clipboardData?.files ?? []);
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (files.length) {
        e.preventDefault();
        for (const f of files) await A.importImageFile(f);
      } else if (text.trim().startsWith('<svg')) {
        e.preventDefault();
        A.importSvgText(text);
      } else A.paste();
    };
    const onCopy = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.closest('input,textarea,[contenteditable]')) return;
      if (useEditor.getState().selection.length) {
        e.preventDefault();
        A.copySelection();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    window.addEventListener('copy', onCopy);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('copy', onCopy);
    };
  }, []);

  const { canvasOpen, leftOpen, rightOpen, sidebarCollapsed } = layout;
  const chatVisible = chatOpen;
  const canvasVisible = canvasOpen || !chatOpen;
  const shell = chatVisible && canvasVisible ? 'split' : chatVisible ? 'chat-only' : 'canvas-only';

  return (
    <div className="app">
      <Sidebar collapsed={sidebarCollapsed} onToggle={() => updatePrefs({ sidebarCollapsed: !sidebarCollapsed })} />
      {ready ? (
        <div className={`main ${shell}`}>
          {chatVisible && (
            <section className="chat-pane">
              <AIChat docked onOpenSettings={() => setDialog('settings')} />
              <div className="pane-actions">
                {canvasVisible ? (
                  <button className="round-btn" onClick={() => useEditor.getState().toggle('chatOpen')} title="Chat einklappen (Strg+J)">
                    <SIcon name="collapseLeft" />
                  </button>
                ) : (
                  <>
                    <ThemeToggle />
                    <button className="round-btn" onClick={() => setDialog('settings')} title="Einstellungen & KI-Modelle"><Icon name="settings" /></button>
                    <button className="pill-btn" onClick={() => updatePrefs({ canvasOpen: true })} title="Studio öffnen: Leinwand, Design und 3D">
                      <SIcon name="canvas" size={15} /> Studio
                    </button>
                  </>
                )}
              </div>
            </section>
          )}
          {canvasVisible && (
            <section className="canvas-pane">
              <TopBar
                onExport={() => setDialog('export')}
                onSettings={() => setDialog('settings')}
                chatVisible={chatVisible}
                onShowChat={() => useEditor.getState().toggle('chatOpen')}
                onCollapseCanvas={() => updatePrefs({ canvasOpen: false })}
                leftOpen={leftOpen}
                rightOpen={rightOpen}
              />
              <div className="canvas-body">
                {leftOpen && <LeftPanel />}
                <main className="stage">
                  {mode === '2d' ? (
                    <>
                      <Canvas2D />
                      <Toolbar />
                    </>
                  ) : (
                    <ErrorBoundary title="3D-Ansicht konnte nicht starten" onBack={() => useEditor.getState().setMode('2d')}>
                      <Suspense fallback={<div className="loading-3d">3D-Engine wird geladen…</div>}>
                        <Viewport3D />
                      </Suspense>
                    </ErrorBoundary>
                  )}
                </main>
                {rightOpen && <RightPanel />}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="main loading" />
      )}
      {dialog === 'export' && <ExportDialog onClose={() => setDialog(null)} />}
      {dialog === 'settings' && <SettingsDialog onClose={() => setDialog(null)} />}
      {toast && (
        <div key={toast.id} className={`toast ${toast.kind} ${toastVisible ? 'show' : ''}`} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}
