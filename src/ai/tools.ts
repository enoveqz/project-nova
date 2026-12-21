// Structured, validated tool interface between the LLM and the document.
// The model never executes code: it emits JSON actions that are validated with
// zod and applied through the same document operations the UI uses, inside a
// single undoable transaction.

import { z } from 'zod';
import { DEFAULT_FONT, createNode, createPrimitive, uid } from '../core/factory';
import { nodeBounds } from '../core/geometry';
import {
  activePage,
  add3D,
  addNode,
  alignNodes,
  autoSizeText,
  delete3D,
  deleteNodes,
  extrudeFromNode,
  flatten,
  groupNodes,
  isContainer,
  reorder,
  reparent,
  updateNode,
  readableTextColor,
} from '../core/ops';
import { importSvg } from '../core/svgImport';
import { setAutoLayout } from '../core/autolayout';
import { createComponent, createInstance, detachInstance, detachInstancesOfDeleted, findMain, resetOverrides, setInstanceOverride } from '../core/components';
import { applyStyle, createColorStyle, createTextStyle, getStyle, styleFromNode, updateStyle } from '../core/styles';
import type { AnimProperty, NovaDocument, Paint, SceneNode } from '../core/types';
import { CAMERA_ID, animatableProps, clearAnimation, describeAnimation, ensureAnimation, normalizeValue, setKeyframe, targetKind } from '../core/animation';

const color = z.string().regex(/^(#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\([^)]*\)|hsla?\([^)]*\)|[a-zA-Z]+)$/, 'Ungültige Farbe');
const num = z.number().finite();
const id = z.string().min(1);

const gradient = z.object({
  angle: num.default(90),
  stops: z.array(z.object({ offset: z.number().min(0).max(1), color })).min(2),
});
const fillSpec = z.union([color, z.object({ gradient })]).optional();

function toPaint(f: z.infer<typeof fillSpec> | undefined | null): Paint | undefined {
  if (f === undefined) return undefined;
  if (f === null) return { type: 'none' };
  if (typeof f === 'string') return f === 'none' || f === 'transparent' ? { type: 'none' } : { type: 'solid', color: f };
  return { type: 'linear', angle: f.gradient.angle, stops: f.gradient.stops };
}

const shadow = z.object({ x: num.default(0), y: num.default(8), blur: num.min(0).default(24), color: color.default('rgba(0,0,0,0.35)') });

const common = {
  name: z.string().max(120).optional(),
  x: num,
  y: num,
  parentId: id.optional().describe('Frame oder Gruppe, in die das Objekt eingefügt wird'),
  fill: fillSpec,
  stroke: color.optional(),
  strokeWidth: num.min(0).optional(),
  opacity: z.number().min(0).max(1).optional(),
  rotation: num.optional(),
  shadow: shadow.optional(),
};

const size = { width: num.positive(), height: num.positive() };

const animProp = z.enum(['position', 'rotation', 'scale', 'color', 'opacity', 'metalness', 'roughness', 'emissive', 'emissiveIntensity', 'visible', 'intensity', 'target', 'fov']);
const easing = z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'step']);
const keyValue = z.union([num, z.tuple([num, num, num]), z.boolean(), z.string()]);

