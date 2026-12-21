import { z } from 'zod';
import { sanitizeAnimation } from './animation';
import { createScene3D } from './factory';
import { FORMAT_VERSION, type NovaDocument } from './types';

// Structural validation of .nova files. Node-level fields are checked loosely
// (passthrough) so that newer optional fields don't break older readers.
const nodeSchema = z
  .object({
    id: z.string(),
    type: z.enum(['rect', 'ellipse', 'polygon', 'star', 'line', 'path', 'text', 'image', 'group', 'frame']),
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
  })
  .passthrough();

const pageSchema = z.object({
  id: z.string(),
  name: z.string(),
  background: z.string().default('#111215'),
  nodes: z.record(z.string(), nodeSchema),
  rootIds: z.array(z.string()),
});

const docSchema = z
  .object({
    format: z.literal('nova'),
    version: z.number().int().positive(),
    id: z.string(),
    name: z.string(),
    pages: z.array(pageSchema).min(1),
    activePageId: z.string(),
    assets: z.record(z.string(), z.any()).default({}),
  })
  .passthrough();

export function serializeDocument(doc: NovaDocument): string {
  return JSON.stringify({ ...doc, updatedAt: new Date().toISOString() });
}

export class DocumentError extends Error {}

export function parseDocument(json: string): NovaDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new DocumentError('Die Datei ist kein gültiges JSON.');
  }
  const res = docSchema.safeParse(raw);
  if (!res.success) throw new DocumentError('Keine gültige NOVA-Projektdatei: ' + res.error.issues[0]?.message);
  const doc = migrate(res.data as any);
  // Referential integrity: drop dangling ids rather than crash the renderer.
  for (const p of doc.pages) {
    p.rootIds = p.rootIds.filter((id) => p.nodes[id]);
    for (const n of Object.values(p.nodes) as any[]) {
      if (Array.isArray(n.children)) n.children = n.children.filter((id: string) => p.nodes[id]);
    }
  }
  if (!doc.pages.some((p) => p.id === doc.activePageId)) doc.activePageId = doc.pages[0].id;
  return doc;
}

function migrate(d: any): NovaDocument {
  if (d.version > FORMAT_VERSION) throw new DocumentError(`Datei stammt aus einer neueren NOVA-Version (Format ${d.version}).`);
  d.scene3d ??= createScene3D();
  // Animation is optional (older files have none); drop broken/dangling tracks.
  sanitizeAnimation(d.scene3d);
  d.colorStyles ??= [];
  d.history ??= [];
  d.meta ??= {};
  d.createdAt ??= new Date().toISOString();
  d.updatedAt ??= d.createdAt;
  d.version = FORMAT_VERSION;
  return d as NovaDocument;
}
