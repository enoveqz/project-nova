// NOVA document model (format version 1).
// Every object on a page is a flat record entry; containers (group, frame)
// reference their children by id. All coordinates are absolute page
// coordinates, which keeps hit testing, snapping and AI tools simple.

export const FORMAT_VERSION = 1;

export type NodeType =
  | 'rect'
  | 'ellipse'
  | 'polygon'
  | 'star'
  | 'line'
  | 'path'
  | 'text'
  | 'image'
  | 'group'
  | 'frame';

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'difference'
  | 'exclusion';

export interface GradientStop {
  offset: number; // 0..1
  color: string;
}

export type Paint =
  | { type: 'solid'; color: string }
  | { type: 'linear'; angle: number; stops: GradientStop[] }
  | { type: 'none' };

export interface Shadow {
  x: number;
  y: number;
  blur: number;
  color: string;
}

export interface PathPoint {
  x: number;
  y: number;
  // Optional cubic bezier handles (absolute coordinates).
  in?: { x: number; y: number };
  out?: { x: number; y: number };
}

export interface BaseNode {
  id: string;
  type: NodeType;
  name: string;
  parentId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number; // degrees, around the node centre
  opacity: number; // 0..1
  visible: boolean;
  locked: boolean;
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
  shadow?: Shadow | null;
  blur?: number; // layer blur radius
  blendMode?: BlendMode;
  // Free-form metadata, e.g. { ai: { prompt, model } } for AI-generated nodes.
  meta?: Record<string, unknown>;
  /** Sizing inside an auto-layout parent (fill) or of an auto-layout frame itself (hug). Default fixed. */
  widthMode?: SizingMode;
  heightMode?: SizingMode;
  /** Resizing behaviour inside a frame without auto layout. Default left/top. */
  constraints?: Constraints;
  /** Linked shared colour style (doc.styles) for the fill. */
  fillStyleId?: string;
  /** Linked shared text style (doc.styles). */
  textStyleId?: string;
}

// ---------- Figma-style layout / components / styles ----------

export type SizingMode = 'fixed' | 'hug' | 'fill';
export type LayoutMode = 'none' | 'horizontal' | 'vertical';

export interface AutoLayout {
  mode: LayoutMode;
  gap: number;
  padding: { t: number; r: number; b: number; l: number };
  align: 'start' | 'center' | 'end' | 'space-between';
  crossAlign: 'start' | 'center' | 'end' | 'stretch';
  wrap?: boolean;
}

export type HConstraint = 'left' | 'right' | 'left-right' | 'center' | 'scale';
export type VConstraint = 'top' | 'bottom' | 'top-bottom' | 'center' | 'scale';
export interface Constraints {
  h: HConstraint;
  v: VConstraint;
}

export interface LayoutGrid {
  type: 'columns' | 'rows' | 'grid';
  /** Number of columns/rows (columns/rows) – ignored for 'grid'. */
  count: number;
  gutter: number;
  margin: number;
  /** Cell size for 'grid'. */
  size: number;
  color: string;
  visible: boolean;
}

/** Per-instance override of a main-component child (keyed by the main child's id). */
export interface InstanceOverride {
  text?: string;
  fill?: Paint;
  visible?: boolean;
}

export interface ColorStyle {
  id: string;
  name: string;
  type: 'color';
  color: string;
}
export interface TextStyle {
  id: string;
  name: string;
  type: 'text';
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  letterSpacing: number;
}
export type SharedStyle = ColorStyle | TextStyle;