export const toolSchemas = {
  create_frame: z.object({ ...common, ...size, radius: num.min(0).optional(), clip: z.boolean().optional() }),
  create_rectangle: z.object({ ...common, ...size, radius: num.min(0).optional() }),
  create_ellipse: z.object({ ...common, ...size }),
  create_polygon: z.object({ ...common, ...size, sides: z.number().int().min(3).max(64).default(6) }),
  create_star: z.object({ ...common, ...size, points: z.number().int().min(3).max(64).default(5), innerRatio: z.number().min(0.05).max(0.95).default(0.45) }),
  create_line: z.object({ name: z.string().optional(), x1: num, y1: num, x2: num, y2: num, stroke: color.optional(), strokeWidth: num.min(0).optional(), parentId: id.optional() }),
  create_text: z.object({
    ...common,
    text: z.string().min(1).max(5000),
    fontSize: num.positive().max(1000).optional(),
    fontWeight: z.number().int().min(100).max(900).optional(),
    fontFamily: z.string().optional(),
    textAlign: z.enum(['left', 'center', 'right']).optional(),
    lineHeight: num.positive().max(5).optional(),
    letterSpacing: num.optional(),
    color: color.optional(),
  }),
  create_svg: z.object({ svg: z.string().min(10).max(200000), x: num, y: num, width: num.positive().optional(), name: z.string().optional(), parentId: id.optional() }),
  update_object: z.object({ id, props: z.record(z.string(), z.any()) }),
  move_object: z.object({ id, x: num, y: num }),
  resize_object: z.object({ id, width: num.positive(), height: num.positive() }),
  delete_objects: z.object({ ids: z.array(id).min(1) }),
  group_objects: z.object({ ids: z.array(id).min(2), name: z.string().optional() }),
  set_color: z.object({ id, fill: fillSpec, stroke: color.optional() }),
  set_typography: z.object({
    id,
    fontSize: num.positive().optional(),
    fontWeight: z.number().int().min(100).max(900).optional(),
    fontFamily: z.string().optional(),
    textAlign: z.enum(['left', 'center', 'right']).optional(),
    lineHeight: num.positive().optional(),
    letterSpacing: num.optional(),
    text: z.string().optional(),
  }),
  align_objects: z.object({ ids: z.array(id).min(1), mode: z.enum(['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom']) }),
  arrange: z.object({ ids: z.array(id).min(1), order: z.enum(['forward', 'backward', 'front', 'back']) }),
  move_into: z.object({ ids: z.array(id).min(1), parentId: id.nullable() }),
  select_objects: z.object({ ids: z.array(id) }),
  create_3d_object: z.object({
    primitive: z.enum(['box', 'sphere', 'cylinder', 'cone', 'plane', 'torus']),
    name: z.string().optional(),
    position: z.tuple([num, num, num]).optional(),
    rotation: z.tuple([num, num, num]).optional().describe('Grad'),
    scale: z.tuple([num, num, num]).optional(),
    color: color.optional(),
    metalness: z.number().min(0).max(1).optional(),
    roughness: z.number().min(0).max(1).optional(),
  }),
  extrude_shape: z.object({ id, depth: num.positive().max(10).default(0.4) }),
  apply_material: z.object({
    id,
    color: color.optional(),
    metalness: z.number().min(0).max(1).optional(),
    roughness: z.number().min(0).max(1).optional(),
    emissive: color.optional(),
    opacity: z.number().min(0).max(1).optional(),
    wireframe: z.boolean().optional(),
  }),
  update_3d_object: z.object({
    id,
    name: z.string().optional(),
    position: z.tuple([num, num, num]).optional(),
    rotation: z.tuple([num, num, num]).optional().describe('Grad'),
    scale: z.tuple([num, num, num]).optional(),
    visible: z.boolean().optional(),
  }),
  delete_3d_objects: z.object({ ids: z.array(id).min(1) }),
  set_page_background: z.object({ color }),
  // ---- Figma features ----
  set_auto_layout: z.object({
    id,
    mode: z.enum(['none', 'horizontal', 'vertical']).default('vertical'),
    gap: num.min(0).optional(),
    padding: z.union([num.min(0), z.array(num.min(0)).min(2).max(4)]).optional().describe('Zahl, [vertikal,horizontal] oder [oben,rechts,unten,links]'),
    align: z.enum(['start', 'center', 'end', 'space-between']).optional(),
    crossAlign: z.enum(['start', 'center', 'end', 'stretch']).optional(),
    wrap: z.boolean().optional(),
    width: z.enum(['fixed', 'hug']).optional(),
    height: z.enum(['fixed', 'hug']).optional(),
  }),
  set_sizing: z.object({ id, width: z.enum(['fixed', 'hug', 'fill']).optional(), height: z.enum(['fixed', 'hug', 'fill']).optional() }),
  create_component: z.object({ id }),
  create_instance: z.object({ componentId: id, x: num.optional(), y: num.optional(), parentId: id.optional(), name: z.string().max(120).optional() }),
  set_instance_override: z.object({
    instanceId: id,
    childId: id.optional().describe('id des Kindes in der Hauptkomponente'),
    text: z.string().max(5000).optional(),
    fill: color.optional(),
    visible: z.boolean().optional(),
    reset: z.boolean().optional(),
  }),
  detach_instance: z.object({ id }),
  set_constraints: z.object({
    id,
    horizontal: z.enum(['left', 'right', 'left-right', 'center', 'scale']).optional(),
    vertical: z.enum(['top', 'bottom', 'top-bottom', 'center', 'scale']).optional(),
  }),
  create_color_style: z.object({ name: z.string().min(1).max(80), color: color.optional(), fromId: id.optional() }),
  create_text_style: z.object({
    name: z.string().min(1).max(80),
    fromId: id.optional(),
    fontFamily: z.string().optional(),
    fontSize: num.positive().max(1000).optional(),
    fontWeight: z.number().int().min(100).max(900).optional(),
    lineHeight: num.positive().max(5).optional(),
    letterSpacing: num.optional(),
  }),
  apply_style: z.object({ styleId: id, ids: z.array(id).min(1) }),
  update_style: z.object({
    styleId: id,
    name: z.string().max(80).optional(),
    color: color.optional(),
    fontFamily: z.string().optional(),
    fontSize: num.positive().max(1000).optional(),
    fontWeight: z.number().int().min(100).max(900).optional(),
    lineHeight: num.positive().max(5).optional(),
    letterSpacing: num.optional(),
  }),
  set_layout_grid: z.object({
    id,
    grids: z.array(
      z.object({
        type: z.enum(['columns', 'rows', 'grid']).default('columns'),
        count: z.number().int().min(1).max(48).default(12),
        gutter: num.min(0).default(20),
        margin: num.min(0).default(0),
        size: num.positive().default(8),
        color: color.optional(),
        visible: z.boolean().default(true),
      }),
    ),
  }),
  // ---------- 3D animation ----------
  add_keyframe: z.object({ id, property: animProp, t: num.min(0).max(600), value: keyValue, easing: easing.optional() }),
  animate: z.object({ id, property: animProp, keyframes: z.array(z.object({ t: num.min(0).max(600), value: keyValue, easing: easing.optional() })).min(1).max(200) }),
  set_animation: z.object({ duration: num.positive().max(600).optional(), fps: z.number().int().min(1).max(120).optional(), loop: z.boolean().optional() }),
  clear_animation: z.object({ id: id.optional(), property: animProp.optional() }),
  play_animation: z.object({}),
} as const;

