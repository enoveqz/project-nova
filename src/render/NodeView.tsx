// SVG renderer for NOVA pages. The same components drive the live canvas and
// the SVG/PNG/PDF exporters (via renderToStaticMarkup), so what you see is
// exactly what gets exported.

import { memo, type CSSProperties, type ReactNode } from 'react';
import { resolveInstanceCached } from '../core/components';
import { pathD, polygonPoints, starPoints } from '../core/geometry';
import type { Asset, Page, Paint, SceneNode } from '../core/types';

/** Corner radius clamped like Figma (a big radius makes a pill, never an ellipse). */
function corner(n: { radius?: number; width: number; height: number }) {
  const r = Math.max(0, Math.min(n.radius ?? 0, n.width / 2, n.height / 2));
  return { rx: r, ry: r };
}

interface Ctx {
  page: Page;
  assets: Record<string, Asset>;
  interactive: boolean;
  /** All pages, so instances can resolve main components on other pages. */
  pages?: Page[];
  /** Nesting depth of instance resolution (cycle guard). */
  depth?: number;
  /** Main components currently being resolved (cycle guard). */
  mains?: string[];
}

function paintRef(node: SceneNode, p: Paint, kind: 'fill' | 'stroke'): string {
  if (p.type === 'none') return 'none';
  if (p.type === 'solid') return p.color;
  return `url(#${kind}-${node.id})`;
}

function GradientDef({ node, paint, kind }: { node: SceneNode; paint: Paint; kind: string }) {
  if (paint.type !== 'linear') return null;
  const a = ((paint.angle - 90) * Math.PI) / 180;
  const x1 = 0.5 - Math.cos(a) / 2;
  const y1 = 0.5 - Math.sin(a) / 2;
  const x2 = 0.5 + Math.cos(a) / 2;
  const y2 = 0.5 + Math.sin(a) / 2;
  return (
    <linearGradient id={`${kind}-${node.id}`} x1={x1} y1={y1} x2={x2} y2={y2}>
      {paint.stops.map((s, i) => (
        <stop key={i} offset={s.offset} stopColor={s.color} />
      ))}
    </linearGradient>
  );
}

function FilterDef({ node }: { node: SceneNode }) {
  const sh = node.shadow;
  const blur = node.blur ?? 0;
  if (!sh && !blur) return null;
  return (
    <filter id={`fx-${node.id}`} x="-50%" y="-50%" width="200%" height="200%" colorInterpolationFilters="sRGB">
      {blur > 0 && <feGaussianBlur in="SourceGraphic" stdDeviation={blur / 2} result="blurred" />}
      {sh && <feDropShadow dx={sh.x} dy={sh.y} stdDeviation={sh.blur / 2} floodColor={sh.color} in={blur > 0 ? 'blurred' : 'SourceGraphic'} />}
    </filter>
  );
}

function Defs({ node }: { node: SceneNode }) {
  // Instances define their own paint/clip defs from the resolved main component.
  if (node.type === 'frame' && node.instanceOf) return node.shadow || (node.blur ?? 0) > 0 ? <defs><FilterDef node={node} /></defs> : null;
  const needs = node.fill.type === 'linear' || node.stroke.type === 'linear' || node.shadow || (node.blur ?? 0) > 0 || (node.type === 'frame' && node.clip);
  if (!needs) return null;
  return (
    <defs>
      <GradientDef node={node} paint={node.fill} kind="fill" />
      <GradientDef node={node} paint={node.stroke} kind="stroke" />
      <FilterDef node={node} />
      {node.type === 'frame' && node.clip && (
        <clipPath id={`clip-${node.id}`}>
          <rect x={node.x} y={node.y} width={node.width} height={node.height} {...corner(node)} />
        </clipPath>
      )}
    </defs>
  );
}

function textBaselineOffset(fontSize: number, lineHeight: number) {
  return (lineHeight * fontSize - fontSize) / 2 + fontSize * 0.8;
}

