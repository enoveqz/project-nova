// Keyframe animation for the 3D scene. Pure functions without React/three.js:
// sampling, easing, scene evaluation and keyframe editing helpers that operate
// on (immer-draft or plain) Scene3D objects.

import type { AnimProperty, Animation3D, Easing, Keyframe, KeyValue, Light3D, Object3D, Scene3D } from './types';

export const CAMERA_ID = '__camera';
export const EASINGS: Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'step'];
export const EASING_LABELS: Record<Easing, string> = {
  linear: 'Linear',
  easeIn: 'Ease-in',
  easeOut: 'Ease-out',
  easeInOut: 'Ease-in-out',
  step: 'Stufe (konstant)',
};

export const OBJECT_PROPS: AnimProperty[] = ['position', 'rotation', 'scale', 'color', 'opacity', 'metalness', 'roughness', 'emissive', 'emissiveIntensity', 'visible'];
export const LIGHT_PROPS: AnimProperty[] = ['intensity', 'color', 'position'];
export const CAMERA_PROPS: AnimProperty[] = ['position', 'target', 'fov'];

export const PROP_LABELS: Record<AnimProperty, string> = {
  position: 'Position',
  rotation: 'Drehung',
  scale: 'Skalierung',
  color: 'Farbe',
  opacity: 'Deckkraft',
  metalness: 'Metallisch',
  roughness: 'Rauheit',
  emissive: 'Leuchtfarbe',
  emissiveIntensity: 'Leuchtstärke',
  visible: 'Sichtbar',
  intensity: 'Intensität',
  target: 'Ziel',
  fov: 'Brennweite (FOV)',
};

export type PropKind = 'vec3' | 'number' | 'color' | 'boolean';
export const PROP_KIND: Record<AnimProperty, PropKind> = {
  position: 'vec3',
  rotation: 'vec3',
  scale: 'vec3',
  target: 'vec3',
  color: 'color',
  emissive: 'color',
  opacity: 'number',
  metalness: 'number',
  roughness: 'number',
  emissiveIntensity: 'number',
  intensity: 'number',
  fov: 'number',
  visible: 'boolean',
};

export type Overrides = Record<string, Partial<Record<AnimProperty, KeyValue>>>;

export function defaultAnimation(): Animation3D {
  return { duration: 5, fps: 30, loop: true, tracks: {} };
}

// ---------- Easing ----------

export function ease(e: Easing, u: number): number {
  const x = Math.min(1, Math.max(0, u));
  switch (e) {
    case 'easeIn':
      return x * x * x;
    case 'easeOut':
      return 1 - (1 - x) ** 3;
    case 'easeInOut':
      return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
    case 'step':
      return x >= 1 ? 1 : 0;
    default:
      return x;
  }
}

// ---------- Colour ----------

/** Parses #rgb, #rgba, #rrggbb, #rrggbbaa and rgb()/rgba() into 0..255 channels. */
export function parseColor(c: string): [number, number, number] | null {
  const s = c.trim();
  let m = s.match(/^#([0-9a-f]{3,4})$/i);
  if (m) return [0, 1, 2].map((i) => parseInt(m![1][i] + m![1][i], 16)) as [number, number, number];
  m = s.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)) as [number, number, number];
  m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (m) return [m[1], m[2], m[3]].map((v) => Math.min(255, Math.max(0, Number(v)))) as [number, number, number];
  return null;
}

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (v: number) => {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, c)) * 255);
};
const hex2 = (n: number) => n.toString(16).padStart(2, '0');

/** Interpolates two colours in linear RGB; returns #rrggbb (or a/b if unparseable). */
export function lerpColor(a: string, b: string, u: number): string {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return u < 1 ? a : b;
  return '#' + [0, 1, 2].map((i) => hex2(toSrgb(toLinear(ca[i]) + (toLinear(cb[i]) - toLinear(ca[i])) * u))).join('');
}

// ---------- Sampling ----------