export type ToolName = keyof typeof toolSchemas;

export const toolDescriptions: Record<ToolName, string> = {
  create_frame: 'Erzeugt einen Frame/Artboard (Container mit Hintergrund, schneidet Inhalte ab). Für Webseiten/App-Screens zuerst einen Frame anlegen.',
  create_rectangle: 'Rechteck (radius für abgerundete Ecken, z. B. Buttons, Karten).',
  create_ellipse: 'Ellipse oder Kreis.',
  create_polygon: 'Regelmäßiges Polygon.',
  create_star: 'Stern.',
  create_line: 'Gerade Linie von (x1,y1) nach (x2,y2).',
  create_text: 'Textobjekt. Breite/Höhe werden automatisch gemessen. color = Textfarbe.',
  create_svg: 'Importiert SVG-Markup als editierbare Vektorobjekte (für Icons, Logos, Illustrationen). width skaliert das SVG.',
  update_object: 'Ändert beliebige Eigenschaften eines Objekts (z. B. {"radius":24,"opacity":0.8,"x":10}). Für fill/stroke lieber set_color.',
  move_object: 'Setzt die Position (x,y = linke obere Ecke).',
  resize_object: 'Setzt die Größe.',
  delete_objects: 'Löscht Objekte.',
  group_objects: 'Gruppiert Objekte.',
  set_color: 'Setzt Füllung (Farbe oder {"gradient":{angle,stops}}) und/oder Konturfarbe.',
  set_typography: 'Ändert Schrift-Eigenschaften oder den Textinhalt eines Textobjekts.',
  align_objects: 'Richtet Objekte aus (bei einem Objekt relativ zum übergeordneten Frame).',
  arrange: 'Ändert die Ebenenreihenfolge.',
  move_into: 'Verschiebt Objekte in einen Frame/eine Gruppe (parentId) oder auf die Seite (null).',
  select_objects: 'Wählt Objekte aus, damit der Nutzer sie sieht.',
  create_3d_object: 'Fügt der 3D-Szene einen Grundkörper hinzu (Einheiten: Meter, y nach oben, Boden bei y=0).',
  extrude_shape: 'Wandelt eine 2D-Form (Rechteck, Ellipse, Polygon, Stern, Pfad) in ein extrudiertes 3D-Objekt um.',
  apply_material: 'Ändert das Material eines 3D-Objekts.',
  update_3d_object: 'Ändert Position/Rotation (Grad)/Skalierung eines 3D-Objekts.',
  delete_3d_objects: 'Löscht 3D-Objekte.',
  set_page_background: 'Setzt die Hintergrundfarbe der Leinwand.',
  set_auto_layout: 'Auto-Layout für einen Frame (Richtung, gap, padding, Ausrichtung; width/height "hug" = passt sich dem Inhalt an). Kinder werden automatisch angeordnet. mode "none" entfernt es.',
  set_sizing: 'Größenverhalten eines Objekts: fixed, hug (Inhalt) oder fill (füllt Auto-Layout-Eltern).',
  create_component: 'Macht einen Frame/eine Gruppe zur Hauptkomponente (wiederverwendbar).',
  create_instance: 'Fügt eine Instanz einer Hauptkomponente ein. Änderungen an der Hauptkomponente wirken auf alle Instanzen.',
  set_instance_override: 'Überschreibt Text, Füllfarbe oder Sichtbarkeit eines Kindes (childId aus der Hauptkomponente) in einer Instanz. reset=true entfernt alle Overrides.',
  detach_instance: 'Löst eine Instanz von der Hauptkomponente (wird normaler Frame).',
  set_constraints: 'Constraints eines Kindes in einem Frame ohne Auto-Layout (Verhalten beim Skalieren des Frames).',
  create_color_style: 'Legt einen geteilten Farbstil an (color oder fromId = Füllung eines Objekts).',
  create_text_style: 'Legt einen geteilten Textstil an (Werte oder fromId = Textobjekt).',
  apply_style: 'Verknüpft Objekte mit einem Farb- oder Textstil.',
  update_style: 'Ändert einen Stil; alle verknüpften Objekte werden aktualisiert.',
  set_layout_grid: 'Setzt Layout-Raster eines Frames (Spalten/Zeilen/Gitter). Leere Liste entfernt sie.',
  add_keyframe: '3D-Keyframe setzen. id = 3D-Objekt, Licht-id oder "camera". t in s; rotation in Grad; Farbe als #hex. Easing gilt bis zum nächsten Key.',
  animate: 'Mehrere Keyframes einer Eigenschaft auf einmal (z. B. Position 0s→2s). Camera: position/target/fov; Licht: intensity/color/position.',
  set_animation: 'Setzt Dauer (s), FPS und Schleife der 3D-Animation.',
  clear_animation: 'Löscht Keyframes: alle, eines Objekts (id) oder einer Eigenschaft (id+property).',
  play_animation: 'Spielt die 3D-Animation ab.',
};

