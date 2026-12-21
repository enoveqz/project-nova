import { useEffect, useState } from 'react';
import { useEditor } from '../store/editor';
import { Icon } from './icons';
import { SIcon } from './shellIcons';
import * as A from './actions';
import { bridge } from '../platform';
import { loadPrefs, resolvedTheme, updatePrefs } from './prefs';
import { openFileAsChat } from '../store/library';

/** Sun/moon switch between light and dark (persisted in prefs). */
export function ThemeToggle() {
  const [theme, setTheme] = useState(() => resolvedTheme());
  useEffect(() => {
    const on = () => setTheme(resolvedTheme());
    window.addEventListener('nova:prefs-changed', on);
    return () => window.removeEventListener('nova:prefs-changed', on);
  }, []);
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button className="round-btn" onClick={() => updatePrefs({ theme: next })} title={next === 'dark' ? 'Dunkles Design' : 'Helles Design'} aria-label="Design umschalten">
      <SIcon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  );
}

export interface TopBarProps {
  onExport: () => void;
  onSettings: () => void;
  chatVisible: boolean;
  onShowChat: () => void;
  onCollapseCanvas: () => void;
  leftOpen: boolean;
  rightOpen: boolean;
}

export function TopBar({ onExport, onSettings, chatVisible, onShowChat, onCollapseCanvas, leftOpen, rightOpen }: TopBarProps) {
  const name = useEditor((s) => s.doc.name);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const status = useEditor((s) => s.saveStatus);
  const mode = useEditor((s) => s.mode);
  const zoom = useEditor((s) => s.viewport.zoom);
  const showGrid = useEditor((s) => s.showGrid);
  const showRulers = useEditor((s) => s.showRulers);
  const snapping = useEditor((s) => s.snapping);
  const filePath = useEditor((s) => s.filePath);
  const [editing, setEditing] = useState(false);
  const [more, setMore] = useState(false);
  const st = useEditor.getState;

  const statusLabel = { saved: filePath ? 'Gespeichert' : 'Gesichert', unsaved: filePath ? 'Nicht gespeichert' : 'Wird gesichert…', saving: 'Speichert…', error: 'Fehler beim Speichern' }[status];

  return (
    <header className="topbar">
      <div className="topbar-left">
        {!chatVisible && (
          <button className="pill-btn" onClick={onShowChat} title="Chat öffnen (Strg+J)">
            <SIcon name="chat" size={15} /> Chat
          </button>
        )}
        <button className={`round-btn ${leftOpen ? 'on' : ''}`} onClick={() => updatePrefs({ leftPanel: !leftOpen })} title={leftOpen ? 'Ebenen ausblenden' : 'Ebenen einblenden'}>
          <SIcon name="panelLeft" />
        </button>
        {editing ? (
          <input
            className="project-name-input"
            autoFocus
            defaultValue={name}
            onBlur={(e) => {
              const v = e.target.value.trim() || 'Unbenanntes Projekt';
              if (v !== name) st().apply('Projekt umbenennen', (d) => { d.name = v; });
              setEditing(false);
            }}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <button className="project-name" onDoubleClick={() => setEditing(true)} title="Doppelklick zum Umbenennen">{name}</button>
        )}
        <span className={`save-status ${status}`} title={statusLabel} aria-label={statusLabel} />
      </div>

      <div className="topbar-center">
        <div className="segmented" role="tablist" aria-label="Arbeitsbereich">
          <button className={mode === '2d' ? 'active' : ''} onClick={() => st().setMode('2d')} title="2D-Arbeitsbereich (Strg+1)">2D</button>
          <button className={mode === '3d' ? 'active' : ''} onClick={() => st().setMode('3d')} title="3D-Arbeitsbereich (Strg+2)">3D</button>
        </div>
      </div>

      <div className="topbar-right">
        <button className="round-btn" disabled={!canUndo} onClick={() => st().undo()} title="Rückgängig (Strg+Z)"><Icon name="undo" /></button>
        <button className="round-btn" disabled={!canRedo} onClick={() => st().redo()} title="Wiederholen (Strg+Umschalt+Z)"><Icon name="redo" /></button>
        {mode === '2d' && (
          <div className="zoom-ctl">
            <button onClick={() => zoomBy(1 / 1.25)} title="Verkleinern (−)" aria-label="Verkleinern">−</button>
            <button className="zoom-val" onClick={() => zoomTo(1)} title="Auf 100 % (Umschalt+0)">{Math.round(zoom * 100)}%</button>
            <button onClick={() => zoomBy(1.25)} title="Vergrößern (+)" aria-label="Vergrößern">+</button>
          </div>
        )}
        <div className="more-wrap">
          <button className={`round-btn ${more ? 'on' : ''}`} onClick={() => setMore(!more)} title="Mehr" aria-haspopup="menu" aria-expanded={more}>
            <SIcon name="more" />
          </button>
          {more && (
            <>
              <div className="menu-backdrop" onPointerDown={() => setMore(false)} />
              <div className="pop-menu right" role="menu" onClick={() => setMore(false)}>
                <button role="menuitem" onClick={() => openFileAsChat()}><Icon name="folder" size={15} /> Datei öffnen… <kbd>Strg O</kbd></button>
                <button role="menuitem" onClick={() => A.saveProject()}><Icon name="save" size={15} /> Als .nova speichern <kbd>Strg S</kbd></button>
                <button role="menuitem" onClick={A.pickAndImportImage}><Icon name="image" size={15} /> Bild oder SVG importieren</button>
                {bridge() && <button role="menuitem" onClick={() => A.pushToGitHub()}><Icon name="upload" size={15} /> Auf GitHub sichern</button>}
                {mode === '2d' && (
                  <>
                    <span className="pop-sep" />
                    <span className="pop-label">Ansicht</span>
                    <button role="menuitemcheckbox" aria-checked={showGrid} onClick={() => st().toggle('showGrid')}><Icon name="grid" size={15} /> Raster {showGrid && <SIcon name="check" size={14} className="pop-check" />}</button>
                    <button role="menuitemcheckbox" aria-checked={showRulers} onClick={() => st().toggle('showRulers')}><Icon name="ruler" size={15} /> Lineale {showRulers && <SIcon name="check" size={14} className="pop-check" />}</button>
                    <button role="menuitemcheckbox" aria-checked={snapping} onClick={() => st().toggle('snapping')}><Icon name="magnet" size={15} /> Einrasten {snapping && <SIcon name="check" size={14} className="pop-check" />}</button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
        <ThemeToggle />
        <button className="round-btn" onClick={onSettings} title="Einstellungen & KI-Modelle"><Icon name="settings" /></button>
        <button className={`round-btn ${rightOpen ? 'on' : ''}`} onClick={() => updatePrefs({ rightPanel: !rightOpen })} title={rightOpen ? 'Eigenschaften ausblenden' : 'Eigenschaften einblenden'}>
          <SIcon name="panelRight" />
        </button>
        <button className="primary pill" onClick={onExport} title="Exportieren (Strg+Umschalt+E)">Exportieren</button>
        {chatVisible && (
          <button className="round-btn" onClick={onCollapseCanvas} title="Leinwand einklappen (nur Chat)">
            <SIcon name="collapseRight" />
          </button>
        )}
      </div>
    </header>
  );
}

export const prefsLayout = () => {
  const p = loadPrefs();
  return { canvasOpen: p.canvasOpen !== false, leftOpen: p.leftPanel === true, rightOpen: p.rightPanel !== false, sidebarCollapsed: !!p.sidebarCollapsed };
};

export function zoomBy(f: number) {
  const s = useEditor.getState();
  const el = document.querySelector('.canvas-root') as HTMLElement | null;
  const cx = (el?.clientWidth ?? window.innerWidth) / 2;
  const cy = (el?.clientHeight ?? window.innerHeight) / 2;
  const vp = s.viewport;
  const zoom = Math.min(64, Math.max(0.02, vp.zoom * f));
  const k = zoom / vp.zoom;
  s.setViewport({ zoom, x: cx - (cx - vp.x) * k, y: cy - (cy - vp.y) * k });
}

export function zoomTo(z: number) {
  zoomBy(z / useEditor.getState().viewport.zoom);
}