const isVec3 = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number');

export function lerpValue(a: KeyValue, b: KeyValue, u: number): KeyValue {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * u;
  // Vectors (incl. Euler rotations) interpolate per axis.
  if (isVec3(a) && isVec3(b)) return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  if (typeof a === 'string' && typeof b === 'string') return lerpColor(a, b, u);
  // Booleans and mismatched types step.
  return u >= 1 ? b : a;
}

/** Index of the last keyframe with k.t <= t (or -1). Keyframes must be sorted. */
function segmentIndex(track: Keyframe[], t: number) {
  let lo = 0;
  let hi = track.length - 1;
  let res = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (track[mid].t <= t) {
      res = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return res;
}

/** Samples a keyframe track at time t (clamped before the first / after the last key). */
export function sample(track: Keyframe[] | undefined, t: number): KeyValue | undefined {
  if (!track || !track.length) return undefined;
  if (t <= track[0].t) return track[0].value;
  const last = track[track.length - 1];
  if (t >= last.t) return last.value;
  const i = segmentIndex(track, t);
  const k0 = track[i];
  const k1 = track[i + 1];
  const span = k1.t - k0.t;
  if (span <= 0 || k0.easing === 'step') return k0.value;
  return lerpValue(k0.value, k1.value, ease(k0.easing, (t - k0.t) / span));
}

// ---------- Targets ----------

export type TargetKind = 'object' | 'light' | 'camera';

export function targetKind(scene: Scene3D, id: string): TargetKind | null {
  if (id === CAMERA_ID) return 'camera';
  if (scene.objects[id]) return 'object';
  if (scene.lights.some((l) => l.id === id)) return 'light';
  return null;
}

export function animatableProps(scene: Scene3D, id: string): AnimProperty[] {
  const k = targetKind(scene, id);
  return k === 'object' ? OBJECT_PROPS : k === 'light' ? LIGHT_PROPS : k === 'camera' ? CAMERA_PROPS : [];
}

export function targetName(scene: Scene3D, id: string): string {
  if (id === CAMERA_ID) return 'Kamera';
  return scene.objects[id]?.name ?? scene.lights.find((l) => l.id === id)?.name ?? id;
}

const copy = (v: KeyValue): KeyValue => (Array.isArray(v) ? ([...v] as [number, number, number]) : v);

/** Default emissive intensity (matches the renderer). */
export const emissiveIntensityOf = (o: Object3D) => o.material.emissiveIntensity ?? (o.material.emissive === '#000000' ? 0 : 1);

/** Reads the static (non-animated) value of a property. */
export function getBaseValue(scene: Scene3D, id: string, prop: AnimProperty): KeyValue | undefined {
  if (id === CAMERA_ID) {
    const c = scene.camera;
    if (prop === 'position') return copy(c.position);
    if (prop === 'target') return copy(c.target);
    if (prop === 'fov') return c.fov;
    return undefined;
  }
  const o = scene.objects[id];
  if (o) {
    switch (prop) {
      case 'position':
      case 'rotation':
      case 'scale':
        return copy(o[prop]);
      case 'visible':
        return o.visible;
      case 'color':
      case 'emissive':
      case 'opacity':
      case 'metalness':
      case 'roughness':
        return o.material[prop];
      case 'emissiveIntensity':
        return emissiveIntensityOf(o);
      default:
        return undefined;
    }
  }
  const l = scene.lights.find((x) => x.id === id);
  if (l) {
    if (prop === 'intensity') return l.intensity;
    if (prop === 'color') return l.color;
    if (prop === 'position') return copy(l.position);
  }
  return undefined;
}

/** Writes the static value of a property (value must already be normalised). */
export function setBaseValue(scene: Scene3D, id: string, prop: AnimProperty, value: KeyValue) {
  const v = copy(value) as any;
  if (id === CAMERA_ID) {
    if (prop === 'position' || prop === 'target') scene.camera[prop] = v;
    if (prop === 'fov') scene.camera.fov = v;
    return;
  }
  const o = scene.objects[id];
  if (o) {
    if (prop === 'position' || prop === 'rotation' || prop === 'scale') o[prop] = v;
    else if (prop === 'visible') o.visible = v;
    else if (prop === 'color' || prop === 'emissive' || prop === 'opacity' || prop === 'metalness' || prop === 'roughness') (o.material as any)[prop] = v;
    else if (prop === 'emissiveIntensity') o.material.emissiveIntensity = v;
    return;
  }
  const l: Light3D | undefined = scene.lights.find((x) => x.id === id);
  if (l) {
    if (prop === 'intensity') l.intensity = v;
    if (prop === 'color') l.color = v;
    if (prop === 'position') l.position = v;
  }
}

/** Validates/clamps a value for a property; returns null if it doesn't fit. */
export function normalizeValue(prop: AnimProperty, value: unknown): KeyValue | null {
  switch (PROP_KIND[prop]) {
    case 'vec3':
      if (isVec3(value) && value.every(Number.isFinite)) return [value[0], value[1], value[2]];
      return null;
    case 'color':
      return typeof value === 'string' && value.trim() ? value.trim() : null;
    case 'boolean':
      return typeof value === 'boolean' ? value : null;
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      if (prop === 'opacity' || prop === 'metalness' || prop === 'roughness') return Math.min(1, Math.max(0, value));
      if (prop === 'fov') return Math.min(170, Math.max(1, value));
      return Math.max(0, value);
    }
  }
}