/** Side effects outside the document (registered by the UI). */
export const toolHooks: { playAnimation?: () => void } = {};

export interface Action {
  tool: string;
  args?: Record<string, unknown>;
  ref?: string;
}

export interface ActionResult {
  tool: string;
  ok: boolean;
  id?: string;
  ref?: string;
  message: string;
  /** Output the model must read (MCP tools); triggers another agent round. */
  output?: string;
}

export interface ExecutionOutcome {
  results: ActionResult[];
  createdIds: string[];
  created3dIds: string[];
  select?: string[];
}

/** Replaces "$ref" strings (and arrays of them) with ids created earlier in the batch. */
function resolveRefs(value: unknown, refs: Map<string, string>): unknown {
  if (typeof value === 'string' && value.startsWith('$')) return refs.get(value.slice(1)) ?? value;
  if (Array.isArray(value)) return value.map((v) => resolveRefs(v, refs));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveRefs(v, refs)]));
  return value;
}

const DEG = Math.PI / 180;
const ALLOWED_UPDATE_KEYS = new Set([
  'name', 'x', 'y', 'width', 'height', 'rotation', 'opacity', 'visible', 'locked', 'strokeWidth', 'radius', 'sides', 'points',
  'innerRatio', 'text', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'textAlign', 'lineHeight', 'letterSpacing',
  'blur', 'blendMode', 'clip', 'fit', 'shadow', 'fill', 'stroke', 'widthMode', 'heightMode',
]);

/**
 * Runs actions against a mutable (immer draft) document. Each action is
 * validated individually; invalid ones are reported and skipped.
 */
