// Figma-like property sections: auto layout, sizing, constraints,
// component / instance, layout grids and shared style pickers.

import { setAutoLayout } from '../core/autolayout';
import { findMain, overridableChildren, resetOverrides, setInstanceOverride } from '../core/components';
import { activePage, isAutoLayout, updateNode } from '../core/ops';
import { getStyle } from '../core/styles';
import type { AutoLayout, FrameNode, LayoutGrid, Paint, SceneNode, SizingMode } from '../core/types';
import { useEditor } from '../store/editor';
import * as A from './actions';
import { ColorField, NumberField, Section, Select } from './fields';
import { Icon } from './icons';

const S = () => useEditor.getState();

function patchNode(id: string, fn: (n: any, d: any) => void, key: string, label = 'Eigenschaft ändern') {
  S().apply(
    label,
    (d) => {
      const n = activePage(d).nodes[id];
      if (n) fn(n, d);
    },
    key + id,
  );
}

// ---------- Auto layout ----------

const SIZING_LABEL: Record<SizingMode, string> = { fixed: 'Fest', hug: 'Hug', fill: 'Füllen' };

function SizingRow({ node, allowHug, allowFill }: { node: SceneNode; allowHug: boolean; allowFill: boolean }) {
  const opts = (['fixed', ...(allowHug ? ['hug'] : []), ...(allowFill ? ['fill'] : [])] as SizingMode[]).map((v) => ({ value: v, label: SIZING_LABEL[v] }));
  const set = (k: 'widthMode' | 'heightMode', v: SizingMode) =>
    patchNode(node.id, (n) => {
      n[k] = v;
    }, 'sizing' + k, 'Größenverhalten');
  return (
    <div className="grid2 al-sizing">
      <label className="mini-field" title="Breite">
        <span>B</span>
        <Select value={node.widthMode ?? 'fixed'} options={opts} onChange={(v) => set('widthMode', v)} title="Breitenverhalten" />
      </label>
      <label className="mini-field" title="Höhe">
        <span>H</span>
        <Select value={node.heightMode ?? 'fixed'} options={opts} onChange={(v) => set('heightMode', v)} title="Höhenverhalten" />
      </label>
    </div>
  );
}

export function AutoLayoutSection({ node }: { node: SceneNode }) {
  const page = useEditor((s) => activePage(s.doc));
  const parent = node.parentId ? page.nodes[node.parentId] : null;
  const inAL = isAutoLayout(parent);
  if (node.type !== 'frame' || node.instanceOf) {
    // Plain children of an auto-layout frame only get the sizing controls.
    if (!inAL) return null;
    return (
      <Section title="Auto-Layout-Element">
        <SizingRow node={node} allowHug={node.type === 'text'} allowFill />
      </Section>
    );
  }
  const f = node as FrameNode;
  const l = f.layout && f.layout.mode !== 'none' ? f.layout : null;
  const set = (patch: Omit<Partial<AutoLayout>, 'padding'> & { padding?: Partial<AutoLayout['padding']> }, key: string) =>
    S().apply('Auto-Layout', (d) => setAutoLayout(activePage(d), f.id, patch), 'al' + key + f.id);
  if (!l)
    return (
      <Section
        title="Auto-Layout"
        actions={
          <button className="icon-btn" title="Auto-Layout hinzufügen (Umschalt+A)" onClick={() => A.autoLayoutSelection()} data-testid="al-add">
            <Icon name="plus" size={14} />
          </button>
        }
      >
        {inAL && <SizingRow node={f} allowHug={false} allowFill />}
      </Section>
    );
  const horizontal = l.mode === 'horizontal';
  const crossLabels = horizontal ? { start: 'Oben', center: 'Mitte', end: 'Unten', stretch: 'Strecken' } : { start: 'Links', center: 'Mitte', end: 'Rechts', stretch: 'Strecken' };
  return (
    <Section
      title="Auto-Layout"
      actions={
        <button className="icon-btn" title="Auto-Layout entfernen" onClick={() => set({ mode: 'none' }, 'rm')}>
          <Icon name="minimize" size={14} />
        </button>
      }
    >
      <div className="icon-row al-dir">
        <button className={`icon-btn ${horizontal ? 'on' : ''}`} title="Horizontal" onClick={() => set({ mode: 'horizontal' }, 'mode')}>
          <Icon name="arrowRight" size={14} />
        </button>
        <button className={`icon-btn ${!horizontal ? 'on' : ''}`} title="Vertikal" onClick={() => set({ mode: 'vertical' }, 'mode')}>
          <Icon name="arrowDown" size={14} />
        </button>
        <button className={`icon-btn ${l.wrap ? 'on' : ''}`} title="Umbrechen" onClick={() => set({ wrap: !l.wrap }, 'wrap')}>
          <Icon name="wrap" size={14} />
        </button>
        <NumberField label="Abst." title="Abstand zwischen Elementen" value={l.gap} min={0} onChange={(v) => set({ gap: v }, 'gap')} />
      </div>
      <div className="grid2">
        <Select
          value={l.align}
          title="Verteilung (Hauptachse)"
          options={[
            { value: 'start', label: 'Anfang' },
            { value: 'center', label: 'Mitte' },
            { value: 'end', label: 'Ende' },
            { value: 'space-between', label: 'Verteilt' },
          ]}
          onChange={(v) => set({ align: v }, 'align')}
        />
        <Select
          value={l.crossAlign}
          title="Ausrichtung (Querachse)"
          options={(['start', 'center', 'end', 'stretch'] as const).map((v) => ({ value: v, label: crossLabels[v] }))}
          onChange={(v) => set({ crossAlign: v }, 'cross')}
        />
      </div>
      <div className="al-pad" title="Innenabstand">
        <NumberField label="↑" title="Innenabstand oben" value={l.padding.t} min={0} onChange={(v) => set({ padding: { t: v } }, 'pt')} />
        <NumberField label="→" title="Innenabstand rechts" value={l.padding.r} min={0} onChange={(v) => set({ padding: { r: v } }, 'pr')} />
        <NumberField label="↓" title="Innenabstand unten" value={l.padding.b} min={0} onChange={(v) => set({ padding: { b: v } }, 'pb')} />
        <NumberField label="←" title="Innenabstand links" value={l.padding.l} min={0} onChange={(v) => set({ padding: { l: v } }, 'pl')} />
      </div>
      <SizingRow node={f} allowHug allowFill={inAL} />
    </Section>
  );
}

