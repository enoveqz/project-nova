import { DEFAULT_FONT } from '../core/factory';
import { nodeBounds, selectionBounds } from '../core/geometry';
import { activePage, topLevelOnly, updateNode } from '../core/ops';
import type { BlendMode, Light3D, Object3D, Paint, SceneNode, TextNode } from '../core/types';
import { useEditor } from '../store/editor';
import * as A from './actions';
import { ColorField, NumberField, Section, Select, Slider } from './fields';
import { Icon } from './icons';
import { AutoLayoutSection, ComponentSection, ConstraintsSection, LayoutGridSection, StylePicker, displayFill, setFill } from './FigmaPanels';
import { CAMERA_ID, applyAnimatedEdit, emissiveIntensityOf, valueAt } from '../core/animation';
import type { AnimProperty } from '../core/types';
import { useAnim } from '../store/anim';
import { KeyButton, useInspectorTime } from './KeyButton';

const FONTS = [
  { value: DEFAULT_FONT, label: 'Inter / System' },
  { value: 'Georgia, "Times New Roman", serif', label: 'Georgia (Serif)' },
  { value: '"Playfair Display", Georgia, serif', label: 'Playfair Display' },
  { value: '"Space Grotesk", "Segoe UI", sans-serif', label: 'Space Grotesk' },
  { value: '"JetBrains Mono", "Consolas", monospace', label: 'Monospace' },
  { value: 'Arial, Helvetica, sans-serif', label: 'Arial' },
  { value: '"Helvetica Neue", Helvetica, sans-serif', label: 'Helvetica' },
  { value: '"Courier New", monospace', label: 'Courier' },
];

const BLEND: { value: BlendMode; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'multiply', label: 'Multiplizieren' },
  { value: 'screen', label: 'Negativ multiplizieren' },
  { value: 'overlay', label: 'Ineinanderkopieren' },
  { value: 'darken', label: 'Abdunkeln' },
  { value: 'lighten', label: 'Aufhellen' },
  { value: 'color-dodge', label: 'Farbig abwedeln' },
  { value: 'color-burn', label: 'Farbig nachbelichten' },
  { value: 'difference', label: 'Differenz' },
  { value: 'exclusion', label: 'Ausschluss' },
];

export function RightPanel() {
  const mode = useEditor((s) => s.mode);
  return <aside className="panel right-panel">{mode === '3d' ? <Props3D /> : <Props2D />}</aside>;
}

/** Applies a patch to every selected node as one (mergeable) undo step. */
function patchSelection(patch: Record<string, any> | ((n: SceneNode) => Record<string, any>), key: string) {
  const s = useEditor.getState();
  const ids = s.selection;
  s.apply(
    'Eigenschaft ändern',
    (d) => {
      const p = activePage(d);
      for (const id of ids) if (p.nodes[id]) updateNode(p, id, typeof patch === 'function' ? patch(p.nodes[id]) : patch);
    },
    key + ids.join(','),
  );
}

function common<T>(nodes: SceneNode[], f: (n: SceneNode) => T): T | null {
  if (!nodes.length) return null;
  const v = f(nodes[0]);
  return nodes.every((n) => f(n) === v) ? v : null;
}