export function executeActions(doc: NovaDocument, actions: Action[], meta: Record<string, unknown> = {}): ExecutionOutcome {
  const page = activePage(doc);
  const refs = new Map<string, string>();
  const out: ExecutionOutcome = { results: [], createdIds: [], created3dIds: [] };

  const needNode = (nid: string): SceneNode => {
    const n = page.nodes[nid];
    if (!n) throw new Error(`Objekt "${nid}" existiert nicht auf dieser Seite`);
    return n;
  };
  const parentOk = (pid?: string) => {
    if (!pid) return null;
    const p = page.nodes[pid];
    if (!isContainer(p)) throw new Error(`parentId "${pid}" ist kein Frame/keine Gruppe`);
    return pid;
  };
  const tag = (n: SceneNode) => {
    n.meta = { ...(n.meta ?? {}), ai: { ...meta, at: new Date().toISOString() } };
    return n;
  };
  const place = (n: SceneNode, pid?: string) => {
    addNode(page, tag(n), parentOk(pid));
    out.createdIds.push(n.id);
    return n.id;
  };

  for (const raw of actions) {
    const name = raw?.tool as ToolName;
    const schema = toolSchemas[name];
    if (!schema) {
      out.results.push({ tool: String(raw?.tool), ok: false, message: `Unbekanntes Werkzeug "${raw?.tool}"` });
      continue;
    }
    const parsed = schema.safeParse(resolveRefs(raw.args ?? {}, refs));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      out.results.push({ tool: name, ok: false, ref: raw.ref, message: `Ungültige Parameter: ${issue.path.join('.') || '(args)'} – ${issue.message}` });
      continue;
    }
    const a: any = parsed.data;
    try {
      let createdId: string | undefined;
      let message = 'ok';
      const shapeProps = () => ({
        name: a.name,
        x: a.x,
        y: a.y,
        width: a.width,
        height: a.height,
        fill: toPaint(a.fill),
        stroke: a.stroke ? { type: 'solid', color: a.stroke } : undefined,
        strokeWidth: a.strokeWidth,
        opacity: a.opacity,
        rotation: a.rotation,
        shadow: a.shadow ?? null,
      });
      const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
      switch (name) {
        case 'create_frame':
          createdId = place(createNode('frame', clean({ ...shapeProps(), radius: a.radius, clip: a.clip })), a.parentId);
          break;
        case 'create_rectangle':
          createdId = place(createNode('rect', clean({ ...shapeProps(), radius: a.radius })), a.parentId);
          break;
        case 'create_ellipse':
          createdId = place(createNode('ellipse', clean(shapeProps())), a.parentId);
          break;
        case 'create_polygon':
          createdId = place(createNode('polygon', clean({ ...shapeProps(), sides: a.sides })), a.parentId);
          break;
        case 'create_star':
          createdId = place(createNode('star', clean({ ...shapeProps(), points: a.points, innerRatio: a.innerRatio })), a.parentId);
          break;
        case 'create_line': {
          const x = Math.min(a.x1, a.x2);
          const y = Math.min(a.y1, a.y2);
          createdId = place(
            createNode(
              'line',
              clean({
                name: a.name,
                x,
                y,
                width: Math.max(1, Math.abs(a.x2 - a.x1)),
                height: Math.max(1, Math.abs(a.y2 - a.y1)),
                x1: a.x1 - x,
                y1: a.y1 - y,
                x2: a.x2 - x,
                y2: a.y2 - y,
                stroke: a.stroke ? { type: 'solid', color: a.stroke } : undefined,
                strokeWidth: a.strokeWidth,
              }),
            ),
            a.parentId,
          );
          break;
        }
        case 'create_text': {
          const n = createNode(
            'text',
            clean({
              ...shapeProps(),
              width: undefined,
              height: undefined,
              fill: a.color ? { type: 'solid', color: a.color } : toPaint(a.fill) ?? { type: 'solid', color: readableTextColor(page, parentOk(a.parentId)) },
              text: a.text,
              fontSize: a.fontSize,
              fontWeight: a.fontWeight,
              fontFamily: a.fontFamily,
              textAlign: a.textAlign,
              lineHeight: a.lineHeight,
              letterSpacing: a.letterSpacing,
            }),
          );
          autoSizeText(n);
          createdId = place(n, a.parentId);
          break;
        }
        case 'create_svg': {
          const res = importSvg(a.svg, a.x, a.y, a.width);
          if (!res.nodes.length) throw new Error('SVG enthielt keine unterstützten Elemente');
          for (const asset of res.assets) doc.assets[asset.id] = asset;
          for (const n of res.nodes) {
            tag(n);
            page.nodes[n.id] = n;
          }
          const pid = parentOk(a.parentId);
          let rootIds = res.rootIds;
          for (const rid of rootIds) {
            page.nodes[rid].parentId = pid;
            (pid ? (page.nodes[pid] as any).children : page.rootIds).push(rid);
          }
          if (rootIds.length > 1) {
            const gid = groupNodes(page, rootIds, a.name ?? 'SVG');
            if (gid) rootIds = [gid];
          } else if (a.name) page.nodes[rootIds[0]].name = a.name;
          createdId = rootIds[0];
          out.createdIds.push(createdId);
          message = `${res.nodes.length} Vektorobjekte importiert`;
          break;
        }
        case 'update_object': {
          needNode(a.id);
          const patch: Record<string, unknown> = {};
          const rejected: string[] = [];
          for (const [k, v] of Object.entries(a.props as Record<string, unknown>)) {
            if (!ALLOWED_UPDATE_KEYS.has(k)) {
              rejected.push(k);
              continue;
            }
            if (k === 'fill' || k === 'stroke') {
              const p = typeof v === 'object' && v && 'type' in (v as any) ? (v as Paint) : toPaint(v as any);
              if (p) patch[k] = p;
            } else patch[k] = v;
          }
          updateNode(page, a.id, patch);
          message = rejected.length ? `aktualisiert; ignoriert: ${rejected.join(', ')}` : 'aktualisiert';
          break;
        }
        case 'move_object':
          needNode(a.id);
          updateNode(page, a.id, { x: a.x, y: a.y });
          break;
        case 'resize_object':
          needNode(a.id);
          updateNode(page, a.id, { width: a.width, height: a.height });
          break;
        case 'delete_objects':
          a.ids.forEach(needNode);
          detachInstancesOfDeleted(doc, page, a.ids);
          deleteNodes(page, a.ids);
          message = `${a.ids.length} gelöscht`;
          break;
        case 'group_objects':
          a.ids.forEach(needNode);
          createdId = groupNodes(page, a.ids, a.name) ?? undefined;
          break;
        case 'set_color': {
          const n = needNode(a.id);
          const patch: Record<string, unknown> = {};
          if (a.fill !== undefined) patch.fill = toPaint(a.fill);
          if (a.stroke) {
            patch.stroke = { type: 'solid', color: a.stroke };
            if (!n.strokeWidth) patch.strokeWidth = 1;
          }
          updateNode(page, a.id, patch);
          break;
        }
        case 'set_typography': {
          const n = needNode(a.id);
          if (n.type !== 'text') throw new Error(`"${a.id}" ist kein Textobjekt`);
          const { id: _ignored, ...rest } = a;
          updateNode(page, a.id, clean(rest));
          break;
        }
        case 'align_objects':
          a.ids.forEach(needNode);
          alignNodes(page, a.ids, a.mode);
          break;
        case 'arrange':
          a.ids.forEach(needNode);
          reorder(page, a.ids, a.order);
          break;
        case 'move_into':
          a.ids.forEach(needNode);
          reparent(page, a.ids, a.parentId ? parentOk(a.parentId) : null);
          break;
        case 'select_objects':
          out.select = a.ids.filter((i: string) => page.nodes[i]);
          break;
        case 'create_3d_object': {
          const o = createPrimitive(a.primitive, clean({ name: a.name, position: a.position, scale: a.scale }) as any);
          if (a.rotation) o.rotation = a.rotation.map((r: number) => r * DEG) as any;
          if (a.color) o.material.color = a.color;
          if (a.metalness !== undefined) o.material.metalness = a.metalness;
          if (a.roughness !== undefined) o.material.roughness = a.roughness;
          o.meta = { ai: meta };
          add3D(doc, o);
          createdId = o.id;
          out.created3dIds.push(o.id);
          break;
        }
        case 'extrude_shape': {
          const n = needNode(a.id);
          const o = extrudeFromNode(n, a.depth);
          if (!o) throw new Error(`"${n.name}" lässt sich nicht extrudieren`);
          add3D(doc, o);
          createdId = o.id;
          out.created3dIds.push(o.id);
          break;
        }
        case 'apply_material': {
          const o = doc.scene3d.objects[a.id];
          if (!o) throw new Error(`3D-Objekt "${a.id}" existiert nicht`);
          const { id: _i, ...m } = a;
          Object.assign(o.material, clean(m));
          break;
        }
        case 'update_3d_object': {
          const o = doc.scene3d.objects[a.id];
          if (!o) throw new Error(`3D-Objekt "${a.id}" existiert nicht`);
          if (a.position) o.position = a.position;
          if (a.rotation) o.rotation = a.rotation.map((r: number) => r * DEG) as any;
          if (a.scale) o.scale = a.scale;
          if (a.name) o.name = a.name;
          if (a.visible !== undefined) o.visible = a.visible;
          break;
        }
        case 'delete_3d_objects':
          delete3D(doc, a.ids);
          break;
        case 'set_page_background':
          page.background = a.color;
          break;
        case 'set_auto_layout': {
          const n = needNode(a.id);
          if (n.type !== 'frame') throw new Error(`"${a.id}" ist kein Frame`);
          const pad = a.padding === undefined ? undefined : typeof a.padding === 'number' ? [a.padding] : a.padding;
          const padding = pad
            ? pad.length === 1
              ? { t: pad[0], r: pad[0], b: pad[0], l: pad[0] }
              : pad.length === 2
                ? { t: pad[0], r: pad[1], b: pad[0], l: pad[1] }
                : pad.length === 3
                  ? { t: pad[0], r: pad[1], b: pad[2], l: pad[1] }
                  : { t: pad[0], r: pad[1], b: pad[2], l: pad[3] }
            : undefined;
          if (a.width) n.widthMode = a.width;
          if (a.height) n.heightMode = a.height;
          setAutoLayout(page, a.id, clean({ mode: a.mode, gap: a.gap, padding, align: a.align, crossAlign: a.crossAlign, wrap: a.wrap }) as any);
          break;
        }
        case 'set_sizing': {
          const n = needNode(a.id);
          if (a.width) n.widthMode = a.width;
          if (a.height) n.heightMode = a.height;
          if (n.type === 'text' && a.width === 'hug') autoSizeText(n);
          break;
        }
        case 'create_component':
          needNode(a.id);
          createdId = createComponent(page, a.id);
          break;
        case 'create_instance': {
          const pid = parentOk(a.parentId);
          createdId = createInstance(doc, page, a.componentId, a.x !== undefined && a.y !== undefined ? { x: a.x, y: a.y } : undefined, pid);
          if (a.name) page.nodes[createdId].name = a.name;
          tag(page.nodes[createdId]);
          out.createdIds.push(createdId);
          break;
        }
        case 'set_instance_override': {
          const inst = needNode(a.instanceId);
          if (inst.type !== 'frame' || !inst.instanceOf) throw new Error(`"${a.instanceId}" ist keine Instanz`);
          if (a.reset) resetOverrides(page, a.instanceId);
          if (a.childId) {
            const m = findMain(doc.pages, inst.instanceOf);
            if (!m || !m.page.nodes[a.childId]) throw new Error(`"${a.childId}" ist kein Kind der Hauptkomponente`);
            setInstanceOverride(page, a.instanceId, a.childId, clean({ text: a.text, fill: a.fill ? toPaint(a.fill) : undefined, visible: a.visible }) as any);
          }
          break;
        }
        case 'detach_instance':
          needNode(a.id);
          detachInstance(doc, page, a.id);
          break;
        case 'set_constraints': {
          const n = needNode(a.id);
          const cur = n.constraints ?? { h: 'left', v: 'top' };
          n.constraints = { h: a.horizontal ?? cur.h, v: a.vertical ?? cur.v };
          break;
        }
        case 'create_color_style':
          if (a.fromId) {
            needNode(a.fromId);
            createdId = styleFromNode(doc, page, a.fromId, 'color', a.name);
          } else {
            if (!a.color) throw new Error('color oder fromId angeben');
            createdId = createColorStyle(doc, a.name, a.color);
          }
          break;
        case 'create_text_style':
          if (a.fromId) {
            needNode(a.fromId);
            createdId = styleFromNode(doc, page, a.fromId, 'text', a.name);
          } else
            createdId = createTextStyle(doc, a.name, {
              fontFamily: a.fontFamily ?? DEFAULT_FONT,
              fontSize: a.fontSize ?? 16,
              fontWeight: a.fontWeight ?? 400,
              lineHeight: a.lineHeight ?? 1.3,
              letterSpacing: a.letterSpacing ?? 0,
            });
          break;
        case 'apply_style':
          a.ids.forEach(needNode);
          message = `${applyStyle(doc, page, a.ids, a.styleId)} verknüpft`;
          break;
        case 'update_style': {
          if (!getStyle(doc, a.styleId)) throw new Error(`Stil "${a.styleId}" existiert nicht`);
          const { styleId: _s, ...patch } = a;
          updateStyle(doc, a.styleId, clean(patch));
          break;
        }
        case 'set_layout_grid': {
          const n = needNode(a.id);
          if (n.type !== 'frame') throw new Error(`"${a.id}" ist kein Frame`);
          n.layoutGrids = a.grids.map((g: any) => ({ ...g, color: g.color ?? (g.type === 'grid' ? 'rgba(255,60,90,0.12)' : 'rgba(255,60,90,0.10)') }));
          break;
        }
        case 'add_keyframe':
        case 'animate': {
          const tid = animTarget(doc, a.id, a.property);
          const keys = name === 'add_keyframe' ? [{ t: a.t, value: a.value, easing: a.easing }] : a.keyframes;
          for (const kf of keys) setKeyframe(doc.scene3d, tid, a.property, kf.t, animValue(a.property, kf.value), kf.easing);
          message = `${keys.length} Keyframe(s) für ${a.property}`;
          break;
        }
        case 'set_animation': {
          const anim = ensureAnimation(doc.scene3d);
          if (a.duration !== undefined) anim.duration = a.duration;
          if (a.fps !== undefined) anim.fps = a.fps;
          if (a.loop !== undefined) anim.loop = a.loop;
          break;
        }
        case 'clear_animation':
          clearAnimation(doc.scene3d, a.id ? (a.id === 'camera' ? CAMERA_ID : a.id) : undefined, a.property);
          break;
        case 'play_animation': {
          const play = toolHooks.playAnimation;
          if (play) setTimeout(play, 0);
          break;
        }
      }
      if (createdId && raw.ref) refs.set(raw.ref, createdId);
      out.results.push({ tool: name, ok: true, id: createdId, ref: raw.ref, message });
    } catch (e: any) {
      out.results.push({ tool: name, ok: false, ref: raw.ref, message: e?.message ?? String(e) });
    }
  }
  return out;
}