// ---------- Constraints ----------

export function ConstraintsSection({ node }: { node: SceneNode }) {
  const page = useEditor((s) => activePage(s.doc));
  const parent = node.parentId ? page.nodes[node.parentId] : null;
  if (parent?.type !== 'frame' || isAutoLayout(parent)) return null;
  const c = node.constraints ?? { h: 'left', v: 'top' };
  const set = (patch: Partial<typeof c>) =>
    patchNode(node.id, (n) => {
      n.constraints = { ...c, ...patch };
    }, 'constraints', 'Constraints');
  return (
    <Section title="Constraints">
      <div className="grid2">
        <Select
          value={c.h}
          title="Horizontal"
          options={[
            { value: 'left', label: 'Links' },
            { value: 'right', label: 'Rechts' },
            { value: 'left-right', label: 'Links & rechts' },
            { value: 'center', label: 'Mitte' },
            { value: 'scale', label: 'Skalieren' },
          ]}
          onChange={(v) => set({ h: v })}
        />
        <Select
          value={c.v}
          title="Vertikal"
          options={[
            { value: 'top', label: 'Oben' },
            { value: 'bottom', label: 'Unten' },
            { value: 'top-bottom', label: 'Oben & unten' },
            { value: 'center', label: 'Mitte' },
            { value: 'scale', label: 'Skalieren' },
          ]}
          onChange={(v) => set({ v: v })}
        />
      </div>
    </Section>
  );
}

// ---------- Component / instance ----------

export function ComponentSection({ nodes }: { nodes: SceneNode[] }) {
  const doc = useEditor((s) => s.doc);
  const single = nodes.length === 1 ? nodes[0] : null;
  if (single?.type === 'frame' && single.isComponent) {
    const count = doc.pages.reduce((s, p) => s + Object.values(p.nodes).filter((n) => n.type === 'frame' && n.instanceOf === single.id).length, 0);
    return (
      <Section title="Komponente">
        <div className="row comp-badge">
          <Icon name="component" size={14} />
          <span className="row-label grow">Hauptkomponente · {count} Instanz{count === 1 ? '' : 'en'}</span>
        </div>
        <button className="wide-btn" onClick={() => A.insertInstance(single.id)}>
          <Icon name="instance" /> Instanz einfügen
        </button>
      </Section>
    );
  }
  if (single?.type === 'frame' && single.instanceOf) return <InstanceSection inst={single} />;
  return (
    <Section
      title="Komponente"
      actions={
        <button className="icon-btn" title="Komponente erstellen (Strg+Alt+K)" onClick={A.createComponentFromSelection} data-testid="comp-create">
          <Icon name="component" size={14} />
        </button>
      }
    >
      <span className="muted small">Strg+Alt+K macht die Auswahl wiederverwendbar.</span>
    </Section>
  );
}

