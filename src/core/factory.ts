import { nanoid } from 'nanoid';
import {
  FORMAT_VERSION,
  type BaseNode,
  type Light3D,
  type Material3D,
  type NodeType,
  type NovaDocument,
  type Object3D,
  type Page,
  type Primitive3D,
  type SceneNode,
  type Scene3D,
} from './types';

export const uid = (prefix = 'n') => `${prefix}_${nanoid(10)}`;

export const DEFAULT_FONT = 'Inter, "Segoe UI", system-ui, sans-serif';

const TYPE_LABEL: Record<NodeType, string> = {
  rect: 'Rechteck',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  star: 'Stern',
  line: 'Linie',
  path: 'Pfad',
  text: 'Text',
  image: 'Bild',
  group: 'Gruppe',
  frame: 'Frame',
};

export function labelFor(type: NodeType) {
  return TYPE_LABEL[type];
}

function base(type: NodeType, p: Partial<BaseNode>): BaseNode {
  return {
    id: p.id ?? uid(),
    type,
    name: p.name ?? TYPE_LABEL[type],
    parentId: p.parentId ?? null,
    x: p.x ?? 0,
    y: p.y ?? 0,
    width: p.width ?? 100,
    height: p.height ?? 100,
    rotation: p.rotation ?? 0,
    opacity: p.opacity ?? 1,
    visible: p.visible ?? true,
    locked: p.locked ?? false,
    fill: p.fill ?? { type: 'solid', color: '#0071e3' },
    stroke: p.stroke ?? { type: 'none' },
    strokeWidth: p.strokeWidth ?? 1,
    shadow: p.shadow ?? null,
    blur: p.blur ?? 0,
    blendMode: p.blendMode ?? 'normal',
    meta: p.meta,
    ...(p.widthMode ? { widthMode: p.widthMode } : {}),
    ...(p.heightMode ? { heightMode: p.heightMode } : {}),
    ...(p.constraints ? { constraints: p.constraints } : {}),
    ...(p.fillStyleId ? { fillStyleId: p.fillStyleId } : {}),
    ...(p.textStyleId ? { textStyleId: p.textStyleId } : {}),
  };
}

/** Creates a node with sensible defaults for its type. Extra props override. */
export function createNode(type: NodeType, props: Record<string, any> = {}): SceneNode {
  const b = base(type, props);
  switch (type) {
    case 'rect':
      return { ...b, type, radius: props.radius ?? 0 } as SceneNode;
    case 'ellipse':
      return { ...b, type } as SceneNode;
    case 'polygon':
      return { ...b, type, sides: props.sides ?? 6 } as SceneNode;
    case 'star':
      return { ...b, type, points: props.points ?? 5, innerRatio: props.innerRatio ?? 0.45 } as SceneNode;
    case 'line':
      return {
        ...b,
        type,
        fill: { type: 'none' },
        stroke: props.stroke ?? { type: 'solid', color: '#e8e8f0' },
        strokeWidth: props.strokeWidth ?? 2,
        x1: props.x1 ?? 0,
        y1: props.y1 ?? 0,
        x2: props.x2 ?? b.width,
        y2: props.y2 ?? b.height,
      } as SceneNode;
    case 'path':
      return {
        ...b,
        type,
        fill: props.fill ?? { type: 'none' },
        stroke: props.stroke ?? { type: 'solid', color: '#e8e8f0' },
        strokeWidth: props.strokeWidth ?? 2,
        points: props.points ?? [],
        closed: props.closed ?? false,
        ...(props.contours?.length ? { contours: props.contours } : {}),
      } as SceneNode;
    case 'text':
      return {
        ...b,
        type,
        fill: props.fill ?? { type: 'solid', color: '#f4f4f8' },
        text: props.text ?? 'Text',
        fontFamily: props.fontFamily ?? DEFAULT_FONT,
        fontSize: props.fontSize ?? 32,
        fontWeight: props.fontWeight ?? 500,
        fontStyle: props.fontStyle ?? 'normal',
        textAlign: props.textAlign ?? 'left',
        lineHeight: props.lineHeight ?? 1.2,
        letterSpacing: props.letterSpacing ?? 0,
      } as SceneNode;
    case 'image':
      return { ...b, type, fill: { type: 'none' }, assetId: props.assetId ?? '', fit: props.fit ?? 'fill' } as SceneNode;
    case 'group':
      return { ...b, type, fill: { type: 'none' }, children: props.children ?? [] } as SceneNode;
    case 'frame':
      return {
        ...b,
        type,
        fill: props.fill ?? { type: 'solid', color: '#ffffff' },
        children: props.children ?? [],
        radius: props.radius ?? 0,
        clip: props.clip ?? true,
        ...(props.layout ? { layout: props.layout } : {}),
        ...(props.layoutGrids ? { layoutGrids: props.layoutGrids } : {}),
        ...(props.isComponent ? { isComponent: true } : {}),
        ...(props.instanceOf ? { instanceOf: props.instanceOf, overrides: props.overrides ?? {} } : {}),
      } as SceneNode;
  }
}

export function createPage(name = 'Seite 1'): Page {
  return { id: uid('page'), name, background: '#111215', nodes: {}, rootIds: [] };
}

export function defaultMaterial(color = '#e6e8ee'): Material3D {
  return { color, metalness: 0.1, roughness: 0.45, emissive: '#000000', opacity: 1, wireframe: false, textureAssetId: null };
}

export function createPrimitive(primitive: Primitive3D, props: Partial<Object3D> = {}): Object3D {
  const names: Record<Primitive3D, string> = {
    box: 'Würfel',
    sphere: 'Kugel',
    cylinder: 'Zylinder',
    cone: 'Kegel',
    plane: 'Ebene',
    torus: 'Torus',
  };
  return {
    id: props.id ?? uid('o3'),
    name: props.name ?? names[primitive],
    kind: 'primitive',
    primitive,
    position: props.position ?? [0, primitive === 'plane' ? 0 : 0.5, 0],
    rotation: props.rotation ?? (primitive === 'plane' ? [-Math.PI / 2, 0, 0] : [0, 0, 0]),
    scale: props.scale ?? [1, 1, 1],
    visible: props.visible ?? true,
    material: props.material ?? defaultMaterial(),
    castShadow: props.castShadow ?? true,
    meta: props.meta,
  };
}

export function defaultLights(): Light3D[] {
  return [
    { id: uid('l'), name: 'Umgebungslicht', kind: 'ambient', color: '#ffffff', intensity: 0.45, position: [0, 0, 0], castShadow: false },
    { id: uid('l'), name: 'Hauptlicht', kind: 'directional', color: '#ffffff', intensity: 1.6, position: [5, 8, 4], castShadow: true },
    { id: uid('l'), name: 'Akzentlicht', kind: 'point', color: '#9cc8ff', intensity: 6, position: [-4, 3, -3], castShadow: false },
  ];
}

export function createScene3D(): Scene3D {
  return {
    objects: {},
    order: [],
    lights: defaultLights(),
    background: '#0f1013',
    camera: { position: [4, 3.2, 5], target: [0, 0.5, 0], fov: 45 },
  };
}

export function createDocument(name = 'Unbenanntes Projekt'): NovaDocument {
  const page = createPage();
  const now = new Date().toISOString();
  return {
    format: 'nova',
    version: FORMAT_VERSION,
    id: uid('doc'),
    name,
    createdAt: now,
    updatedAt: now,
    pages: [page],
    activePageId: page.id,
    assets: {},
    colorStyles: [],
    styles: [],
    scene3d: createScene3D(),
    history: [],
    meta: {},
  };
}
