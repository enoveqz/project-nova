// Turns a folder written by tools/figma-export.mjs into a NOVA project (.nova).
// Every Figma page becomes a NOVA page; every top-level Figma node keeps its position
// and becomes an editable frame (frames/sections/components) or group with vector content.
// Usage: npx tsx tools/figma-to-nova.mts <exportDir> <out.nova>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('');
(globalThis as any).DOMParser = dom.window.DOMParser;

const { createDocument, createPage, createNode } = await import('../src/core/factory');
const { serializeDocument } = await import('../src/core/serialize');
const { importSvg } = await import('../src/core/svgImport');

const [dir, outFile] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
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
