// .fig import through FigCraft (https://github.com/storytold/figcraft, MIT OR Apache-2.0),
// an independent open-source reader for Figma files. NOVA runs its command-line tool
// `figcraft-cli` with fixed arguments on a file the user picked; the model never controls it.
//
//  - fig:status    is figcraft-cli installed, and where
//  - fig:install   downloads the official FigCraft release (~146 MB) into userData/tools/figcraft
//  - fig:import    asks for a design file, returns its pages with one SVG per top-level frame

import { app, dialog, net, type BrowserWindow, type IpcMain } from 'electron';
import { execFile } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const FIGCRAFT_VERSION = '0.21.0';
const EXE = process.platform === 'win32' ? 'figcraft-cli.exe' : 'figcraft-cli';
const RUN_TIMEOUT_MS = 10 * 60_000;
const MAX_LAYERS = 600;
export const FIG_EXTENSIONS = ['fig', 'sketch', 'xd', 'penpot'];

function releaseAsset(): { url: string; bytes: number } | null {
  const base = `https://github.com/storytold/figcraft/releases/download/v${FIGCRAFT_VERSION}/`;
  if (process.platform === 'win32' && process.arch === 'x64') return { url: `${base}figcraft-${FIGCRAFT_VERSION}-windows-x64-portable.zip`, bytes: 146_404_401 };
  if (process.platform === 'linux' && process.arch === 'x64') return { url: `${base}figcraft-${FIGCRAFT_VERSION}-linux-x86_64.tar.gz`, bytes: 144_344_396 };
  return null;
}

const toolDir = () => join(app.getPath('userData'), 'tools', 'figcraft');

/** Places NOVA looks for figcraft-cli, first match wins. */
export function cliCandidates(): string[] {
  const list = [
    process.env.FIGCRAFT_CLI ?? '',
    join(toolDir(), EXE),
    join(dirname(process.execPath), 'tools', 'figcraft', EXE),
    join(process.resourcesPath ?? '', 'figcraft', EXE),
  ];
  return list.filter(Boolean);
}

export const findCli = () => cliCandidates().find((p) => existsSync(p)) ?? null;

function run(cli: string, args: string[], timeout = RUN_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cli, args, { timeout, maxBuffer: 256 * 1024 * 1024, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim().split('\n').slice(-3).join(' ')));
      else resolve(stdout);
    });
  });
}

export interface FigFrame {
  id: string;
  name: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  svg: string;
}
export interface FigPage {
  name: string;
  frames: FigFrame[];
}
export interface FigImportResult {
  name: string;
  file: string;
  pages: FigPage[];
  notes: string[];
  missingFonts: string[];
  skipped: number;
}

interface InfoJson {
  name?: string;
  notes?: string[];
  missingFonts?: string[];
  pages: { id: number | string; name: string; topLevel?: number; frames: { id: number | string; name: string; type: string; width: number; height: number }[] }[];
}

/** Parses the JSON result lines of `figcraft-cli run`. */
function resultLines(out: string): any[] {
  const res: any[] = [];
  for (const line of out.split('\n')) {
    try {
      const j = JSON.parse(line);
      if (j && typeof j === 'object' && 'command' in j) res.push(j);
    } catch {
      /* not a result line */
    }
  }
  return res;
}

async function runScript(cli: string, file: string, work: string, name: string, script: unknown[]): Promise<any[]> {
  const scriptFile = join(work, name);
  await writeFile(scriptFile, JSON.stringify(script));
  // A failing step ends the session; the lines written before it still count.
  const out = await run(cli, ['run', '--in', file, scriptFile]).catch((e) => {
    console.warn('[figcraft] run', e.message);
    return '';
  });
  return resultLines(out);
}

