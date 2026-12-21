import { useState } from 'react';
import { useEditor } from '../store/editor';
import { Icon } from './icons';
import * as A from './actions';
import { bridge } from '../platform';

export function TopBar({ onExport, onSettings }: { onExport: () => void; onSettings: () => void }) {
  const name = useEditor((s) => s.doc.name);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const status = useEditor((s) => s.saveStatus);
  const mode = useEditor((s) => s.mode);
  const zoom = useEditor((s) => s.viewport.zoom);
  const showGrid = useEditor((s) => s.showGrid);
  const showRulers = useEditor((s) => s.showRulers);
  const snapping = useEditor((s) => s.snapping);
  const chatOpen = useEditor((s) => s.chatOpen);
  const filePath = useEditor((s) => s.filePath);
  const [editing, setEditing] = useState(false);
  const st = useEditor.getState;

  const statusLabel = { saved: filePath ? 'Gespeichert' : 'Lokal gesichert', unsaved: 'Nicht gespeichert', saving: 'Speichert…', error: 'Fehler beim Speichern' }[status];

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand" title="NOVA">
          <span className="brand-mark" />
          <span className="brand-name">NOVA</span>
        </div>
        <div className="menu-btns">
          <button className="ghost" onClick={A.newProject} title="Neues Projekt (Strg+N)"><Icon name="file" /></button>
          <button className="ghost" onClick={() => A.openProject()} title="Öffnen (Strg+O)"><Icon name="folder" /></button>
          <button className="ghost" onClick={() => A.saveProject()} title="Speichern (Strg+S)"><Icon name="save" /></button>
          {bridge() && <button className="ghost" onClick={() => A.pushToGitHub()} title="Auf GitHub sichern"><Icon name="upload" /></button>}
        </div>
        <span className="divider" />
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
        <span className={`save-status ${status}`}>{statusLabel}</span>
      </div>

      <div className="topbar-center">
        <div className="segmented">
          <button className={mode === '2d' ? 'active' : ''} onClick={() => st().setMode('2d')} title="2D-Arbeitsbereich (Strg+1)"><Icon name="square2d" /> 2D</button>
          <button className={mode === '3d' ? 'active' : ''} onClick={() => st().setMode('3d')} title="3D-Arbeitsbereich (Strg+2)"><Icon name="cube" /> 3D</button>
        </div>
      </div>

      <div className="topbar-right">
        <button className="ghost" disabled={!canUndo} onClick={() => st().undo()} title="Rückgängig (Strg+Z)"><Icon name="undo" /></button>
        <button className="ghost" disabled={!canRedo} onClick={() => st().redo()} title="Wiederholen (Strg+Umschalt+Z)"><Icon name="redo" /></button>
        <span className="divider" />
        {mode === '2d' && (
          <>
            <button className={`ghost ${showGrid ? 'on' : ''}`} onClick={() => st().toggle('showGrid')} title="Raster"><Icon name="grid" /></button>
            <button className={`ghost ${showRulers ? 'on' : ''}`} onClick={() => st().toggle('showRulers')} title="Lineale"><Icon name="ruler" /></button>
            <button className={`ghost ${snapping ? 'on' : ''}`} onClick={() => st().toggle('snapping')} title="Einrasten an Objekten"><Icon name="magnet" /></button>
            <div className="zoom-ctl">
              <button className="ghost" onClick={() => zoomBy(1 / 1.25)} title="Verkleinern (−)">−</button>
              <button className="ghost zoom-val" onClick={() => zoomTo(1)} title="Auf 100 % (Umschalt+0)">{Math.round(zoom * 100)}%</button>
              <button className="ghost" onClick={() => zoomBy(1.25)} title="Vergrößern (+)">+</button>
            </div>
            <span className="divider" />
          </>
        )}
        <button className={`ghost ${chatOpen ? 'on' : ''}`} onClick={() => st().toggle('chatOpen')} title="KI-Assistent (Strg+J)"><Icon name="sparkle" /></button>
        <button className="ghost" onClick={onSettings} title="Einstellungen & KI-Modelle"><Icon name="settings" /></button>
        <button className="primary" onClick={onExport}><Icon name="download" /> Exportieren</button>
      </div>
    </header>
  );
}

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