function InstanceSection({ inst }: { inst: FrameNode }) {
  const doc = useEditor((s) => s.doc);
  const main = findMain(doc.pages, inst.instanceOf!);
  const kids = overridableChildren(doc, inst).slice(0, 30);
  const ov = inst.overrides ?? {};
  const setOv = (childId: string, patch: Parameters<typeof setInstanceOverride>[3], key: string) =>
    S().apply('Override', (d) => setInstanceOverride(activePage(d), inst.id, childId, patch), 'ov' + key + inst.id + childId);
  return (
    <Section
      title="Instanz"
      actions={
        <>
          <button className="icon-btn" title="Hauptkomponente zeigen" onClick={() => A.goToMainComponent(inst.id)} disabled={!main}>
            <Icon name="component" size={14} />
          </button>
          <button className="icon-btn" title="Von Hauptkomponente lösen (Strg+Alt+B)" onClick={A.detachSelectedInstances} data-testid="inst-detach">
            <Icon name="detach" size={14} />
          </button>
        </>
      }
    >
      <div className="row comp-badge">
        <Icon name="instance" size={14} />
        <span className="row-label grow">{main ? main.node.name : 'Hauptkomponente fehlt'}</span>
        {Object.keys(ov).length > 0 && (
          <button className="link-btn" title="Alle Overrides zurücksetzen" onClick={() => S().apply('Overrides zurücksetzen', (d) => resetOverrides(activePage(d), inst.id))}>
            Zurücksetzen
          </button>
        )}
      </div>
      {kids.map((k) => {
        const o = ov[k.id] ?? {};
        const visible = o.visible ?? k.visible;
        const fill = o.fill ?? k.fill;
        return (
          <div key={k.id} className={`override-row ${Object.keys(o).length ? 'changed' : ''}`}>
            <button className="icon-btn" title={visible ? 'In dieser Instanz ausblenden' : 'Einblenden'} onClick={() => setOv(k.id, { visible: visible === k.visible ? !k.visible : null }, 'vis')}>
              <Icon name={visible ? 'eye' : 'eyeOff'} size={13} />
            </button>
            {k.type === 'text' ? (
              <input
                className="override-text"
                value={o.text ?? k.text}
                title={k.name}
                onKeyDown={(e) => e.stopPropagation()}
                onChange={(e) => setOv(k.id, { text: e.target.value === k.text ? null : e.target.value }, 'txt')}
              />
            ) : (
              <span className="row-label grow">{k.name}</span>
            )}
            {fill.type === 'solid' && <ColorField value={fill.color} onChange={(c) => setOv(k.id, { fill: { type: 'solid', color: c } }, 'fill')} />}
          </div>
        );
      })}
    </Section>
  );
}

/** Fill shown for an instance: root override, else the main component's fill. */
export function displayFill(doc: ReturnType<typeof S>['doc'], n: SceneNode): Paint {
  if (n.type === 'frame' && n.instanceOf) {
    const m = findMain(doc.pages, n.instanceOf);
    return n.overrides?.[n.instanceOf]?.fill ?? m?.node.fill ?? n.fill;
  }
  return n.fill;
}

/** Writes a fill: instances get a root override, other nodes are updated (unlinking styles). */
export function setFill(ids: string[], p: Paint) {
  S().apply(
    'Füllung',
    (d) => {
      const page = activePage(d);
      for (const id of ids) {
        const n = page.nodes[id];
        if (!n) continue;
        if (n.type === 'frame' && n.instanceOf) setInstanceOverride(page, id, n.instanceOf, { fill: p });
        else updateNode(page, id, { fill: p });
      }
    },
    'fill' + ids.join(','),
  );
}

// ---------- Layout grids ----------

const GRID_DEFAULT: LayoutGrid = { type: 'columns', count: 12, gutter: 20, margin: 40, size: 8, color: 'rgba(255,60,90,0.10)', visible: true };