// ---------- Evaluation ----------

/** Evaluates all tracks of existing targets at time t. */
export function evaluateScene(scene: Scene3D, t: number): Overrides {
  const out: Overrides = {};
  const tracks = scene.animation?.tracks;
  if (!tracks) return out;
  for (const id of Object.keys(tracks)) {
    if (!targetKind(scene, id)) continue;
    const props = tracks[id]!;
    for (const p of Object.keys(props) as AnimProperty[]) {
      const v = sample(props[p], t);
      if (v === undefined) continue;
      (out[id] ??= {})[p] = v;
    }
  }
  return out;
}

/** Current (animated, else static) value of one property. */
export function valueAt(scene: Scene3D, id: string, prop: AnimProperty, t: number): KeyValue | undefined {
  const v = sample(scene.animation?.tracks[id]?.[prop], t);
  return v !== undefined ? v : getBaseValue(scene, id, prop);
}

export function isAnimated(scene: Scene3D, id: string, prop?: AnimProperty): boolean {
  const tr = scene.animation?.tracks[id];
  if (!tr) return false;
  if (prop) return !!tr[prop]?.length;
  return Object.values(tr).some((k) => k && k.length);
}

/** Ids of targets that have at least one keyframe and still exist. */
export function animatedTargets(scene: Scene3D): string[] {
  const tracks = scene.animation?.tracks ?? {};
  return Object.keys(tracks).filter((id) => targetKind(scene, id) && isAnimated(scene, id));
}

// ---------- Editing (mutates the given scene, e.g. an immer draft) ----------

export const TIME_EPS = 1e-4;

export function ensureAnimation(scene: Scene3D): Animation3D {
  return (scene.animation ??= defaultAnimation());
}

/** Rounds t to the nearest frame. */
export function snapTime(t: number, fps: number) {
  return fps > 0 ? Math.round(t * fps) / fps : t;
}

/** Adds or replaces a keyframe (same time within TIME_EPS); keeps the track sorted. */
export function setKeyframe(scene: Scene3D, id: string, prop: AnimProperty, t: number, value: KeyValue, easing?: Easing) {
  const anim = ensureAnimation(scene);
  const time = Math.max(0, t);
  if (time > anim.duration) anim.duration = Math.ceil(time * 100) / 100;
  const tr = (anim.tracks[id] ??= {});
  const keys = (tr[prop] ??= []);
  const existing = keys.find((k) => Math.abs(k.t - time) < TIME_EPS);
  if (existing) {
    existing.value = copy(value);
    if (easing) existing.easing = easing;
    return;
  }
  keys.push({ t: time, value: copy(value), easing: easing ?? 'easeInOut' });
  keys.sort((a, b) => a.t - b.t);
}