function Props2D() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const page = activePage(doc);
  const nodes = selection.map((id) => page.nodes[id]).filter(Boolean);

  if (!nodes.length)
    return (
      <div className="props">
        <Section title="Seite">
          <div className="row">
            <span className="row-label">Hintergrund</span>
            {page.background === '#111215' ? (
              // The default background follows the light/dark theme.
              <button className="ghost small" title="Eigene Farbe festlegen" onClick={() => useEditor.getState().apply('Hintergrund', (d) => { activePage(d).background = document.documentElement.dataset.theme === 'light' ? '#efefef' : '#16171a'; }, 'pagebg')}>
                Automatisch (Design)
              </button>
            ) : (
              <ColorField value={page.background} onChange={(v) => useEditor.getState().apply('Hintergrund', (d) => { activePage(d).background = v; }, 'pagebg')} />
            )}
          </div>
        </Section>
        <Section title="Tastenkürzel">
          <ul className="shortcuts">
            <li><kbd>V</kbd> Auswahl <kbd>F</kbd> Frame <kbd>R</kbd> Rechteck</li>
            <li><kbd>O</kbd> Ellipse <kbd>T</kbd> Text <kbd>P</kbd> Zeichenstift</li>
            <li><kbd>Leertaste</kbd> + Ziehen: Ansicht verschieben</li>
            <li><kbd>Strg</kbd> + Mausrad: Zoomen</li>
            <li><kbd>Umschalt+1</kbd> Alles zeigen</li>
            <li><kbd>Strg+G</kbd> Gruppieren <kbd>Strg+D</kbd> Duplizieren</li>
            <li><kbd>Alt</kbd> + Ziehen: Kopie ziehen</li>
            <li><kbd>Strg+J</kbd> KI-Assistent</li>
            <li><kbd>Umschalt+A</kbd> Auto-Layout <kbd>Strg+Alt+K</kbd> Komponente</li>
            <li><kbd>Umschalt+G</kbd> Layout-Raster ein/aus</li>
          </ul>
        </Section>
      </div>
    );

  const top = topLevelOnly(page, selection);
  const b = selectionBounds(page, top)!;
  const single = nodes.length === 1 ? nodes[0] : null;
  const texts = nodes.filter((n) => n.type === 'text') as TextNode[];
  const hasFill = nodes.some((n) => n.type !== 'line' && n.type !== 'group' && n.type !== 'image');

  const setGeo = (k: 'x' | 'y' | 'width' | 'height', v: number) => {
    if (single) return patchSelection({ [k]: v }, 'geo' + k);
    // Multi-selection: X/Y move the whole selection.
    const s = useEditor.getState();
    s.apply(
      'Position',
      (d) => {
        const p = activePage(d);
        const cur = selectionBounds(p, top)!;
        for (const id of top) {
          const nb = nodeBounds(p, p.nodes[id]);
          if (k === 'x') updateNode(p, id, { x: nb.x + (v - cur.x) });
          if (k === 'y') updateNode(p, id, { y: nb.y + (v - cur.y) });
          if (k === 'width') updateNode(p, id, { x: cur.x + (nb.x - cur.x) * (v / cur.width), width: nb.width * (v / cur.width) });
          if (k === 'height') updateNode(p, id, { y: cur.y + (nb.y - cur.y) * (v / cur.height), height: nb.height * (v / cur.height) });
        }
      },
      'multigeo' + k,
    );
  };

  return (
    <div className="props">
      <div className="props-title">
        {single ? (
          <>
            <span className="type-pill">{typeLabel(single)}</span> {single.name}
          </>
        ) : (
          <>{nodes.length} Objekte ausgewählt</>
        )}
      </div>

      <Section title="Ausrichten">
        <div className="icon-row">
          {(['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'] as const).map((m) => (
            <button key={m} className="icon-btn" title={{ left: 'Links', hcenter: 'Horizontal zentrieren', right: 'Rechts', top: 'Oben', vcenter: 'Vertikal zentrieren', bottom: 'Unten' }[m]} onClick={() => A.align(m)}>
              <Icon name={({ left: 'alignLeft', hcenter: 'alignHC', right: 'alignRight', top: 'alignTop', vcenter: 'alignVC', bottom: 'alignBottom' } as const)[m]} />
            </button>
          ))}
        </div>
        {nodes.length >= 3 && (
          <div className="btn-row small">
            <button onClick={() => A.distribute('x')}>Horizontal verteilen</button>
            <button onClick={() => A.distribute('y')}>Vertikal verteilen</button>
          </div>
        )}
      </Section>

      <Section title="Position & Größe">
        <div className="grid2">
          <NumberField label="X" value={b.x} onChange={(v) => setGeo('x', v)} />
          <NumberField label="Y" value={b.y} onChange={(v) => setGeo('y', v)} />
          <NumberField label="B" title="Breite" value={b.width} min={1} onChange={(v) => setGeo('width', v)} />
          <NumberField label="H" title="Höhe" value={b.height} min={1} onChange={(v) => setGeo('height', v)} />
          {single && single.type !== 'group' && (
            <NumberField label="↻" title="Drehung" value={single.rotation} suffix="°" onChange={(v) => patchSelection({ rotation: v }, 'rot')} />
          )}
          {nodes.some((n) => n.type === 'rect' || n.type === 'frame') && (
            <NumberField label="◜" title="Eckenradius" value={common(nodes, (n) => (n as any).radius ?? 0)} min={0} onChange={(v) => patchSelection((n) => ('radius' in n ? { radius: v } : {}), 'radius')} />
          )}
        </div>
        {single?.type === 'polygon' && <NumberField label="Ecken" value={single.sides} min={3} max={64} onChange={(v) => patchSelection({ sides: Math.round(v) }, 'sides')} />}
        {single?.type === 'star' && (
          <div className="grid2">
            <NumberField label="Zacken" value={single.points} min={3} max={64} onChange={(v) => patchSelection({ points: Math.round(v) }, 'points')} />
            <NumberField label="Innen" value={Math.round(single.innerRatio * 100)} suffix="%" min={5} max={95} onChange={(v) => patchSelection({ innerRatio: v / 100 }, 'inner')} />
          </div>
        )}
        {single?.type === 'frame' && (
          <label className="check-row">
            <input type="checkbox" checked={single.clip} onChange={(e) => patchSelection({ clip: e.target.checked }, 'clip')} /> Inhalt abschneiden
          </label>
        )}
        {single?.type === 'image' && (
          <div className="row">
            <span className="row-label">Einpassen</span>
            <Select value={single.fit} options={[{ value: 'fill', label: 'Strecken' }, { value: 'contain', label: 'Einpassen' }, { value: 'cover', label: 'Füllen' }]} onChange={(v) => patchSelection({ fit: v }, 'fit')} />
          </div>
        )}
      </Section>

      {single && <AutoLayoutSection node={single} />}
      {single && <ConstraintsSection node={single} />}
      <ComponentSection nodes={nodes} />

      <Section title="Ebene">
        <div className="row">
          <Select value={(common(nodes, (n) => n.blendMode ?? 'normal') ?? 'normal') as BlendMode} options={BLEND} onChange={(v) => patchSelection({ blendMode: v }, 'blend')} title="Mischmodus" />
          <NumberField label="Deckkraft" value={common(nodes, (n) => Math.round(n.opacity * 100))} min={0} max={100} suffix="%" onChange={(v) => patchSelection({ opacity: v / 100 }, 'opacity')} />
        </div>
      </Section>

      {texts.length > 0 && <TextProps texts={texts} />}

      {hasFill && (
        <Section title="Füllung">
          <StylePicker kind="color" nodes={nodes} />
          <PaintEditor paint={displayFill(doc, nodes[0])} onChange={(p) => setFill(nodes.map((n) => n.id), p)} allowNone />
        </Section>
      )}

      {single?.type !== 'group' && (
        <Section title="Kontur">
          <PaintEditor paint={nodes[0].stroke} onChange={(p) => patchSelection((n) => ({ stroke: p, strokeWidth: n.strokeWidth || 1 }), 'stroke')} allowNone noGradient />
          {nodes[0].stroke.type !== 'none' && <NumberField label="Stärke" value={common(nodes, (n) => n.strokeWidth)} min={0} step={0.5} onChange={(v) => patchSelection({ strokeWidth: v }, 'sw')} />}
        </Section>
      )}

      <Section
        title="Effekte"
        actions={
          !nodes[0].shadow ? (
            <button className="icon-btn" title="Schatten hinzufügen" onClick={() => patchSelection({ shadow: { x: 0, y: 12, blur: 32, color: 'rgba(0,0,0,0.45)' } }, 'shadowadd')}>
              <Icon name="plus" size={14} />
            </button>
          ) : null
        }
      >
        {nodes[0].shadow && (
          <>
            <div className="row">
              <span className="row-label">Schatten</span>
              <ColorField value={nodes[0].shadow.color} onChange={(c) => patchSelection((n) => ({ shadow: { ...(n.shadow ?? nodes[0].shadow!), color: c } }), 'shc')} />
              <button className="icon-btn" title="Schatten entfernen" onClick={() => patchSelection({ shadow: null }, 'shdel')}>
                <Icon name="trash" size={13} />
              </button>
            </div>
            <div className="grid3">
              <NumberField label="X" value={nodes[0].shadow.x} onChange={(v) => patchSelection((n) => ({ shadow: { ...n.shadow!, x: v } }), 'shx')} />
              <NumberField label="Y" value={nodes[0].shadow.y} onChange={(v) => patchSelection((n) => ({ shadow: { ...n.shadow!, y: v } }), 'shy')} />
              <NumberField label="Blur" value={nodes[0].shadow.blur} min={0} onChange={(v) => patchSelection((n) => ({ shadow: { ...n.shadow!, blur: v } }), 'shb')} />
            </div>
          </>
        )}
        <NumberField label="Ebenen-Weichzeichner" value={common(nodes, (n) => n.blur ?? 0)} min={0} max={200} onChange={(v) => patchSelection({ blur: v }, 'blur')} />
      </Section>

      {single && <LayoutGridSection node={single} />}

      {nodes.length >= 2 && (
        <Section title="Boolesche Operationen">
          <div className="icon-row">
            <button className="icon-btn" title="Vereinigen" onClick={() => A.booleanSelection('union')}><Icon name="union" /></button>
            <button className="icon-btn" title="Subtrahieren" onClick={() => A.booleanSelection('subtract')}><Icon name="subtract" /></button>
            <button className="icon-btn" title="Schnittmenge" onClick={() => A.booleanSelection('intersect')}><Icon name="intersect" /></button>
            <button className="icon-btn" title="Ausschließen" onClick={() => A.booleanSelection('exclude')}><Icon name="exclude" /></button>
          </div>
        </Section>
      )}

      <Section title="2D → 3D">
        <button className="wide-btn" onClick={A.convertSelectionTo3D}>
          <Icon name="extrude" /> In 3D-Objekt extrudieren
        </button>
      </Section>
    </div>
  );
}