function animTarget(doc: NovaDocument, rawId: string, prop: AnimProperty): string {
  const tid = rawId === 'camera' ? CAMERA_ID : rawId;
  if (!targetKind(doc.scene3d, tid)) throw new Error(`3D-Objekt/Licht "${rawId}" existiert nicht`);
  if (!animatableProps(doc.scene3d, tid).includes(prop)) throw new Error(`"${prop}" ist für "${rawId}" nicht animierbar (${animatableProps(doc.scene3d, tid).join(', ')})`);
  return tid;
}

function animValue(prop: AnimProperty, raw: unknown) {
  // Rotation comes in degrees from the model.
  const v = prop === 'rotation' && Array.isArray(raw) ? raw.map((x) => (typeof x === 'number' ? x * DEG : x)) : raw;
  const n = normalizeValue(prop, v);
  if (n === null) throw new Error(`Ungültiger Wert für ${prop}: ${JSON.stringify(raw)}`);
  return n;
}

// ---------- Context for the model ----------

const r = (n: number) => Math.round(n * 10) / 10;

function paintStr(p: Paint) {
  return p.type === 'solid' ? p.color : p.type === 'linear' ? `gradient(${p.stops.map((s) => s.color).join('→')})` : 'none';
}

/** Compact textual description of the page, selection and 3D scene. */
export function describeContext(doc: NovaDocument, selection: string[], visible?: { x: number; y: number; width: number; height: number }, limit = 160): string {
  const page = activePage(doc);
  const nodes = flatten(page);
  const lines: string[] = [];
  lines.push(`Seite: "${page.name}" (Hintergrund ${page.background}), ${nodes.length} Objekte.`);
  if (visible) lines.push(`Sichtbarer Bereich: x=${r(visible.x)} y=${r(visible.y)} w=${r(visible.width)} h=${r(visible.height)}`);
  lines.push(`Auswahl: ${selection.length ? selection.join(', ') : '(nichts)'}`);
  lines.push('Objekte (id | typ | name | parent | x,y,w,h | füllung | extra):');
  for (const n of nodes.slice(0, limit)) {
    const b = n.type === 'group' ? nodeBounds(page, n) : n;
    let extra = '';
    if (n.type === 'text') extra = `"${n.text.slice(0, 60).replace(/\n/g, '⏎')}" ${n.fontSize}px/${n.fontWeight}`;
    if (n.type === 'rect' || n.type === 'frame') extra = n.radius ? `radius ${n.radius}` : '';
    extra += figmaInfo(doc, page, n);
    if (!n.visible) extra += ' (versteckt)';
    if (n.locked) extra += ' (gesperrt)';
    if (selection.includes(n.id)) extra += ' [AUSGEWÄHLT]';
    lines.push(`${n.id} | ${n.type} | ${n.name} | ${n.parentId ?? '-'} | ${r(b.x)},${r(b.y)},${r(b.width)},${r(b.height)} | ${paintStr(n.fill)} | ${extra}`.trim());
  }
  if (nodes.length > limit) lines.push(`… ${nodes.length - limit} weitere Objekte ausgelassen`);
  if (doc.styles?.length)
    lines.push(
      'Stile: ' +
        doc.styles
          .slice(0, 40)
          .map((st) => `${st.id} "${st.name}" ${st.type === 'color' ? st.color : `Text ${st.fontSize}/${st.fontWeight}`}`)
          .join(' | '),
    );
  const objs = doc.scene3d.order.map((i) => doc.scene3d.objects[i]).filter(Boolean);
  if (objs.length) {
    lines.push('3D-Objekte (id | art | name | position | farbe):');
    for (const o of objs) lines.push(`${o.id} | ${o.kind === 'primitive' ? o.primitive : o.kind} | ${o.name} | ${o.position.map(r).join(',')} | ${o.material.color}`);
  }
  if (objs.length) lines.push(`Lichter: ${doc.scene3d.lights.map((l) => `${l.id}(${l.kind})`).join(', ')}; Kamera-id: camera`);
  const anim = describeAnimation(doc.scene3d);
  if (anim) lines.push(anim);
  return lines.join('\n');
}

