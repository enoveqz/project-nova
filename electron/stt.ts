// Local speech recognition with whisper.cpp (https://github.com/ggml-org/whisper.cpp, MIT).
// The small whisper-cli program ships with NOVA (resources/whisper); the speech model
// (ggml-base 148 MB or ggml-small 488 MB) is downloaded once, only after the user agreed.
// Audio never leaves the PC.
//  - stt:status        program and installed models
//  - stt:installModel  downloads a model into userData/models/whisper (progress on stt:progress)
//  - stt:transcribe    16 kHz mono WAV (base64) → text

import { app, net, type IpcMain } from 'electron';
import { execFile } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { cpus, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const STT_MODELS = {
  base: { file: 'ggml-base.bin', bytes: 147_951_465, label: 'Schnell (148 MB)' },
  small: { file: 'ggml-small.bin', bytes: 487_601_967, label: 'Genauer, besser für Deutsch (488 MB)' },
} as const;
export type SttModel = keyof typeof STT_MODELS;

const MODEL_URL = (file: string) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${file}`;
const EXE = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
const MAX_WAV = 16_000 * 2 * 120 + 44; // 2 minutes of 16 kHz 16-bit mono

const modelDir = () => join(app.getPath('userData'), 'models', 'whisper');

export function findWhisperCli(): string | null {
  const c = [process.env.WHISPER_CLI ?? '', join(process.resourcesPath ?? '', 'whisper', EXE), join(dirname(process.execPath), 'tools', 'whisper', EXE), join(app.getAppPath(), 'vendor', 'whisper', 'win-x64', EXE)];
  return c.filter(Boolean).find((p) => existsSync(p)) ?? null;
}

function installedModels(): SttModel[] {
  return (Object.keys(STT_MODELS) as SttModel[]).filter((m) => existsSync(join(modelDir(), STT_MODELS[m].file)));
}

function modelPath(prefer?: SttModel): string | null {
  if (process.env.WHISPER_MODEL && existsSync(process.env.WHISPER_MODEL)) return process.env.WHISPER_MODEL;
  const have = installedModels();
  const m = prefer && have.includes(prefer) ? prefer : have.includes('small') ? 'small' : have[0];
  return m ? join(modelDir(), STT_MODELS[m].file) : null;
}

/** Removes whisper's markers for silence/noise and joins the lines. */
export function cleanTranscript(out: string): string {
  return out
    .split('\n')
    .map((l) => l.replace(/^\[[^\]]*-->[^\]]*\]\s*/, '').trim())
    .join(' ')
    .replace(/\[(BLANK_AUDIO|MUSIC|Musik|Applaus|NOISE)[^\]]*\]|\((Musik|music|Applaus|Lachen|Stille)[^)]*\)|\*[^*]{1,30}\*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function run(cmd: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024, cwd: dirname(cmd) }, (err, stdout, stderr) => {
      // 0xC0000135: a DLL is missing, on Windows almost always the Visual C++ runtime.
      if (err && ((err as any).code === 3221225781 || (err as any).code === -1073741515))
        reject(new Error('Für die Spracherkennung fehlt die „Microsoft Visual C++ Redistributable (x64)“. Installiere sie von https://aka.ms/vs/17/release/vc_redist.x64.exe und versuch es nochmal.'));
      else if (err) reject(new Error(String(stderr || err.message).trim().split('\n').slice(-2).join(' ').slice(0, 300)));
      else resolve(String(stdout));
    });
  });
}

export function registerSttIpc(ipc: IpcMain) {
  ipc.handle('stt:status', () => ({
    cli: !!findWhisperCli(),
    ready: !!modelPath(),
    models: installedModels(),
    available: Object.fromEntries(Object.entries(STT_MODELS).map(([k, v]) => [k, { label: v.label, bytes: v.bytes }])),
  }));

  ipc.handle('stt:installModel', async (e, reqId: string, which: SttModel) => {
    const m = STT_MODELS[which];
    if (!m) throw new Error('Unbekanntes Modell');
    await mkdir(modelDir(), { recursive: true });
    const target = join(modelDir(), m.file);
    const part = `${target}.part`;
    const res = await net.fetch(MODEL_URL(m.file), { redirect: 'follow' }); // Chromium network stack: honours system proxy settings
    if (!res.ok || !res.body) throw new Error(`Download fehlgeschlagen (HTTP ${res.status})`);
    const total = Number(res.headers.get('content-length')) || m.bytes;
    let got = 0;
    let last = 0;
    const body = Readable.fromWeb(res.body as any);
    body.on('data', (c: Buffer) => {
      got += c.length;
      if (got - last > 2_000_000 || got === total) {
        last = got;
        e.sender.send('stt:progress', reqId, { status: 'Sprachmodell wird geladen', progress: got / total });
      }
    });
    try {
      await pipeline(body, createWriteStream(part));
      const need = Number(res.headers.get('content-length')) || m.bytes * 0.95;
      if ((await stat(part)).size < need) throw new Error('Download unvollständig');
      await rename(part, target);
    } catch (err) {
      await rm(part, { force: true }).catch(() => {});
      throw err;
    }
    return installedModels();
  });

  ipc.handle('stt:transcribe', async (_e, wavBase64: string, lang: string, prefer?: SttModel) => {
    const cli = findWhisperCli();
    if (!cli) throw new Error('Spracherkennung (whisper-cli) fehlt in dieser NOVA-Version.');
    const model = modelPath(prefer);
    if (!model) throw new Error('Kein Sprachmodell installiert.');
    const wav = Buffer.from(String(wavBase64 ?? ''), 'base64');
    if (wav.length < 1000 || wav.length > MAX_WAV || wav.toString('ascii', 0, 4) !== 'RIFF') throw new Error('Ungültige Aufnahme');
    const language = /^[a-z]{2}$|^auto$/.test(String(lang)) ? String(lang) : 'de';
    const dir = await mkdtemp(join(tmpdir(), 'nova-stt-'));
    try {
      const f = join(dir, 'in.wav');
      await writeFile(f, wav);
      const threads = String(Math.max(2, Math.min(8, cpus().length - 2)));
      const out = await run(cli, ['-m', model, '-f', f, '-l', language, '-t', threads, '-nt', '-np', '-bs', '2', '-bo', '2'], 120_000);
      return cleanTranscript(out);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}
