import { useEffect } from 'react';
import { activePage, isContainer } from '../core/ops';
import { useEditor } from '../store/editor';
import * as A from './actions';

interface Item {
  label: string;
  shortcut?: string;
  run: () => void;
  disabled?: boolean;
}

export function ContextMenu({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  const sel = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const clipboard = useEditor((s) => s.clipboard);
  const page = activePage(doc);
  const nodes = sel.map((id) => page.nodes[id]).filter(Boolean);
  const has = nodes.length > 0;
  const anyContainer = nodes.some((n) => isContainer(n));
  const allHidden = has && nodes.every((n) => !n.visible);
  const allLocked = has && nodes.every((n) => n.locked);

  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);

  const groups: Item[][] = [
    [
      { label: 'Kopieren', shortcut: 'Strg+C', run: () => A.copySelection(), disabled: !has },
      { label: 'Ausschneiden', shortcut: 'Strg+X', run: () => A.copySelection(true), disabled: !has },
      { label: 'Einfügen', shortcut: 'Strg+V', run: A.paste, disabled: !clipboard },
      { label: 'Duplizieren', shortcut: 'Strg+D', run: A.duplicateSelection, disabled: !has },
      { label: 'Löschen', shortcut: 'Entf', run: A.deleteSelection, disabled: !has },
    ],
    [
      { label: 'Gruppieren', shortcut: 'Strg+G', run: A.groupSelection, disabled: nodes.length < 2 },
      { label: 'Gruppierung aufheben', shortcut: 'Strg+Umschalt+G', run: A.ungroupSelection, disabled: !anyContainer },
    ],
    [
      { label: 'Auto-Layout hinzufügen', shortcut: 'Umschalt+A', run: A.autoLayoutSelection, disabled: !has },
      { label: 'Komponente erstellen', shortcut: 'Strg+Alt+K', run: A.createComponentFromSelection, disabled: !has },
      { label: 'Von Hauptkomponente lösen', shortcut: 'Strg+Alt+B', run: A.detachSelectedInstances, disabled: !nodes.some((n: any) => n?.instanceOf) },
    ],
    [
      { label: 'Ganz nach vorne', shortcut: 'Umschalt+]', run: () => A.arrange('front'), disabled: !has },
      { label: 'Nach vorne', shortcut: ']', run: () => A.arrange('forward'), disabled: !has },
      { label: 'Nach hinten', shortcut: '[', run: () => A.arrange('backward'), disabled: !has },
      { label: 'Ganz nach hinten', shortcut: 'Umschalt+[', run: () => A.arrange('back'), disabled: !has },
    ],
    [
      { label: allHidden ? 'Einblenden' : 'Ausblenden', shortcut: 'Strg+Umschalt+H', run: () => A.toggleFlag('visible'), disabled: !has },
      { label: allLocked ? 'Entsperren' : 'Sperren', shortcut: 'Strg+Umschalt+L', run: () => A.toggleFlag('locked'), disabled: !has },
    ],
    [
      { label: 'Vereinigen', run: () => A.booleanSelection('union'), disabled: nodes.length < 2 },
      { label: 'Subtrahieren', run: () => A.booleanSelection('subtract'), disabled: nodes.length < 2 },
      { label: 'Schnittmenge', run: () => A.booleanSelection('intersect'), disabled: nodes.length < 2 },
      { label: 'Ausschließen', run: () => A.booleanSelection('exclude'), disabled: nodes.length < 2 },
    ],
    [
      { label: 'In 3D umwandeln (Extrudieren)', shortcut: 'Strg+E', run: A.convertSelectionTo3D, disabled: !has },
      { label: 'Auswahl als PNG exportieren', run: () => A.exportAs('png', 'selection'), disabled: !has },
      { label: 'Auswahl als SVG exportieren', run: () => A.exportAs('svg', 'selection'), disabled: !has },
    ],
  ];

  return (
    <>
      <div className="ctx-backdrop" onPointerDown={(e) => { e.stopPropagation(); onClose(); }} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div className="ctx-menu glass" style={{ left: x, top: y }} onPointerDown={(e) => e.stopPropagation()}>
        {groups.map((g, i) => (
          <div key={i} className="ctx-group">
            {g.map((it) => (
              <button key={it.label} disabled={it.disabled} onClick={() => { it.run(); onClose(); }}>
                <span>{it.label}</span>
                {it.shortcut && <kbd>{it.shortcut}</kbd>}
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