export interface KeyRef {
  id: string;
  prop: AnimProperty;
  t: number;
}

export const sameKey = (a: KeyRef, b: KeyRef) => a.id === b.id && a.prop === b.prop && Math.abs(a.t - b.t) < TIME_EPS;

export function findKeyframe(scene: Scene3D, ref: KeyRef): Keyframe | undefined {
  return scene.animation?.tracks[ref.id]?.[ref.prop]?.find((k) => Math.abs(k.t - ref.t) < TIME_EPS);
}

function cleanupTrack(anim: Animation3D, id: string, prop: AnimProperty) {
  const tr = anim.tracks[id];
  if (!tr) return;
  if (tr[prop] && !tr[prop]!.length) delete tr[prop];
  if (!Object.keys(tr).length) delete anim.tracks[id];
}

export function removeKeyframes(scene: Scene3D, refs: KeyRef[]) {
  const anim = scene.animation;
  if (!anim) return;
  for (const r of refs) {
    const keys = anim.tracks[r.id]?.[r.prop];
    if (!keys) continue;
    const i = keys.findIndex((k) => Math.abs(k.t - r.t) < TIME_EPS);
    if (i >= 0) keys.splice(i, 1);
    cleanupTrack(anim, r.id, r.prop);
  }
}

/** Shifts keyframes in time (clamped to [0, duration], snapped to frames); returns the new refs. */
export function moveKeyframes(scene: Scene3D, refs: KeyRef[], dt: number): KeyRef[] {
  const anim = scene.animation;
  if (!anim || !refs.length) return refs;
  const moved: { ref: KeyRef; key: Keyframe }[] = [];
  for (const r of refs) {
    const keys = anim.tracks[r.id]?.[r.prop];
    const i = keys?.findIndex((k) => Math.abs(k.t - r.t) < TIME_EPS) ?? -1;
    if (!keys || i < 0) continue;
    moved.push({ ref: r, key: keys.splice(i, 1)[0] });
  }
  const out: KeyRef[] = [];
  for (const { ref, key } of moved) {
    const t = Math.min(anim.duration, Math.max(0, snapTime(key.t + dt, anim.fps)));
    const keys = (anim.tracks[ref.id] ??= {})[ref.prop] ?? (anim.tracks[ref.id]![ref.prop] = []);
    const clash = keys.findIndex((k) => Math.abs(k.t - t) < TIME_EPS);
    if (clash >= 0) keys.splice(clash, 1);
    keys.push({ ...key, t });
    keys.sort((a, b) => a.t - b.t);
    out.push({ id: ref.id, prop: ref.prop, t });
  }
  for (const { ref } of moved) cleanupTrack(anim, ref.id, ref.prop);
  return out;
}

export function setKeyframeEasing(scene: Scene3D, refs: KeyRef[], easing: Easing) {
  for (const r of refs) {
    const k = findKeyframe(scene, r);
    if (k) k.easing = easing;
  }
}

/** Removes all animation, all tracks of one target, or one property track. */
export function clearAnimation(scene: Scene3D, id?: string, prop?: AnimProperty) {
  const anim = scene.animation;
  if (!anim) return;
  if (!id) {
    anim.tracks = {};
    return;
  }
  if (!prop) {
    delete anim.tracks[id];
    return;
  }
  if (anim.tracks[id]) {
    delete anim.tracks[id]![prop];
    cleanupTrack(anim, id, prop);
  }
}

