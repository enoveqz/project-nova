import { useEffect, useState } from 'react';
import { createNode } from '../core/factory';
import { activePage, addNode, addPage, ancestors, deletePage, flatten, isContainer, reparent, updateNode } from '../core/ops';
import type { Page, SceneNode } from '../core/types';
import { bridge } from '../platform';
import { listComponents } from '../core/components';
import { deleteStyle, updateStyle } from '../core/styles';
import type { SharedStyle } from '../core/types';
import { ColorField } from './fields';
import { useEditor } from '../store/editor';
import * as A from './actions';
import { Icon, type IconName } from './icons';

type Tab = 'layers' | 'pages' | 'assets' | 'project';

const TYPE_ICON: Record<SceneNode['type'], IconName> = {
  rect: 'rect',
  ellipse: 'ellipse',
  polygon: 'polygon',
  star: 'star',
  line: 'line',
  path: 'pen',
  text: 'text',
  image: 'image',
  group: 'group',
  frame: 'frame',
};

function layerIcon(n: SceneNode): IconName {
  if (n.type === 'frame') {
    if (n.isComponent) return 'component';
    if (n.instanceOf) return 'instance';
    if (n.layout && n.layout.mode !== 'none') return 'autolayout';
  }
  return TYPE_ICON[n.type];
}

export function LeftPanel() {
  const [tab, setTab] = useState<Tab>('layers');
  const mode = useEditor((s) => s.mode);
  const tabs: { id: Tab; label: string; icon: IconName }[] = [
    { id: 'layers', label: mode === '3d' ? 'Szene' : 'Ebenen', icon: 'layers' },
    { id: 'pages', label: 'Seiten', icon: 'pages' },
    { id: 'assets', label: 'Assets', icon: 'assets' },
    { id: 'project', label: 'Projekt', icon: 'folder' },
  ];
  return (
    <aside className="panel left-panel">
      <nav className="panel-tabs">
        {tabs.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)} title={t.label}>
            <Icon name={t.icon} size={15} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <div className="panel-body">
        {tab === 'layers' && (mode === '3d' ? <SceneTree /> : <Layers />)}
        {tab === 'pages' && <Pages />}
        {tab === 'assets' && <Assets />}
        {tab === 'project' && <ProjectTab />}
      </div>
    </aside>
  );
}

// ---------- Layers ----------

function Layers() {
  const doc = useEditor((s) => s.doc);
  const page = activePage(doc);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [drag, setDrag] = useState<{ id: string } | null>(null);
  const [dropHint, setDropHint] = useState<{ id: string; pos: 'above' | 'below' | 'inside' } | null>(null);
  if (!page.rootIds.length)
    return (
      <div className="empty-hint">
        <p>Noch keine Ebenen.</p>
        <p className="muted">Wähle ein Werkzeug (R, O, T, F …) oder bitte den KI-Assistenten, etwas zu entwerfen.</p>
      </div>
    );

  const onDrop = () => {
    if (!drag || !dropHint || drag.id === dropHint.id) return;
    const s = useEditor.getState();
    const target = page.nodes[dropHint.id];
    if (ancestors(page, dropHint.id).includes(drag.id)) return;
    s.apply('Ebene verschieben', (d) => {
      const p = activePage(d);
      if (dropHint.pos === 'inside' && isContainer(target)) {
        reparent(p, [drag.id], target.id);
        return;
      }
      const parentId = target.parentId && p.nodes[target.parentId] ? target.parentId : null;
      reparent(p, [drag.id], parentId);
      const arr: string[] = parentId ? (p.nodes[parentId] as any).children : p.rootIds;
      arr.splice(arr.indexOf(drag.id), 1);
      const ti = arr.indexOf(target.id);
      // The list renders top-most first; arrays are stored bottom-first.
      arr.splice(dropHint.pos === 'above' ? ti + 1 : ti, 0, drag.id);
    });
  };

  const render = (ids: string[], depth: number) =>
    [...ids].reverse().map((id) => {
      const n = page.nodes[id];
      if (!n) return null;
      return (
        <div key={id}>
          <LayerRow
            node={n}
            depth={depth}
            collapsed={!!collapsed[id]}
            onToggle={() => setCollapsed({ ...collapsed, [id]: !collapsed[id] })}
            dropHint={dropHint?.id === id ? dropHint.pos : null}
            onDragStart={() => setDrag({ id })}
            onDragOver={(pos) => setDropHint({ id, pos })}
            onDrop={() => {
              onDrop();
              setDrag(null);
              setDropHint(null);
            }}
          />
          {isContainer(n) && !collapsed[id] && render(n.children, depth + 1)}
        </div>
      );
    });
  return <div className="layers" onDragEnd={() => { setDrag(null); setDropHint(null); }}>{render(page.rootIds, 0)}</div>;
}

