import { renderToStaticMarkup } from 'react-dom/server';
import { nodeBounds, selectionBounds, type Rect } from '../core/geometry';
import { flatten } from '../core/ops';
import type { NovaDocument, Page } from '../core/types';
import { PageContent, NodeView } from './NodeView';

export interface ExportOptions {
  /** Export only these node ids (e.g. a frame). Defaults to the whole page. */
  ids?: string[];
  padding?: number;
  background?: string | null;
}

export function exportBounds(page: Page, ids?: string[], padding = 0): Rect {
  const b = ids?.length
    ? selectionBounds(page, ids)
    : flatten(page).length
      ? selectionBounds(page, page.rootIds)
      : null;
  const r = b ?? { x: 0, y: 0, width: 800, height: 600 };
  return { x: r.x - padding, y: r.y - padding, width: r.width + padding * 2, height: r.height + padding * 2 };
}

export function pageToSvg(doc: NovaDocument, page: Page, opts: ExportOptions = {}): { svg: string; width: number; height: number } {
  const pad = opts.padding ?? (opts.ids?.length ? 0 : 40);
  const b = exportBounds(page, opts.ids, pad);
  const bg = opts.background === undefined ? (opts.ids?.length ? null : page.background) : opts.background;
  const ctx = { page, assets: doc.assets, interactive: false, pages: doc.pages };
  const body = renderToStaticMarkup(
    <svg
      xmlns="http://www.w3.org/2000/svg"
      xmlnsXlink="http://www.w3.org/1999/xlink"
      width={Math.ceil(b.width)}
      height={Math.ceil(b.height)}
      viewBox={`${b.x} ${b.y} ${b.width} ${b.height}`}
    >
      {bg && <rect x={b.x} y={b.y} width={b.width} height={b.height} fill={bg} />}
      {opts.ids?.length ? opts.ids.map((id) => <NodeView key={id} id={id} node={page.nodes[id]} ctx={ctx} />) : <PageContent page={page} assets={doc.assets} interactive={false} pages={doc.pages} />}
    </svg>,
  );
  return { svg: `<?xml version="1.0" encoding="UTF-8"?>\n${body}`, width: Math.ceil(b.width), height: Math.ceil(b.height) };
}

/** Rasterises SVG markup to a PNG/JPEG data URL using an offscreen canvas. */
export function svgToRaster(svg: string, width: number, height: number, mime: 'image/png' | 'image/jpeg' = 'image/png', scale = 2, background = '#ffffff'): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext('2d')!;
      if (mime === 'image/jpeg') {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL(mime, 0.92));
    };
    img.onerror = () => reject(new Error('SVG konnte nicht gerastert werden'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

export { nodeBounds };
