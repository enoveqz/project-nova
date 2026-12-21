// Read-aloud through edge-tts (https://github.com/rany2/edge-tts, LGPL-3.0/MIT), the
// Python tool the user already uses for voice-overs. NOVA calls it as a separate
// program with fixed arguments; the text goes through a temp file, never a shell.
// edge-tts sends the text to Microsoft's online speech service.
//  - voice:status  is `python -m edge_tts` available
//  - voice:speak   text → MP3 (base64)

import type { IpcMain } from 'electron';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MAX_TEXT = 6000;
const VOICE_RE = /^[a-z]{2,3}-[A-Z]{2,4}(-[A-Za-z]+)?-[A-Za-z]+Neural$/;

function run(cmd: string, args: string[], timeout: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stderr: String(stderr) }));
      else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

const pythons = () => (process.env.NOVA_PYTHON ? [process.env.NOVA_PYTHON] : process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']);

let found: { python: string; version: string } | null | undefined;

async function findEdgeTts(force = false) {
  if (found !== undefined && !force) return found;
  found = null;
  for (const py of pythons()) {
    try {
      const { stdout, stderr } = await run(py, ['-m', 'edge_tts', '--version'], 20_000);
      found = { python: py, version: (stdout || stderr).trim().split('\n')[0] };
      break;
    } catch {
      /* try the next one */
    }
  }
  return found;
}

/** "+10%" style rate for edge-tts from a percentage. */
export const rateArg = (pct: number) => {
  const v = Math.max(-50, Math.min(100, Math.round(pct || 0)));
  return `${v >= 0 ? '+' : ''}${v}%`;
};

export function registerVoiceIpc(ipc: IpcMain) {
  ipc.handle('voice:status', async (_e, recheck?: boolean) => {
    const f = await findEdgeTts(!!recheck);
    return { edgeTts: !!f, version: f?.version ?? null };
  });
  ipc.handle('voice:speak', async (_e, text: string, voice: string, rate: number) => {
    const f = await findEdgeTts();
    if (!f) throw new Error('edge-tts nicht gefunden. Installiere es mit: python -m pip install edge-tts');
    const t = String(text ?? '').trim().slice(0, MAX_TEXT);
    if (!t) throw new Error('Kein Text zum Vorlesen');
    const v = VOICE_RE.test(String(voice)) ? String(voice) : 'de-DE-ConradNeural';
    const dir = await mkdtemp(join(tmpdir(), 'nova-voice-'));
    try {
      const inFile = join(dir, 'text.txt');
      const outFile = join(dir, 'voice.mp3');
      await writeFile(inFile, t, 'utf8');
      try {
        await run(f.python, ['-m', 'edge_tts', '--voice', v, `--rate=${rateArg(rate)}`, '--file', inFile, '--write-media', outFile], 90_000);
      } catch (e: any) {
        const msg = String(e?.stderr || e?.message || e).trim().split('\n').slice(-1)[0];
        throw new Error(`Vorlesen fehlgeschlagen: ${msg.slice(0, 200)}`);
      }
      return (await readFile(outFile)).toString('base64');
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}