function typeLabel(n: SceneNode) {
  if (n.type === 'frame' && n.isComponent) return 'Komponente';
  if (n.type === 'frame' && n.instanceOf) return 'Instanz';
  return { rect: 'Rechteck', ellipse: 'Ellipse', polygon: 'Polygon', star: 'Stern', line: 'Linie', path: 'Pfad', text: 'Text', image: 'Bild', group: 'Gruppe', frame: 'Frame' }[n.type];
}

function TextProps({ texts }: { texts: TextNode[] }) {
  const t = texts[0];
  const patchText = (p: Record<string, any>, key: string) => {
    const s = useEditor.getState();
    const ids = texts.map((x) => x.id);
    s.apply('Typografie', (d) => ids.forEach((id) => updateNode(activePage(d), id, p)), key + ids.join(','));
  };
  const same = <K extends keyof TextNode>(k: K) => (texts.every((x) => x[k] === t[k]) ? t[k] : null);
  return (
    <Section title="Typografie">
      <StylePicker kind="text" nodes={texts} />
      <Select value={(same('fontFamily') as string) ?? t.fontFamily} options={FONTS.some((f) => f.value === t.fontFamily) ? FONTS : [{ value: t.fontFamily, label: t.fontFamily.split(',')[0].replace(/"/g, '') }, ...FONTS]} onChange={(v) => patchText({ fontFamily: v }, 'ff')} />
      <div className="grid2">
        <NumberField label="Größe" value={same('fontSize') as number | null} min={1} onChange={(v) => patchText({ fontSize: v }, 'fs')} />
        <Select
          value={String(same('fontWeight') ?? t.fontWeight) as any}
          options={[100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => ({ value: String(w), label: { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' }[w]! }))}
          onChange={(v) => patchText({ fontWeight: Number(v) }, 'fw')}
        />
        <NumberField label="Zeile" title="Zeilenhöhe" value={same('lineHeight') as number | null} step={0.05} precision={2} min={0.5} onChange={(v) => patchText({ lineHeight: v }, 'lh')} />
        <NumberField label="Abst." title="Zeichenabstand" value={same('letterSpacing') as number | null} step={0.1} onChange={(v) => patchText({ letterSpacing: v }, 'ls')} />
      </div>
      <div className="icon-row">
        {(['left', 'center', 'right'] as const).map((a) => (
          <button key={a} className={`icon-btn ${t.textAlign === a ? 'on' : ''}`} title={{ left: 'Linksbündig', center: 'Zentriert', right: 'Rechtsbündig' }[a]} onClick={() => patchText({ textAlign: a }, 'ta')}>
            <Icon name={({ left: 'alignLeft', center: 'alignHC', right: 'alignRight' } as const)[a]} />
          </button>
        ))}
        <button className={`icon-btn ${t.fontStyle === 'italic' ? 'on' : ''}`} title="Kursiv" onClick={() => patchText({ fontStyle: t.fontStyle === 'italic' ? 'normal' : 'italic' }, 'fst')}>
          <i style={{ fontFamily: 'Georgia, serif' }}>I</i>
        </button>
      </div>
      {texts.length === 1 && (
        <textarea className="text-content" value={t.text} rows={3} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => patchText({ text: e.target.value }, 'txt')} />
      )}
    </Section>
  );
}

function PaintEditor({ paint, onChange, allowNone, noGradient }: { paint: Paint; onChange: (p: Paint) => void; allowNone?: boolean; noGradient?: boolean }) {
  const kind = paint.type;
  const opts = [
    { value: 'solid', label: 'Farbe' },
    ...(noGradient ? [] : [{ value: 'linear', label: 'Linearer Verlauf' }]),
    ...(allowNone ? [{ value: 'none', label: 'Keine' }] : []),
  ] as { value: Paint['type']; label: string }[];
  const switchTo = (t: Paint['type']) => {
    if (t === 'none') onChange({ type: 'none' });
    if (t === 'solid') onChange({ type: 'solid', color: paint.type === 'linear' ? paint.stops[0].color : '#0071e3' });
    if (t === 'linear')
      onChange({ type: 'linear', angle: 135, stops: [{ offset: 0, color: paint.type === 'solid' ? paint.color : '#0071e3' }, { offset: 1, color: '#66adff' }] });
  };
  return (
    <div className="paint-editor">
      <Select value={kind} options={opts} onChange={switchTo} />
      {paint.type === 'solid' && <ColorField value={paint.color} onChange={(c) => onChange({ type: 'solid', color: c })} />}
      {paint.type === 'linear' && (
        <>
          <div className="gradient-preview" style={{ background: `linear-gradient(${paint.angle}deg, ${paint.stops.map((s) => `${s.color} ${s.offset * 100}%`).join(', ')})` }} />
          {paint.stops.map((s, i) => (
            <div key={i} className="row">
              <ColorField value={s.color} onChange={(c) => onChange({ ...paint, stops: paint.stops.map((x, j) => (j === i ? { ...x, color: c } : x)) })} />
              <NumberField label="%" value={Math.round(s.offset * 100)} min={0} max={100} onChange={(v) => onChange({ ...paint, stops: paint.stops.map((x, j) => (j === i ? { ...x, offset: v / 100 } : x)) })} />
              {paint.stops.length > 2 && (
                <button className="icon-btn" title="Farbstopp entfernen" onClick={() => onChange({ ...paint, stops: paint.stops.filter((_, j) => j !== i) })}>
                  <Icon name="trash" size={13} />
                </button>
              )}
            </div>
          ))}
          <div className="row">
            <NumberField label="Winkel" value={paint.angle} suffix="°" onChange={(v) => onChange({ ...paint, angle: v })} />
            <button className="icon-btn" title="Farbstopp hinzufügen" onClick={() => onChange({ ...paint, stops: [...paint.stops, { offset: 0.5, color: '#ffffff' }].sort((a, b) => a.offset - b.offset) })}>
              <Icon name="plus" size={14} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ---------- 3D ----------

const R2D = 180 / Math.PI;

function Props3D() {
  const scene = useEditor((s) => s.doc.scene3d);
  const sel = useEditor((s) => s.selection3d);
  const objs = sel.map((id) => scene.objects[id]).filter(Boolean) as Object3D[];
  const s = useEditor.getState;
  // Animation-aware: animated properties (or all, with Auto-Key) get a keyframe at the playhead.
  const patch = (fn: (o: Object3D) => void, key: string) => {
    const { time, autoKey } = useAnim.getState();
    s().apply('3D-Eigenschaft', (d) => applyAnimatedEdit<Object3D>(d.scene3d, sel, time, autoKey, fn, (sc, id) => sc.objects[id]), key + sel.join(','));
  };
  const t = useInspectorTime();
  const patchLight = (id: string, p: Partial<Light3D>) => {
    const { time, autoKey } = useAnim.getState();
    s().apply('Licht', (d) => applyAnimatedEdit<Light3D>(d.scene3d, [id], time, autoKey, (l) => Object.assign(l, p), (sc, i) => sc.lights.find((l) => l.id === i)), 'light' + id);
  };

  if (!objs.length)
    return (
      <div className="props">
        <Section title="Szene">
          <div className="row">
            <span className="row-label">Hintergrund</span>
            <ColorField value={scene.background} onChange={(v) => s().apply('Hintergrund', (d) => { d.scene3d.background = v; }, 'bg3d')} />
          </div>
        </Section>
        <Section title="Lichter">
          {scene.lights.map((l) => (
            <LightProps
              key={l.id}
              light={{ ...l, intensity: valueAt(scene, l.id, 'intensity', t) as number, color: valueAt(scene, l.id, 'color', t) as string }}
              onChange={(p) => patchLight(l.id, p)}
            />
          ))}
        </Section>
        <Section title="Kamera">
          <div className="row anim-row">
            <span className="row-label grow">Aktuelle Ansicht als Keyframe</span>
            <KeyButton ids={[CAMERA_ID]} props={['position', 'target']} title="Kamera-Position und -Ziel an der aktuellen Zeit speichern" />
          </div>
        </Section>
        <Section title="Steuerung">
          <ul className="shortcuts">
            <li>Linke Maustaste: Drehen · Rechte: Verschieben · Rad: Zoom</li>
            <li><kbd>W</kbd> Bewegen <kbd>E</kbd> Drehen <kbd>R</kbd> Skalieren</li>
            <li><kbd>Entf</kbd> Löschen <kbd>Strg+D</kbd> Duplizieren</li>
            <li><kbd>Leertaste</kbd> Animation abspielen · <kbd>◆</kbd> Keyframe setzen</li>
          </ul>
        </Section>
      </div>
    );

  const o = objs[0];
  // Values shown are the animated values at the playhead.
  const at = <V,>(p: AnimProperty) => valueAt(scene, o.id, p, t) as V;
  const key = (p: AnimProperty) => <KeyButton ids={sel.filter((id) => scene.objects[id])} prop={p} />;
  const vec = (label: string, v: [number, number, number], key: 'position' | 'rotation' | 'scale', mul = 1, step = 0.05) => (
    <div className="vec-row anim-row">
      <span className="row-label">{label}</span>
      {(['X', 'Y', 'Z'] as const).map((ax, i) => (
        <NumberField
          key={ax}
          label={ax}
          value={v[i] * mul}
          step={step}
          precision={2}
          onChange={(val) =>
            patch((x) => {
              const arr = [...x[key]] as [number, number, number];
              arr[i] = val / mul;
              x[key] = arr;
            }, key + i)
          }
        />
      ))}
      <KeyButton ids={sel.filter((id) => scene.objects[id])} prop={key} />
    </div>
  );
  const m = { ...o.material, color: at<string>('color'), metalness: at<number>('metalness'), roughness: at<number>('roughness'), opacity: at<number>('opacity'), emissive: at<string>('emissive') };
  return (
    <div className="props">
      <div className="props-title">
        <span className="type-pill">{o.kind === 'primitive' ? o.primitive : o.kind === 'extrude' ? 'Extrusion' : 'Modell'}</span> {objs.length > 1 ? `${objs.length} Objekte` : o.name}
      </div>
      <Section title="Transformation">
        {vec('Position', at('position'), 'position')}
        {vec('Drehung°', at('rotation'), 'rotation', R2D, 1)}
        {vec('Skalierung', at('scale'), 'scale')}
        <label className="check-row anim-row">
          <input type="checkbox" checked={at<boolean>('visible')} onChange={(e) => patch((x) => { x.visible = e.target.checked; }, 'vis')} /> <span className="grow">Sichtbar</span>
          {key('visible')}
        </label>
      </Section>
      {o.kind === 'extrude' && (
        <Section title="Extrusion">
          <div className="grid2">
            <NumberField label="Tiefe" value={o.depth} step={0.02} precision={2} min={0.01} onChange={(v) => patch((x) => { if (x.kind === 'extrude') x.depth = v; }, 'depth')} />
            <NumberField label="Fase" value={o.bevel} step={0.005} precision={3} min={0} max={0.5} onChange={(v) => patch((x) => { if (x.kind === 'extrude') x.bevel = v; }, 'bevel')} />
          </div>
        </Section>
      )}
      <Section title="Material">
        <div className="row anim-row">
          <span className="row-label">Farbe</span>
          <ColorField value={m.color} onChange={(c) => patch((x) => { x.material.color = c; }, 'mc')} />
          {key('color')}
        </div>
        <div className="anim-row">
          <Slider label="Metallisch" value={m.metalness} min={0} max={1} step={0.01} onChange={(v) => patch((x) => { x.material.metalness = v; }, 'mm')} />
          {key('metalness')}
        </div>
        <div className="anim-row">
          <Slider label="Rauheit" value={m.roughness} min={0} max={1} step={0.01} onChange={(v) => patch((x) => { x.material.roughness = v; }, 'mr')} />
          {key('roughness')}
        </div>
        <div className="anim-row">
          <Slider label="Deckkraft" value={m.opacity} min={0.05} max={1} step={0.01} onChange={(v) => patch((x) => { x.material.opacity = v; }, 'mo')} />
          {key('opacity')}
        </div>
        <div className="row anim-row">
          <span className="row-label">Leuchten</span>
          <ColorField value={m.emissive} onChange={(c) => patch((x) => { x.material.emissive = c; }, 'me')} />
          {key('emissive')}
        </div>
        <div className="anim-row">
          <Slider label="Leuchtstärke" value={at<number>('emissiveIntensity') ?? emissiveIntensityOf(o)} min={0} max={10} step={0.05} onChange={(v) => patch((x) => { x.material.emissiveIntensity = v; }, 'mei')} />
          {key('emissiveIntensity')}
        </div>
        <label className="check-row">
          <input type="checkbox" checked={m.wireframe} onChange={(e) => patch((x) => { x.material.wireframe = e.target.checked; }, 'mw')} /> Drahtgitter
        </label>
        <label className="check-row">
          <input type="checkbox" checked={o.castShadow} onChange={(e) => patch((x) => { x.castShadow = e.target.checked; }, 'cs')} /> Wirft Schatten
        </label>
        <TextureControl objId={o.id} />
      </Section>
    </div>
  );
}

function TextureControl({ objId }: { objId: string }) {
  const doc = useEditor((s) => s.doc);
  const o = doc.scene3d.objects[objId];
  const images = Object.values(doc.assets).filter((a) => a.kind === 'image');
  if (!o) return null;
  return (
    <div className="row">
      <span className="row-label">Textur</span>
      <select
        className="select"
        value={o.material.textureAssetId ?? ''}
        onChange={(e) => useEditor.getState().apply('Textur', (d) => { d.scene3d.objects[objId].material.textureAssetId = e.target.value || null; })}
      >
        <option value="">Keine</option>
        {images.map((a) => (
          <option key={a.id} value={a.id}>{a.name}</option>
        ))}
      </select>
    </div>
  );
}

function LightProps({ light, onChange }: { light: Light3D; onChange: (p: Partial<Light3D>) => void }) {
  return (
    <div className="light-props">
      <div className="row anim-row">
        <Icon name="bulb" size={14} />
        <span className="row-label grow">{light.name}</span>
        <ColorField value={light.color} onChange={(c) => onChange({ color: c })} />
        <KeyButton ids={[light.id]} prop="color" />
      </div>
      <div className="anim-row">
        <Slider label="Intensität" value={light.intensity} min={0} max={light.kind === 'point' ? 40 : 5} step={0.05} onChange={(v) => onChange({ intensity: v })} />
        <KeyButton ids={[light.id]} prop="intensity" />
      </div>
    </div>
  );
}