function LayerRow({
  node,
  depth,
  collapsed,
  onToggle,
  dropHint,
  onDragStart,
  onDragOver,
  onDrop,
}: {
  node: SceneNode;
  depth: number;
  collapsed: boolean;
  onToggle: () => void;
  dropHint: 'above' | 'below' | 'inside' | null;
  onDragStart: () => void;
  onDragOver: (pos: 'above' | 'below' | 'inside') => void;
  onDrop: () => void;
}) {
  const selected = useEditor((s) => s.selection.includes(node.id));
  const [renaming, setRenaming] = useState(false);
  const s = useEditor.getState;
  const ai = !!(node.meta as any)?.ai;
  return (
    <div
      className={`layer-row ${selected ? 'selected' : ''} ${!node.visible ? 'hidden' : ''} ${dropHint ? `drop-${dropHint}` : ''}`}
      style={{ paddingLeft: 8 + depth * 14 }}
      draggable={!renaming}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const t = (e.clientY - r.top) / r.height;
        onDragOver(isContainer(node) && t > 0.3 && t < 0.7 ? 'inside' : t < 0.5 ? 'above' : 'below');
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop();
      }}
      onClick={(e) => {
        const st = s();
        if (st.mode !== '2d') st.setMode('2d');
        if (e.shiftKey || e.metaKey || e.ctrlKey) st.setSelection(st.selection.includes(node.id) ? st.selection.filter((i) => i !== node.id) : [...st.selection, node.id]);
        else st.setSelection([node.id]);
      }}
      onDoubleClick={() => setRenaming(true)}
    >
      {isContainer(node) ? (
        <button className="twisty" onClick={(e) => { e.stopPropagation(); onToggle(); }}>
          <Icon name={collapsed ? 'chevron' : 'chevronDown'} size={12} />
        </button>
      ) : (
        <span className="twisty" />
      )}
      <Icon name={layerIcon(node)} size={14} className={`layer-icon ${node.type === 'frame' && (node.isComponent || node.instanceOf) ? 'comp-icon' : ''}`} />
      {renaming ? (
        <input
          className="layer-rename"
          autoFocus
          defaultValue={node.name}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== node.name) s().apply('Umbenennen', (d) => updateNode(activePage(d), node.id, { name: v }));
            setRenaming(false);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setRenaming(false);
          }}
        />
      ) : (
        <span className="layer-name">{node.name}</span>
      )}
      {ai && <span className="ai-badge" title="Von der KI erstellt">KI</span>}
      <span className="layer-actions">
        <button title={node.locked ? 'Entsperren' : 'Sperren'} className={node.locked ? 'on' : ''} onClick={(e) => { e.stopPropagation(); A.toggleFlag('locked', [node.id]); }}>
          <Icon name={node.locked ? 'lock' : 'unlock'} size={13} />
        </button>
        <button title={node.visible ? 'Ausblenden' : 'Einblenden'} className={!node.visible ? 'on' : ''} onClick={(e) => { e.stopPropagation(); A.toggleFlag('visible', [node.id]); }}>
          <Icon name={node.visible ? 'eye' : 'eyeOff'} size={13} />
        </button>
      </span>
    </div>
  );
}

// ---------- 3D scene tree ----------