/** Drops tracks of deleted targets, invalid keyframes and sorts tracks (used when loading). */
export function sanitizeAnimation(scene: Scene3D) {
  const a = scene.animation as any;
  if (!a) return;
  if (typeof a !== 'object' || !scene.objects || !Array.isArray(scene.lights)) {
    delete scene.animation;
    return;
  }
  a.duration = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 5;
  a.fps = Number.isFinite(a.fps) && a.fps > 0 ? Math.min(240, a.fps) : 30;
  a.loop = a.loop !== false;
  const tracks = a.tracks && typeof a.tracks === 'object' ? a.tracks : {};
  a.tracks = {};
  for (const id of Object.keys(tracks)) {
    if (!targetKind(scene, id)) continue;
    const allowed = animatableProps(scene, id);
    for (const p of Object.keys(tracks[id] ?? {}) as AnimProperty[]) {
      if (!allowed.includes(p) || !Array.isArray(tracks[id][p])) continue;
      const keys: Keyframe[] = tracks[id][p]
        .filter((k: any) => k && Number.isFinite(k.t) && normalizeValue(p, k.value) !== null)
        .map((k: any) => ({ t: Math.max(0, k.t), value: normalizeValue(p, k.value)!, easing: EASINGS.includes(k.easing) ? k.easing : 'linear' }))
        .sort((x: Keyframe, y: Keyframe) => x.t - y.t);
      if (keys.length) (a.tracks[id] ??= {})[p] = keys;
    }
  }
}

const sameValue = (a: KeyValue | undefined, b: KeyValue | undefined) =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-9) : a === b;

/**
 * Runs an inspector/gizmo edit on targets with animation awareness:
 * animated properties are first set to their value at time t so the edit
 * starts from what the user sees. A changed property gets a keyframe at t if
 * it is already animated (After-Effects style) or autoKey is on; otherwise
 * the static value changes. Unchanged animated properties keep their static value.
 */
export function applyAnimatedEdit<T>(scene: Scene3D, ids: string[], t: number, autoKey: boolean, fn: (target: T, id: string) => void, get: (scene: Scene3D, id: string) => T | undefined) {
  for (const id of ids) {
    const target = get(scene, id);
    if (target === undefined) continue;
    const props = animatableProps(scene, id);
    const base = new Map<AnimProperty, KeyValue | undefined>();
    const before = new Map<AnimProperty, KeyValue | undefined>();
    for (const p of props) {
      const b = getBaseValue(scene, id, p);
      base.set(p, b === undefined ? b : copy(b));
      if (isAnimated(scene, id, p)) {
        const v = sample(scene.animation!.tracks[id]![p], t)!;
        setBaseValue(scene, id, p, v);
        before.set(p, v);
      } else before.set(p, b);
    }
    fn(target, id);
    for (const p of props) {
      const now = getBaseValue(scene, id, p);
      const animated = isAnimated(scene, id, p);
      const changed = !sameValue(now, before.get(p));
      if (changed && now !== undefined && (animated || autoKey)) setKeyframe(scene, id, p, t, now);
      if (animated) {
        const b = base.get(p);
        if (b !== undefined && !sameValue(getBaseValue(scene, id, p), b)) setBaseValue(scene, id, p, b);
      }
    }
  }
}

/** Compact German summary for the AI context, or '' if nothing is animated. */
export function describeAnimation(scene: Scene3D): string {
  const a = scene.animation;
  const ids = animatedTargets(scene);
  if (!a || !ids.length) return '';
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const parts = ids.slice(0, 30).map((id) => {
    const tr = a.tracks[id]!;
    const props = (Object.keys(tr) as AnimProperty[]).map((p) => `${p}×${tr[p]!.length}`).join(' ');
    return `${id === CAMERA_ID ? 'camera' : id} (${props})`;
  });
  return `Animation: ${r2(a.duration)}s @${a.fps}fps${a.loop ? ', Schleife' : ''}; animiert: ${parts.join('; ')}${ids.length > 30 ? ` … +${ids.length - 30}` : ''}`;
}