/** Reads a design file with figcraft-cli and returns one SVG per top-level layer, per page. */
export async function importDesignFile(cli: string, file: string, onProgress?: (msg: string) => void): Promise<FigImportResult> {
  onProgress?.('Datei wird gelesen …');
  const info = JSON.parse(await run(cli, ['info', '--json', file])) as InfoJson;
  const work = await mkdtemp(join(tmpdir(), 'nova-fig-'));
  try {
    // Pass 1: every page's top-level layers with their page positions (frames and loose layers).
    const listed = await runScript(
      cli,
      file,
      work,
      'list.json',
      info.pages.map((p) => ({ command: 'node.get', params: { id: String(p.id), depth: 1, fields: ['absoluteBounds', 'name', 'type'] } })),
    );
    const layers: { page: number; id: string; name: string; type: string; b: { x: number; y: number; width: number; height: number } }[] = [];
    info.pages.forEach((p, pi) => {
      const r = listed.find((l) => l.ok && String(l.result?.id) === String(p.id));
      const kids: any[] = r?.result?.children ?? p.frames.map((f) => ({ ...f, absoluteBounds: { x: 0, y: 0, width: f.width, height: f.height } }));
      for (const k of kids) {
        const b = k.absoluteBounds;
        if (!b || !(b.width > 0) || !(b.height > 0) || layers.length >= MAX_LAYERS) continue;
        layers.push({ page: pi, id: String(k.id), name: String(k.name ?? ''), type: String(k.type ?? 'FRAME'), b });
      }
    });
    // Pass 2: one SVG per layer, all in one session.
    onProgress?.(`${layers.length} Ebenen werden umgewandelt …`);
    if (layers.length)
      await runScript(cli, file, work, 'export.json', layers.map((l) => ({ command: 'file.exportSvg', params: { ids: [l.id], path: join(work, `${l.id}.svg`), svgOutlineText: false } })));
    const pages: FigPage[] = info.pages.map((p) => ({ name: p.name, frames: [] }));
    let skipped = 0;
    for (const l of layers) {
      const svgPath = join(work, `${l.id}.svg`);
      if (!existsSync(svgPath)) {
        skipped++;
        continue;
      }
      pages[l.page].frames.push({ id: l.id, name: l.name, type: l.type, x: l.b.x, y: l.b.y, width: l.b.width, height: l.b.height, svg: await readFile(svgPath, 'utf8') });
    }
    return {
      name: info.name && info.name !== 'Untitled' ? info.name : basename(file, extname(file)),
      file,
      pages: pages.filter((p) => p.frames.length),
      notes: info.notes ?? [],
      missingFonts: info.missingFonts ?? [],
      skipped,
    };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

/** Downloads and unpacks the official FigCraft release into userData/tools/figcraft. */
async function install(onProgress: (p: { status: string; progress?: number }) => void): Promise<string> {
  const asset = releaseAsset();
  if (!asset) throw new Error('Für dieses System gibt es keinen fertigen FigCraft-Download. Installiere figcraft-cli selbst und setze FIGCRAFT_CLI.');
  const dir = toolDir();
  const work = await mkdtemp(join(tmpdir(), 'nova-figcraft-'));
  try {
    const archive = join(work, basename(new URL(asset.url).pathname));
    const res = await net.fetch(asset.url, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`Download fehlgeschlagen (HTTP ${res.status})`);
    const total = Number(res.headers.get('content-length')) || asset.bytes;
    let got = 0;
    const body = Readable.fromWeb(res.body as any);
    body.on('data', (c: Buffer) => {
      got += c.length;
      onProgress({ status: 'FigCraft wird geladen', progress: got / total });
    });
    await pipeline(body, createWriteStream(archive));
    if ((await stat(archive)).size < asset.bytes * 0.9) throw new Error('Download unvollständig');
    onProgress({ status: 'Wird entpackt' });
    // tar ships with Windows 10+ and reads zip archives too.
    await run(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xf', archive, '-C', work], RUN_TIMEOUT_MS);
    const root = (await readdir(work, { withFileTypes: true })).find((d) => d.isDirectory())?.name;
    if (!root) throw new Error('Archiv hat ein unerwartetes Format');
    const src = join(work, root);
    const cliSrc = existsSync(join(src, EXE)) ? join(src, EXE) : join(src, 'bin', EXE);
    if (!existsSync(cliSrc)) throw new Error('figcraft-cli fehlt im Archiv');
    await mkdir(dir, { recursive: true });
    await copyFile(cliSrc, join(dir, EXE));
    for (const f of ['LICENSE-MIT', 'LICENSE-APACHE', 'NOTICE']) {
      const p = [join(src, f), join(src, 'share', 'doc', 'figcraft', f)].find((x) => existsSync(x));
      if (p) await copyFile(p, join(dir, f));
    }
    if (process.platform !== 'win32') await run('chmod', ['+x', join(dir, EXE)]);
    onProgress({ status: 'Fertig', progress: 1 });
    return join(dir, EXE);
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

export function registerFigcraftIpc(ipc: IpcMain, getWin: () => BrowserWindow | null) {
  ipc.handle('fig:status', async () => {
    const cli = findCli();
    let version: string | null = null;
    if (cli) version = (await run(cli, ['--version'], 20_000).catch(() => '')).trim() || null;
    const asset = releaseAsset();
    return { installed: !!cli && !!version, path: cli, version, downloadBytes: asset?.bytes ?? null, canDownload: !!asset };
  });
  ipc.handle('fig:install', async (e, reqId: string) => {
    const path = await install((p) => e.sender.send('fig:progress', reqId, p));
    return path;
  });
  ipc.handle('fig:import', async (e, reqId: string, givenPath?: string) => {
    const cli = findCli();
    if (!cli) throw new Error('FigCraft ist nicht installiert.');
    let file = givenPath;
    if (!file) {
      const win = getWin();
      const r = await (win ? dialog.showOpenDialog(win, opts()) : dialog.showOpenDialog(opts()));
      if (r.canceled || !r.filePaths[0]) return null;
      file = r.filePaths[0];
    }
    if (!FIG_EXTENSIONS.includes(extname(file).slice(1).toLowerCase())) throw new Error('Nur .fig, .sketch, .xd oder .penpot');
    return importDesignFile(cli, file, (status) => e.sender.send('fig:progress', reqId, { status }));
  });
}

const opts = () => ({
  title: 'Figma-Datei importieren',
  properties: ['openFile' as const],
  filters: [
    { name: 'Figma-Datei', extensions: ['fig'] },
    { name: 'Andere Design-Dateien', extensions: ['sketch', 'xd', 'penpot'] },
  ],
});