function SceneTree() {
  const scene = useEditor((s) => s.doc.scene3d);
  const sel = useEditor((s) => s.selection3d);
  const s = useEditor.getState;
  return (
    <div className="layers">
      {!scene.order.length && <div className="empty-hint"><p>Die Szene ist leer.</p><p className="muted">Füge oben im Viewport Grundkörper hinzu oder wandle eine 2D-Form um.</p></div>}
      {[...scene.order].reverse().map((id) => {
        const o = scene.objects[id];
        if (!o) return null;
        return (
          <div key={id} className={`layer-row ${sel.includes(id) ? 'selected' : ''} ${!o.visible ? 'hidden' : ''}`} style={{ paddingLeft: 8 }} onClick={(e) => s().setSelection3d(e.shiftKey ? [...sel, id] : [id])}>
            <span className="twisty" />
            <Icon name={o.kind === 'extrude' ? 'extrude' : 'cube'} size={14} className="layer-icon" />
            <span className="layer-name">{o.name}</span>
            <span className="layer-actions">
              <button title={o.visible ? 'Ausblenden' : 'Einblenden'} onClick={(e) => { e.stopPropagation(); s().apply('Sichtbarkeit', (d) => { d.scene3d.objects[id].visible = !o.visible; }); }}>
                <Icon name={o.visible ? 'eye' : 'eyeOff'} size={13} />
              </button>
            </span>
          </div>
        );
      })}
      <div className="section-title" style={{ marginTop: 16 }}>Lichter</div>
      {scene.lights.map((l) => (
        <div key={l.id} className="layer-row static" style={{ paddingLeft: 8 }}>
          <span className="twisty" />
          <Icon name="bulb" size={14} className="layer-icon" />
          <span className="layer-name">{l.name}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- Pages ----------

function Pages() {
  const doc = useEditor((s) => s.doc);
  const [renaming, setRenaming] = useState<string | null>(null);
  const s = useEditor.getState;
  return (
    <div className="pages">
      <div className="section-head">
        <span className="section-title">Seiten</span>
        <button className="icon-btn" title="Seite hinzufügen" onClick={() => s().apply('Seite hinzufügen', (d) => { addPage(d); })}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      {doc.pages.map((p: Page) => (
        <div
          key={p.id}
          className={`layer-row ${p.id === doc.activePageId ? 'selected' : ''}`}
          onClick={() => {
            if (p.id === doc.activePageId) return;
            // Switching pages is navigation, not an edit: no undo entry.
            useEditor.setState({ doc: { ...doc, activePageId: p.id }, selection: [] });
          }}
          onDoubleClick={() => setRenaming(p.id)}
        >
          <Icon name="file" size={14} className="layer-icon" />
          {renaming === p.id ? (
            <input
              className="layer-rename"
              autoFocus
              defaultValue={p.name}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v) s().apply('Seite umbenennen', (d) => { d.pages.find((x) => x.id === p.id)!.name = v; });
                setRenaming(null);
              }}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            />
          ) : (
            <span className="layer-name">{p.name}</span>
          )}
          <span className="muted small">{flatten(p).length}</span>
          {doc.pages.length > 1 && (
            <span className="layer-actions">
              <button title="Seite löschen" onClick={(e) => {
                e.stopPropagation();
                if (window.confirm(`Seite "${p.name}" löschen?`)) s().apply('Seite löschen', (d) => deletePage(d, p.id));
              }}>
                <Icon name="trash" size={13} />
              </button>
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------- Assets ----------

function Assets() {
  const doc = useEditor((s) => s.doc);
  const page = activePage(doc);
  const assets = Object.values(doc.assets).filter((a) => a.kind === 'image');
  const aiNodes = flatten(page).filter((n) => (n.meta as any)?.ai && !(n.parentId && (page.nodes[n.parentId]?.meta as any)?.ai));
  const s = useEditor.getState;
  const place = (assetId: string) => {
    const a = doc.assets[assetId];
    const vp = s().viewport;
    const el = document.querySelector('.canvas-root') as HTMLElement;
    const w = Math.min(a.width ?? 400, 600);
    const h = ((a.height ?? 300) / (a.width ?? 400)) * w;
    const cx = (el.clientWidth / 2 - vp.x) / vp.zoom;
    const cy = (el.clientHeight / 2 - vp.y) / vp.zoom;
    const n = createNode('image', { name: a.name, assetId, x: cx - w / 2, y: cy - h / 2, width: w, height: h });
    s().apply('Bild platzieren', (d) => { addNode(activePage(d), n); });
    s().setSelection([n.id]);
  };
  return (
    <div className="assets">
      <div className="section-head">
        <span className="section-title">Bilder im Projekt</span>
        <button className="icon-btn" title="Bild importieren" onClick={A.pickAndImportImage}><Icon name="plus" size={14} /></button>
      </div>
      {!assets.length && <p className="muted small pad">Importierte Bilder und 3D-Renderings erscheinen hier. Bilder kannst du auch einfach auf die Leinwand ziehen oder einfügen.</p>}
      <div className="asset-grid">
        {assets.map((a) => (
          <button key={a.id} className="asset-tile" title={`${a.name} – klicken zum Platzieren`} onClick={() => place(a.id)}>
            <img src={a.dataUrl} alt={a.name} />
            <span>{a.name}</span>
          </button>
        ))}
      </div>
      <ComponentsList />
      <StylesList />
      <div className="section-head" style={{ marginTop: 16 }}>
        <span className="section-title">KI-generierte Elemente</span>
      </div>
      {!aiNodes.length && <p className="muted small pad">Alles, was der KI-Assistent erzeugt, wird hier gelistet und bleibt voll editierbar.</p>}
      {aiNodes.map((n) => (
        <div key={n.id} className="layer-row" onClick={() => s().setSelection([n.id])}>
          <Icon name={TYPE_ICON[n.type]} size={14} className="layer-icon" />
          <span className="layer-name">{n.name}</span>
          <span className="ai-badge">KI</span>
        </div>
      ))}
    </div>
  );
}

// ---------- Components & styles (Assets tab) ----------

function ComponentsList() {
  const doc = useEditor((s) => s.doc);
  const comps = listComponents(doc);
  return (
    <>
      <div className="section-head" style={{ marginTop: 16 }}>
        <span className="section-title">Komponenten</span>
        <button className="icon-btn" title="Komponente aus Auswahl erstellen (Strg+Alt+K)" onClick={A.createComponentFromSelection}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      {!comps.length && <p className="muted small pad">Wähle einen Frame oder eine Gruppe und drücke Strg+Alt+K. Klicke hier dann auf eine Komponente, um eine Instanz einzufügen.</p>}
      {comps.map((c) => (
        <div key={c.id} className="layer-row comp-row" title="Klicken: Instanz einfügen" onClick={() => A.insertInstance(c.id)} data-testid="component-item">
          <Icon name="component" size={14} className="layer-icon comp-icon" />
          <span className="layer-name">{c.name}</span>
          <span className="muted small">{Math.round(c.width)}×{Math.round(c.height)}</span>
          <span className="layer-actions">
            <button
              title="Hauptkomponente zeigen"
              onClick={(e) => {
                e.stopPropagation();
                const s = useEditor.getState();
                if (c.pageId !== s.doc.activePageId) useEditor.setState({ doc: { ...s.doc, activePageId: c.pageId } });
                useEditor.getState().setSelection([c.id]);
              }}
            >
              <Icon name="select" size={13} />
            </button>
          </span>
        </div>
      ))}
    </>
  );
}

function StylesList() {
  const doc = useEditor((s) => s.doc);
  const styles = doc.styles ?? [];
  const colors = styles.filter((s) => s.type === 'color');
  const texts = styles.filter((s) => s.type === 'text');
  const s = useEditor.getState;
  return (
    <>
      <div className="section-head" style={{ marginTop: 16 }}>
        <span className="section-title">Farbstile</span>
        <button className="icon-btn" title="Farbstil aus Auswahl erstellen" onClick={() => A.createStyleFromSelection('color')}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      {!colors.length && <p className="muted small pad">Wähle ein Objekt mit Farbfüllung und klicke auf +. Änderungen am Stil wirken auf alle verknüpften Objekte.</p>}
      {colors.map((st) => (
        <StyleRow key={st.id} st={st}>
          {st.type === 'color' && (
            <span className="style-swatch" onClick={(e) => e.stopPropagation()}>
              <ColorField value={st.color} onChange={(c) => s().apply('Farbstil ändern', (d) => updateStyle(d, st.id, { color: c }), 'style' + st.id)} />
            </span>
          )}
        </StyleRow>
      ))}
      <div className="section-head" style={{ marginTop: 16 }}>
        <span className="section-title">Textstile</span>
        <button className="icon-btn" title="Textstil aus Auswahl erstellen" onClick={() => A.createStyleFromSelection('text')}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      {!texts.length && <p className="muted small pad">Wähle ein Textobjekt und klicke auf +.</p>}
      {texts.map((st) =>
        st.type === 'text' ? (
          <StyleRow key={st.id} st={st}>
            <span className="style-text-preview" style={{ fontFamily: st.fontFamily, fontWeight: st.fontWeight }}>
              Ag
            </span>
            <span className="muted small">
              {Math.round(st.fontSize)}/{st.fontWeight}
            </span>
          </StyleRow>
        ) : null,
      )}
    </>
  );
}

function StyleRow({ st, children }: { st: SharedStyle; children: React.ReactNode }) {
  const [renaming, setRenaming] = useState(false);
  const s = useEditor.getState;
  return (
    <div className="layer-row style-row" title="Klicken: auf Auswahl anwenden · Doppelklick: umbenennen" onClick={() => A.applyStyleToSelection(st.id)} onDoubleClick={() => setRenaming(true)} data-testid="style-item">
      {children}
      {renaming ? (
        <input
          className="layer-rename"
          autoFocus
          defaultValue={st.name}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== st.name) s().apply('Stil umbenennen', (d) => updateStyle(d, st.id, { name: v }));
            setRenaming(false);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setRenaming(false);
          }}
        />
      ) : (
        <span className="layer-name">{st.name}</span>
      )}
      <span className="layer-actions">
        <button
          title="Stil löschen (Objekte behalten ihr Aussehen)"
          onClick={(e) => {
            e.stopPropagation();
            s().apply('Stil löschen', (d) => deleteStyle(d, st.id));
          }}
        >
          <Icon name="trash" size={13} />
        </button>
      </span>
    </div>
  );
}

// ---------- Project ----------

function ProjectTab() {
  const doc = useEditor((s) => s.doc);
  const filePath = useEditor((s) => s.filePath);
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    bridge()?.recent().then(setRecent).catch(() => {});
  }, [filePath]);
  const stats = {
    pages: doc.pages.length,
    nodes: doc.pages.reduce((n, p) => n + Object.keys(p.nodes).length, 0),
    assets: Object.keys(doc.assets).length,
    objects3d: doc.scene3d.order.length,
  };
  return (
    <div className="project-tab">
      <div className="section-title">Aktuelles Projekt</div>
      <div className="kv"><span>Name</span><b>{doc.name}</b></div>
      <div className="kv"><span>Datei</span><b title={filePath ?? ''}>{filePath ? filePath.split(/[\\/]/).pop() : 'noch nicht gespeichert'}</b></div>
      <div className="kv"><span>Seiten / Objekte</span><b>{stats.pages} / {stats.nodes}</b></div>
      <div className="kv"><span>Assets / 3D-Objekte</span><b>{stats.assets} / {stats.objects3d}</b></div>
      <div className="btn-row">
        <button onClick={A.newProject}><Icon name="file" /> Neu</button>
        <button onClick={() => A.openProject()}><Icon name="folder" /> Öffnen</button>
        <button onClick={() => A.saveProject()}><Icon name="save" /> Speichern</button>
      </div>
      <p className="muted small">Projekte werden lokal als <code>.nova</code>-Datei gespeichert (JSON, Bilder eingebettet). Zusätzlich sichert NOVA alle 5 Sekunden nach Änderungen automatisch.</p>
      {!!recent.length && (
        <>
          <div className="section-title" style={{ marginTop: 16 }}>Zuletzt geöffnet</div>
          {recent.map((p) => (
            <div key={p} className="layer-row" title={p} onClick={() => A.openProject(p)}>
              <Icon name="file" size={14} className="layer-icon" />
              <span className="layer-name">{p.split(/[\\/]/).pop()}</span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