function Shape({ node, ctx }: { node: SceneNode; ctx: Ctx }): ReactNode {
  const fill = paintRef(node, node.fill, 'fill');
  const stroke = paintRef(node, node.stroke, 'stroke');
  const sw = node.stroke.type === 'none' ? 0 : node.strokeWidth;
  const common = { fill, stroke, strokeWidth: sw };
  switch (node.type) {
    case 'rect':
      return <rect x={node.x} y={node.y} width={node.width} height={node.height} {...corner(node)} {...common} />;
    case 'ellipse':
      return <ellipse cx={node.x + node.width / 2} cy={node.y + node.height / 2} rx={node.width / 2} ry={node.height / 2} {...common} />;
    case 'polygon':
      return <polygon points={polygonPoints(node.x, node.y, node.width, node.height, node.sides).map((p) => `${p.x},${p.y}`).join(' ')} {...common} strokeLinejoin="round" />;
    case 'star':
      return <polygon points={starPoints(node.x, node.y, node.width, node.height, node.points, node.innerRatio).map((p) => `${p.x},${p.y}`).join(' ')} {...common} strokeLinejoin="round" />;
    case 'line':
      return (
        <>
          <line x1={node.x + node.x1} y1={node.y + node.y1} x2={node.x + node.x2} y2={node.y + node.y2} stroke={stroke} strokeWidth={node.strokeWidth} strokeLinecap="round" />
          {ctx.interactive && <line x1={node.x + node.x1} y1={node.y + node.y1} x2={node.x + node.x2} y2={node.y + node.y2} stroke="transparent" strokeWidth={Math.max(10, node.strokeWidth)} />}
        </>
      );
    case 'path':
      return (
        <>
          <path
            d={pathD(node.points, node.closed) + (node.contours ?? []).map((c) => ' ' + pathD(c.points, c.closed)).join('')}
            fillRule={node.contours?.length ? 'evenodd' : undefined}
            {...common}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {ctx.interactive && !node.closed && <path d={pathD(node.points, false)} fill="none" stroke="transparent" strokeWidth={Math.max(10, node.strokeWidth)} />}
        </>
      );
    case 'text': {
      const lines = node.text.split('\n');
      const anchor = node.textAlign === 'center' ? 'middle' : node.textAlign === 'right' ? 'end' : 'start';
      const tx = node.textAlign === 'center' ? node.x + node.width / 2 : node.textAlign === 'right' ? node.x + node.width : node.x;
      const base = textBaselineOffset(node.fontSize, node.lineHeight);
      return (
        <>
          {ctx.interactive && <rect x={node.x} y={node.y} width={node.width} height={node.height} fill="transparent" />}
          <text
            x={tx}
            y={node.y}
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
            fontFamily={node.fontFamily}
            fontSize={node.fontSize}
            fontWeight={node.fontWeight}
            fontStyle={node.fontStyle}
            letterSpacing={node.letterSpacing}
            textAnchor={anchor}
            style={{ whiteSpace: 'pre', userSelect: 'none' }}
          >
            {lines.map((l, i) => (
              <tspan key={i} x={tx} y={node.y + base + i * node.fontSize * node.lineHeight}>
                {l || ' '}
              </tspan>
            ))}
          </text>
        </>
      );
    }
    case 'image': {
      const asset = ctx.assets[node.assetId];
      const par = node.fit === 'fill' ? 'none' : node.fit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice';
      return asset ? (
        <image href={asset.dataUrl} x={node.x} y={node.y} width={node.width} height={node.height} preserveAspectRatio={par} />
      ) : (
        <rect x={node.x} y={node.y} width={node.width} height={node.height} fill="#2a2a33" stroke="#ff5c7a" strokeDasharray="6 4" />
      );
    }
    case 'frame':
      if (node.instanceOf) return <InstanceView node={node} ctx={ctx} />;
      return (
        <>
          <rect x={node.x} y={node.y} width={node.width} height={node.height} {...corner(node)} {...common} />
          <g clipPath={node.clip ? `url(#clip-${node.id})` : undefined}>
            {node.children.map((id) => (
              <NodeView key={id} id={id} node={ctx.page.nodes[id]} ctx={ctx} />
            ))}
          </g>
        </>
      );
    case 'group':
      return (
        <>
          {node.children.map((id) => (
            <NodeView key={id} id={id} node={ctx.page.nodes[id]} ctx={ctx} />
          ))}
        </>
      );
  }
}

