// Builds NOVA documents from FigCraft output: one document per design-file page,
// every top-level frame at its original position as an editable frame with vector content.
import { createDocument, createNode, createPage } from './factory';
import { importSvg } from './svgImport';
import type { NovaDocument } from './types';

export interface FigFrameInput {
  name: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  svg: string;
}

const FRAME_TYPES = ['FRAME', 'SECTION', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE'];

/** One NOVA document for one page. Returns how many frames could not be read. */
export function documentFromFigPage(title: string, pageName: string, frames: FigFrameInput[]): { doc: NovaDocument; imported: number; failed: number } {
  const doc = createDocument(title);
  const page = createPage(pageName || 'Seite 1');
  page.background = '#111215'; // = automatic (follows the theme)
  doc.pages = [page];
  doc.activePageId = page.id;
  let imported = 0,
    failed = 0;
  for (const f of frames) {
    let res;
    try {
      res = importSvg(f.svg, f.x, f.y, f.width);
    } catch {
      failed++;
      continue;
    }
    for (const a of res.assets) doc.assets[a.id] = a;
    const isFrame = FRAME_TYPES.includes(f.type);
    const container = createNode(isFrame ? 'frame' : 'group', {
      name: f.name,
      x: f.x,
      y: f.y,
      width: f.width,
      height: f.height,
      ...(isFrame ? { fill: { type: 'none' }, clip: true, radius: 0 } : {}),
      children: [],
    } as any) as any;
    page.nodes[container.id] = container;
    page.rootIds.push(container.id);
    for (const node of res.nodes) {
      page.nodes[node.id] = node;
      if (node.parentId === null) node.parentId = container.id;
    }
    container.children.push(...res.rootIds);
    imported++;
  }
  return { doc, imported, failed };
}
