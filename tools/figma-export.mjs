#!/usr/bin/env node
// Downloads every page of the given Figma files (or of a whole Figma project) as SVG,
// one file per top-level node, plus a manifest.json with names and positions.
// Usage: FIGMA_TOKEN=... node tools/figma-export.mjs --project <projectId> --out <dir>
//        FIGMA_TOKEN=... node tools/figma-export.mjs --file <fileKey>[=Name] [--file ...] --out <dir>
// The token is read from the environment only and is never written to disk.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (k) => args.flatMap((a, i) => (a === k ? [args[i + 1]] : []));
const token = process.env.FIGMA_TOKEN;
if (!token) throw new Error('FIGMA_TOKEN fehlt');
const out = opt('--out')[0] ?? 'figma-export';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch('https://api.figma.com' + path, { headers: { 'X-Figma-Token': token } });
    if (res.status === 429 || res.status >= 500) {
      const wait = Math.min(120, Number(res.headers.get('retry-after')) || 10 * (i + 1));
      console.log(`  … ${res.status}, warte ${wait}s`);
      await sleep(wait * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${path}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
  throw new Error('Zu viele Wiederholungen: ' + path);
}

async function download(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.text();
    } catch {}
    await sleep(2000 * (i + 1));
  }
  return null;
}

const safe = (s) => s.replace(/[\\/:*?"<>|\n\r\t]+/g, '_').trim().slice(0, 80) || 'unbenannt';

let files = opt('--file').map((v) => {
  const [key, ...rest] = v.split('=');
  return { key, name: rest.join('=') || key };
});
for (const pid of opt('--project')) {
  const r = await api(`/v1/projects/${pid}/files`);
  files.push(...r.files.map((f) => ({ key: f.key, name: f.name })));
}
console.log(`${files.length} Dateien`);

for (const f of files) {
  const dir = join(out, safe(f.name));
  if (existsSync(join(dir, 'manifest.json'))) {
    console.log(`= ${f.name} (schon fertig)`);
    continue;
  }
  console.log(`> ${f.name}`);
  const doc = await api(`/v1/files/${f.key}?depth=2&geometry=omit`);
  const manifest = { name: doc.name ?? f.name, key: f.key, pages: [] };
  for (const page of doc.document.children) {
    const nodes = (page.children ?? []).filter((n) => n.visible !== false && n.absoluteBoundingBox);
    const p = { name: page.name, background: page.backgroundColor, nodes: [] };
    manifest.pages.push(p);
    const pdir = join(dir, safe(page.name));
    await mkdir(pdir, { recursive: true });
    for (let i = 0; i < nodes.length; i += 25) {
      const batch = nodes.slice(i, i + 25);
      const r = await api(`/v1/images/${f.key}?ids=${encodeURIComponent(batch.map((n) => n.id).join(','))}&format=svg&svg_outline_text=true&use_absolute_bounds=true`);
      for (const n of batch) {
        const url = r.images?.[n.id];
        const entry = { id: n.id, name: n.name, type: n.type, box: n.absoluteBoundingBox, file: null };
        if (url) {
          const svg = await download(url);
          if (svg) {
            entry.file = `${safe(page.name)}/${safe(n.name)}__${n.id.replace(/[:;]/g, '-')}.svg`;
            await writeFile(join(dir, entry.file), svg);
          }
        }
        p.nodes.push(entry);
      }
      process.stdout.write(`  ${page.name}: ${Math.min(i + 25, nodes.length)}/${nodes.length}\n`);
      await writeFile(join(dir, 'manifest.partial.json'), JSON.stringify(manifest, null, 2));
    }
  }
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
}
console.log('fertig');