function InstanceView({ node, ctx }: { node: Extract<SceneNode, { type: 'frame' }>; ctx: Ctx }): ReactNode {
  const depth = ctx.depth ?? 0;
  const cyclic = (ctx.mains ?? []).includes(node.instanceOf!);
  const resolved = depth < 8 && !cyclic ? resolveInstanceCached(ctx.pages ?? [ctx.page], node) : null;
  if (!resolved) {
    // Main component missing: dashed placeholder (not exported as content).
    return <rect x={node.x} y={node.y} width={node.width} height={node.height} {...corner(node)} fill="rgba(255,92,122,0.06)" stroke="#ff5c7a" strokeDasharray="6 4" />;
  }
  const vctx: Ctx = { ...ctx, page: resolved.page, depth: depth + 1, mains: [...(ctx.mains ?? []), node.instanceOf!] };
  const root = resolved.root;
  return (
    <>
      <rect x={root.x} y={root.y} width={root.width} height={root.height} {...corner(root)} fill={paintRef(root, root.fill, 'fill')} stroke={paintRef(root, root.stroke, 'stroke')} strokeWidth={root.stroke.type === 'none' ? 0 : root.strokeWidth} />
      {root.fill.type === 'linear' || root.stroke.type === 'linear' || root.clip ? (
        <defs>
          <GradientDef node={root} paint={root.fill} kind="fill" />
          <GradientDef node={root} paint={root.stroke} kind="stroke" />
          {root.clip && (
            <clipPath id={`clip-${root.id}`}>
              <rect x={root.x} y={root.y} width={root.width} height={root.height} {...corner(root)} />
            </clipPath>
          )}
        </defs>
      ) : null}
      <g clipPath={root.clip ? `url(#clip-${root.id})` : undefined}>
        {root.children.map((id) => (
          <NodeView key={id} id={id} node={resolved.page.nodes[id]} ctx={vctx} />
        ))}
      </g>
    </>
  );
}

export const NodeView = memo(
  function NodeView({ node, ctx }: { id: string; node: SceneNode | undefined; ctx: Ctx }) {
    if (!node || !node.visible) return null;
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const style: CSSProperties = {};
    if (node.blendMode && node.blendMode !== 'normal') style.mixBlendMode = node.blendMode;
    const hasFx = !!node.shadow || (node.blur ?? 0) > 0;
    return (
      <g
        data-id={node.id.includes('~') ? undefined : node.id}
        data-instance={node.type === 'frame' && node.instanceOf ? '' : undefined}
        opacity={node.opacity}
        transform={node.rotation ? `rotate(${node.rotation} ${cx} ${cy})` : undefined}
        filter={hasFx ? `url(#fx-${node.id})` : undefined}
        style={style}
      >
        <Defs node={node} />
        <Shape node={node} ctx={ctx} />
      </g>
    );
  },
  // Containers must re-render when any descendant changes; ctx.page identity changes then.
  // Instances re-render when any page changes (their main may live elsewhere).
  (a, b) =>
    a.node === b.node &&
    (a.node?.type !== 'group' && a.node?.type !== 'frame' ? true : a.ctx.page === b.ctx.page) &&
    (a.node?.type === 'frame' && a.node.instanceOf ? a.ctx.pages === b.ctx.pages : true) &&
    a.ctx.assets === b.ctx.assets,
);

export function PageContent({ page, assets, interactive, pages }: { page: Page; assets: Record<string, Asset>; interactive: boolean; pages?: Page[] }) {
  const ctx: Ctx = { page, assets, interactive, pages };
  return (
    <>
      {page.rootIds.map((id) => (
        <NodeView key={id} id={id} node={page.nodes[id]} ctx={ctx} />
      ))}
    </>
  );
}