/** Compact auto layout / component / style info for one node. */
function figmaInfo(doc: NovaDocument, page: ReturnType<typeof activePage>, n: SceneNode): string {
  const parts: string[] = [];
  if (n.type === 'frame') {
    const l = n.layout;
    if (l && l.mode !== 'none') {
      const p = l.padding;
      parts.push(`AL ${l.mode === 'horizontal' ? 'h' : 'v'} gap${l.gap} pad${p.t},${p.r},${p.b},${p.l} ${l.align}/${l.crossAlign}${l.wrap ? ' wrap' : ''}`);
    }
    if (n.isComponent) parts.push('Komponente');
    if (n.instanceOf) {
      const ov = Object.keys(n.overrides ?? {}).length;
      parts.push(`Instanz von ${n.instanceOf}${ov ? ` (${ov} Overrides)` : ''}${findMain(doc.pages, n.instanceOf) ? '' : ' (Hauptkomponente fehlt)'}`);
    }
    if (n.layoutGrids?.length) parts.push(`Raster ${n.layoutGrids.map((g) => (g.type === 'grid' ? `grid${g.size}` : `${g.count}${g.type === 'columns' ? 'col' : 'row'}`)).join('+')}`);
  }
  const sz = [n.widthMode && n.widthMode !== 'fixed' ? `W:${n.widthMode}` : '', n.heightMode && n.heightMode !== 'fixed' ? `H:${n.heightMode}` : ''].filter(Boolean).join(' ');
  if (sz) parts.push(sz);
  const parent = n.parentId ? page.nodes[n.parentId] : null;
  if (n.constraints && parent?.type === 'frame' && !(n.constraints.h === 'left' && n.constraints.v === 'top')) parts.push(`C:${n.constraints.h}/${n.constraints.v}`);
  if (n.fillStyleId) parts.push(`farbstil ${n.fillStyleId}`);
  if (n.textStyleId) parts.push(`textstil ${n.textStyleId}`);
  return parts.length ? ' ' + parts.join(' · ') : '';
}

export function toolCatalog(): string {
  return (Object.keys(toolSchemas) as ToolName[])
    .map((k) => {
      const js = z.toJSONSchema(toolSchemas[k], { io: 'input', unrepresentable: 'any' }) as any;
      const props = Object.entries(js.properties ?? {})
        .map(([p, s]: [string, any]) => `${p}${(js.required ?? []).includes(p) ? '' : '?'}: ${schemaType(s)}`)
        .join(', ');
      return `- ${k}(${props}) — ${toolDescriptions[k]}`;
    })
    .join('\n');
}

function schemaType(s: any): string {
  if (!s) return 'any';
  if (s.enum) return s.enum.map((e: string) => JSON.stringify(e)).join('|');
  if (s.anyOf) return s.anyOf.map(schemaType).join(' | ');
  if (s.type === 'array') return s.prefixItems ? `[${s.prefixItems.map(schemaType).join(',')}]` : `${schemaType(s.items)}[]`;
  if (s.type === 'object') return s.properties ? `{${Object.keys(s.properties).join(',')}}` : 'object';
  if (s.type === 'integer') return 'int';
  return s.type ?? 'any';
}

export const newRef = () => uid('ref');
