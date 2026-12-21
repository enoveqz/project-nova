// Status quo awareness: what did the user change by hand since the assistant's
// last answer? Compares two document snapshots (immutable, so the store's
// previous reference is enough) and returns a short, readable list.

import type { NovaDocument, Object3D, Page, Paint, SceneNode } from '../core/types';

const r = (n: number) => Math.round(n * 10) / 10;
const q = (s: string, max = 40) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return `"${t.length > max ? t.slice(0, max) + '…' : t}"`;
};

function paint(p: Paint | undefined): string {
  if (!p) return 'none';
  if (p.type === 'solid') return p.color;
  if (p.type === 'linear') return `Verlauf(${p.stops.map((s) => s.color).join('→')})`;
  return 'none';
}

const label = (n: SceneNode) => `${n.type} ${q(n.name)} (${n.id})`;
const label3d = (o: Object3D) => `3D ${o.kind === 'primitive' ? o.primitive : o.kind} ${q(o.name)} (${o.id})`;

/** Node properties worth reporting, with a formatter each. */
const NODE_PROPS: [string, (v: any) => string][] = [
  ['name', (v) => q(String(v))],
  ['x', (v) => String(r(v))],
  ['y', (v) => String(r(v))],
  ['width', (v) => String(r(v))],
  ['height', (v) => String(r(v))],
  ['rotation', (v) => `${r(v)}°`],
  ['opacity', (v) => String(r(v))],
  ['visible', (v) => (v ? 'sichtbar' : 'versteckt')],
  ['locked', (v) => (v ? 'gesperrt' : 'frei')],
  ['fill', paint],
  ['stroke', paint],
  ['strokeWidth', (v) => String(r(v))],
  ['radius', (v) => String(r(v))],
  ['text', (v) => q(String(v))],
  ['fontSize', (v) => String(r(v))],
  ['fontWeight', (v) => String(v)],
  ['fontFamily', (v) => String(v)],
  ['textAlign', (v) => String(v)],
  ['parentId', (v) => (v ? String(v) : 'Seite')],
];
const IGNORED_NODE_KEYS = new Set(['id', 'type', 'meta', 'children', ...NODE_PROPS.map(([k]) => k)]);

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function nodeChanges(a: SceneNode, b: SceneNode): string[] {
  const out: string[] = [];
  const A = a as any;
  const B = b as any;
  for (const [k, fmt] of NODE_PROPS) {
    if (!(k in A) && !(k in B)) continue;
    if (!same(A[k], B[k])) out.push(`${k} ${A[k] === undefined ? '–' : fmt(A[k])}→${B[k] === undefined ? '–' : fmt(B[k])}`);
  }
  // Anything else (other features added later): name the key only.
  const other = new Set([...Object.keys(A), ...Object.keys(B)].filter((k) => !IGNORED_NODE_KEYS.has(k) && !same(A[k], B[k])));
  if (other.size) out.push(`geändert: ${[...other].slice(0, 4).join(', ')}`);
  return out;
}

const vec = (v: number[]) => v.map(r).join(',');
const DEG = 180 / Math.PI;

function object3dChanges(a: Object3D, b: Object3D): string[] {
  const out: string[] = [];
  if (a.name !== b.name) out.push(`name ${q(a.name)}→${q(b.name)}`);
  if (!same(a.position, b.position)) out.push(`position ${vec(a.position)}→${vec(b.position)}`);
  if (!same(a.rotation, b.rotation)) out.push(`rotation ${vec(a.rotation.map((x) => x * DEG))}°→${vec(b.rotation.map((x) => x * DEG))}°`);
  if (!same(a.scale, b.scale)) out.push(`scale ${vec(a.scale)}→${vec(b.scale)}`);
  if (a.visible !== b.visible) out.push(b.visible ? 'sichtbar' : 'versteckt');
  for (const k of ['color', 'metalness', 'roughness', 'emissive', 'opacity', 'wireframe'] as const) {
    if (!same(a.material?.[k], b.material?.[k])) out.push(`${k} ${String(a.material?.[k])}→${String(b.material?.[k])}`);
  }
  const known = new Set(['id', 'kind', 'name', 'position', 'rotation', 'scale', 'visible', 'material', 'meta']);
  const other = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !known.has(k) && !same((a as any)[k], (b as any)[k]));
  if (other.length) out.push(`geändert: ${other.slice(0, 4).join(', ')}`);
  return out;
}

