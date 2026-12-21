// Turns a folder written by tools/figma-export.mjs into a NOVA project (.nova).
// Every Figma page becomes a NOVA page; every top-level Figma node keeps its position
// and becomes an editable frame (frames/sections/components) or group with vector content.
// Usage: npx tsx tools/figma-to-nova.mts <exportDir> <out.nova>
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('');
(globalThis as any).DOMParser = dom.window.DOMParser;

const { createDocument, createPage, createNode } = await import('../src/core/factory');
const { serializeDocument } = await import('../src/core/serialize');
const { importSvg } = await import('../src/core/svgImport');

const [dir, outFile] = process.argv.slice(2);
// Use the manifest when present; otherwise lay out the SVG files found per page folder in a grid.
const readManifest = () => {
  for (const f of ['manifest.json', 'manifest.partial.json']) if (existsSync(join(dir, f))) return JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const pages = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      let x = 0, y = 0, rowH = 0;
      const files = readdirSync(join(dir, d.name)).filter((f) => f.endsWith('.svg')).sort();
      const nodes = files.map((f, i) => {
        const head = readFileSync(join(dir, d.name, f), 'utf8').slice(0, 400);
        const w = parseFloat(/width="([\d.]+)/.exec(head)?.[1] ?? '400');
        const h = parseFloat(/height="([\d.]+)/.exec(head)?.[1] ?? '300');
        if (i && i % 8 === 0) { x = 0; y += rowH + 200; rowH = 0; }
        const box = { x, y, width: w, height: h };
        x += w + 200; rowH = Math.max(rowH, h);
        return { id: String(i), name: f.replace(/__.*$/, '').replace(/\.svg$/, ''), type: 'FRAME', box, file: `${d.name}/${f}` };
      });
      return { name: d.name.replace(/_ /g, ': '), nodes };
    })
    .filter((p) => p.nodes.length);
  return { name: basename(dir), pages };
};
const manifest = readManifest();
const doc = createDocument(manifest.name);
doc.pages = [];
const hex = (c?: { r: number; g: number; b: number }) =>
  c ? '#' + [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('') : '#111215';

let count = 0,
  failed = 0;
for (const p of manifest.pages) {
  const page = createPage(p.name);
  page.background = hex(p.background);
  for (const n of p.nodes) {
    if (!n.file) {
      failed++;
      continue;
    }
    let res;
    try {
      res = importSvg(readFileSync(join(dir, n.file), 'utf8'), n.box.x, n.box.y, n.box.width);
    } catch {
      failed++;
      continue;
    }
    for (const a of res.assets) doc.assets[a.id] = a;
    const isFrame = ['FRAME', 'SECTION', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE'].includes(n.type);
    const container = createNode(isFrame ? 'frame' : 'group', {
      name: n.name,
      x: n.box.x,
      y: n.box.y,
      width: n.box.width,
      height: n.box.height,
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
    count++;
  }
  doc.pages.push(page);
}
if (!doc.pages.length) doc.pages.push(createPage());
doc.activePageId = doc.pages[0].id;
writeFileSync(outFile, serializeDocument(doc));
console.log(`${manifest.name}: ${doc.pages.length} Seiten, ${count} Objekte, ${failed} fehlgeschlagen, ${Object.keys(doc.assets).length} Bilder`);