export interface RectNode extends BaseNode {
  type: 'rect';
  radius: number;
}
export interface EllipseNode extends BaseNode {
  type: 'ellipse';
}
export interface PolygonNode extends BaseNode {
  type: 'polygon';
  sides: number;
}
export interface StarNode extends BaseNode {
  type: 'star';
  points: number;
  innerRatio: number; // 0..1
}
export interface LineNode extends BaseNode {
  type: 'line';
  // Endpoints relative to x/y.
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
export interface PathNode extends BaseNode {
  type: 'path';
  points: PathPoint[];
  closed: boolean;
  /** Additional contours (holes / islands), rendered with the even-odd rule. */
  contours?: { points: PathPoint[]; closed: boolean }[];
}
export interface TextNode extends BaseNode {
  type: 'text';
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  textAlign: 'left' | 'center' | 'right';
  lineHeight: number; // multiplier
  letterSpacing: number; // px
}
export interface ImageNode extends BaseNode {
  type: 'image';
  assetId: string;
  fit: 'fill' | 'contain' | 'cover';
}
export interface GroupNode extends BaseNode {
  type: 'group';
  children: string[];
}
export interface FrameNode extends BaseNode {
  type: 'frame';
  children: string[];
  radius: number;
  clip: boolean;
  /** Auto layout (absent or mode 'none' = free positioning). */
  layout?: AutoLayout;
  layoutGrids?: LayoutGrid[];
  /** This frame is a main component. */
  isComponent?: boolean;
  /** This frame is an instance of the main component with this id (children are resolved at render). */
  instanceOf?: string;
  overrides?: Record<string, InstanceOverride>;
}

export type SceneNode =
  | RectNode
  | EllipseNode
  | PolygonNode
  | StarNode
  | LineNode
  | PathNode
  | TextNode
  | ImageNode
  | GroupNode
  | FrameNode;

export type ContainerNode = GroupNode | FrameNode;

export interface Page {
  id: string;
  name: string;
  background: string;
  nodes: Record<string, SceneNode>;
  rootIds: string[]; // bottom-to-top render order
}

export interface Asset {
  id: string;
  name: string;
  kind: 'image' | 'model';
  mime: string;
  dataUrl: string; // embedded for local-first portability
  width?: number;
  height?: number;
  meta?: Record<string, unknown>;
}

// ---------- 3D ----------

export type Primitive3D = 'box' | 'sphere' | 'cylinder' | 'cone' | 'plane' | 'torus';

export interface Material3D {
  color: string;
  metalness: number;
  roughness: number;
  emissive: string;
  opacity: number;
  wireframe: boolean;
  textureAssetId?: string | null;
  /** Strength of the emissive colour (default: 1 if emissive is not black, else 0). */
  emissiveIntensity?: number;
}

export interface Transform3D {
  position: [number, number, number];
  rotation: [number, number, number]; // radians
  scale: [number, number, number];
}

export interface Object3DBase extends Transform3D {
  id: string;
  name: string;
  visible: boolean;
  material: Material3D;
  castShadow: boolean;
  meta?: Record<string, unknown>;
}

export interface PrimitiveObject3D extends Object3DBase {
  kind: 'primitive';
  primitive: Primitive3D;
}

export interface ExtrudeObject3D extends Object3DBase {
  kind: 'extrude';
  // 2D outline in object units (y up), produced from a 2D node.
  shape: { x: number; y: number }[];
  holes?: { x: number; y: number }[][];
  depth: number;
  bevel: number;
  sourceNodeId?: string;
}

export interface ModelObject3D extends Object3DBase {
  kind: 'model';
  assetId: string; // GLB asset
}

export type Object3D = PrimitiveObject3D | ExtrudeObject3D | ModelObject3D;

export interface Light3D {
  id: string;
  name: string;
  kind: 'ambient' | 'directional' | 'point';
  color: string;
  intensity: number;
  position: [number, number, number];
  castShadow: boolean;
}

export interface Scene3D {
  objects: Record<string, Object3D>;
  order: string[];
  lights: Light3D[];
  background: string;
  camera: { position: [number, number, number]; target: [number, number, number]; fov: number };
  /** Keyframe animation (optional; older files have none). */
  animation?: Animation3D;
}

// ---------- 3D animation ----------

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'step';
export type KeyValue = number | [number, number, number] | string | boolean;

/** A keyframe; its easing applies to the segment towards the next keyframe. */
export interface Keyframe {
  t: number; // seconds
  value: KeyValue;
  easing: Easing;
}

export type AnimProperty =
  | 'position'
  | 'rotation'
  | 'scale'
  | 'color'
  | 'opacity'
  | 'metalness'
  | 'roughness'
  | 'emissive'
  | 'emissiveIntensity'
  | 'visible'
  | 'intensity'
  | 'target'
  | 'fov';

export interface Animation3D {
  duration: number; // seconds
  fps: number;
  loop: boolean;
  /** targetId (object id, light id or "__camera") → property → keyframes sorted by t. */
  tracks: Record<string, Partial<Record<AnimProperty, Keyframe[]>>>;
}

export interface VersionEntry {
  id: string;
  label: string;
  createdAt: string;
}

export interface NovaDocument {
  format: 'nova';
  version: number;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  pages: Page[];
  activePageId: string;
  assets: Record<string, Asset>;
  colorStyles: { id: string; name: string; color: string }[];
  /** Shared colour and text styles (Figma-like). */
  styles: SharedStyle[];
  scene3d: Scene3D;
  history: VersionEntry[];
  meta: Record<string, unknown>;
}