function pageLines(before: Page, after: Page): string[] {
  const lines: string[] = [];
  if (before.name !== after.name) lines.push(`~ Seite umbenannt: ${q(before.name)}→${q(after.name)}`);
  if (before.background !== after.background) lines.push(`~ Seitenhintergrund ${before.background}→${after.background}`);
  // Document order of the new state keeps the list readable.
  const order = (p: Page) => {
    const ids: string[] = [];
    const walk = (list: string[]) => {
      for (const id of list) {
        const n = p.nodes[id];
        if (!n) continue;
        ids.push(id);
        if ('children' in n) walk(n.children);
      }
    };
    walk(p.rootIds);
    for (const id of Object.keys(p.nodes)) if (!ids.includes(id)) ids.push(id);
    return ids;
  };
  for (const id of order(after)) {
    const a = before.nodes[id];
    const b = after.nodes[id];
    if (!a) lines.push(`+ ${label(b)} bei ${r(b.x)},${r(b.y)} ${r(b.width)}×${r(b.height)}${b.type === 'text' ? ` ${q(b.text)}` : ''}`);
    else if (a !== b) {
      const ch = nodeChanges(a, b);
      if (ch.length) lines.push(`~ ${label(b)}: ${ch.join(', ')}`);
    }
  }
  for (const id of order(before)) if (!after.nodes[id]) lines.push(`- ${label(before.nodes[id])} gelöscht`);
  return lines;
}

function sceneLines(before: NovaDocument['scene3d'], after: NovaDocument['scene3d']): string[] {
  const lines: string[] = [];
  if (before === after) return lines;
  for (const id of after.order) {
    const a = before.objects[id];
    const b = after.objects[id];
    if (!b) continue;
    if (!a) lines.push(`+ ${label3d(b)} bei ${vec(b.position)}`);
    else if (a !== b) {
      const ch = object3dChanges(a, b);
      if (ch.length) lines.push(`~ ${label3d(b)}: ${ch.join(', ')}`);
    }
  }
  for (const id of before.order) if (before.objects[id] && !after.objects[id]) lines.push(`- ${label3d(before.objects[id])} gelöscht`);
  if (!same(before.lights, after.lights)) lines.push('~ 3D-Lichter geändert');
  if (before.background !== after.background) lines.push(`~ 3D-Hintergrund ${before.background}→${after.background}`);
  if (!same(before.camera, after.camera)) lines.push('~ 3D-Kamera bewegt');
  // Other scene features (e.g. animation) added later.
  const known = new Set(['objects', 'order', 'lights', 'background', 'camera']);
  const other = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !known.has(k) && !same((before as any)[k], (after as any)[k]));
  if (other.length) lines.push(`~ 3D geändert: ${other.slice(0, 4).join(', ')}`);
  return lines;
}

/**
 * Lists the changes between two snapshots: nodes on the active page (added,
 * removed, changed props) and 3D objects. Capped at `maxLines`.
 */
export function diffDocuments(before: NovaDocument | null | undefined, after: NovaDocument, maxLines = 25): string[] {
  if (!before || before === after) return [];
  if (before.id !== after.id) return [`Anderes Projekt geöffnet: ${q(after.name)}`];
  const lines: string[] = [];
  const pageAfter = after.pages.find((p) => p.id === after.activePageId);
  const pageBefore = before.pages.find((p) => p.id === after.activePageId);
  if (before.activePageId !== after.activePageId && pageAfter) lines.push(`Seite gewechselt zu ${q(pageAfter.name)}`);
  if (pageAfter && pageBefore && pageAfter !== pageBefore) lines.push(...pageLines(pageBefore, pageAfter));
  else if (pageAfter && !pageBefore) lines.push(`+ neue Seite ${q(pageAfter.name)} mit ${Object.keys(pageAfter.nodes).length} Objekten`);
  lines.push(...sceneLines(before.scene3d, after.scene3d));
  if (lines.length > maxLines) return [...lines.slice(0, maxLines - 1), `… ${lines.length - maxLines + 1} weitere Änderungen`];
  return lines;
}

/** The block added to the user's turn (empty when nothing changed). */
export function userChangesNote(lines: string[]): string {
  if (!lines.length) return '';
  return `ÄNDERUNGEN DES NUTZERS SEIT DEINER LETZTEN ANTWORT:\n${lines.join('\n')}\nDas ist jetzt der Ausgangsstand: Arbeite von hier aus weiter und mache diese Änderungen nie rückgängig.`;
}