export function LayoutGridSection({ node }: { node: SceneNode }) {
  const showGrids = useEditor((s) => s.showLayoutGrids);
  if (node.type !== 'frame') return null;
  const grids = node.layoutGrids ?? [];
  const setGrids = (fn: (g: LayoutGrid[]) => LayoutGrid[], key: string) =>
    patchNode(node.id, (n) => {
      n.layoutGrids = fn((n.layoutGrids ?? []).map((g: LayoutGrid) => ({ ...g })));
    }, 'grid' + key, 'Layout-Raster');
  return (
    <Section
      title="Layout-Raster"
      actions={
        <button className="icon-btn" title="Raster hinzufügen" onClick={() => setGrids((g) => [...g, { ...GRID_DEFAULT }], 'add')} data-testid="grid-add">
          <Icon name="plus" size={14} />
        </button>
      }
    >
      {grids.map((g, i) => {
        const upd = (patch: Partial<LayoutGrid>, k: string) => setGrids((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)), k + i);
        return (
          <div key={i} className="grid-row">
            <div className="row">
              <button className="icon-btn" title={g.visible ? 'Ausblenden' : 'Einblenden'} onClick={() => upd({ visible: !g.visible }, 'vis')}>
                <Icon name={g.visible ? 'eye' : 'eyeOff'} size={13} />
              </button>
              <Select
                value={g.type}
                options={[
                  { value: 'columns', label: 'Spalten' },
                  { value: 'rows', label: 'Zeilen' },
                  { value: 'grid', label: 'Gitter' },
                ]}
                onChange={(v) => upd({ type: v }, 'type')}
              />
              <ColorField value={g.color} onChange={(c) => upd({ color: c }, 'col')} />
              <button className="icon-btn" title="Raster entfernen" onClick={() => setGrids((all) => all.filter((_, j) => j !== i), 'rm')}>
                <Icon name="trash" size={13} />
              </button>
            </div>
            {g.type === 'grid' ? (
              <NumberField label="Größe" value={g.size} min={2} onChange={(v) => upd({ size: v }, 'size')} />
            ) : (
              <div className="grid3">
                <NumberField label="Anz." title="Anzahl" value={g.count} min={1} max={48} onChange={(v) => upd({ count: Math.round(v) }, 'count')} />
                <NumberField label="Steg" title="Abstand zwischen Spalten/Zeilen" value={g.gutter} min={0} onChange={(v) => upd({ gutter: v }, 'gut')} />
                <NumberField label="Rand" title="Außenrand" value={g.margin} min={0} onChange={(v) => upd({ margin: v }, 'mar')} />
              </div>
            )}
          </div>
        );
      })}
      {grids.length > 0 && (
        <span className="muted small">
          <kbd>Umschalt+G</kbd> Raster {showGrids ? 'ausblenden' : 'einblenden'}
        </span>
      )}
    </Section>
  );
}

// ---------- Style pickers ----------

export function StylePicker({ kind, nodes }: { kind: 'color' | 'text'; nodes: SceneNode[] }) {
  const doc = useEditor((s) => s.doc);
  const styles = (doc.styles ?? []).filter((s) => s.type === kind);
  const key = kind === 'color' ? 'fillStyleId' : 'textStyleId';
  const linked = nodes.length && nodes.every((n) => n[key] === nodes[0][key]) ? nodes[0][key] : undefined;
  const st = getStyle(doc, linked);
  const canCreate = kind === 'color' ? nodes[0]?.fill.type === 'solid' && !(nodes[0].type === 'frame' && nodes[0].instanceOf) : nodes[0]?.type === 'text';
  return (
    <div className="row style-picker">
      <Icon name="assets" size={13} />
      <select
        className="select"
        value={st?.id ?? ''}
        title={kind === 'color' ? 'Farbstil' : 'Textstil'}
        onChange={(e) => (e.target.value ? A.applyStyleToSelection(e.target.value) : unlink(nodes, kind))}
      >
        <option value="">{kind === 'color' ? 'Kein Farbstil' : 'Kein Textstil'}</option>
        {styles.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {st ? (
        <button className="icon-btn" title="Stil lösen" onClick={() => unlink(nodes, kind)}>
          <Icon name="detach" size={13} />
        </button>
      ) : (
        canCreate && (
          <button className="icon-btn" title={kind === 'color' ? 'Farbstil aus Füllung erstellen' : 'Textstil erstellen'} onClick={() => A.createStyleFromSelection(kind)} data-testid={`style-create-${kind}`}>
            <Icon name="plus" size={13} />
          </button>
        )
      )}
    </div>
  );
}

function unlink(nodes: SceneNode[], kind: 'color' | 'text') {
  const ids = nodes.map((n) => n.id);
  S().apply('Stil lösen', (d) => {
    const p = activePage(d);
    for (const id of ids) {
      const n = p.nodes[id];
      if (!n) continue;
      if (kind === 'color') delete n.fillStyleId;
      else delete n.textStyleId;
    }
  });
}

