// E2E: voice mode. Fake microphone (a WAV with a tone burst), fake whisper-cli and fake edge-tts:
// listen → transcribe → chat answer → spoken → listening again; canvas stays untouched.
import { _electron as electron } from 'playwright-core';
import http from 'node:http';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const out = process.argv[2] ?? '/tmp/e2e-talk';
for (const f of ['/tmp/fake-stt.log', '/tmp/fake-tts.log']) rmSync(f, { force: true });
writeFileSync('/tmp/fake-model.bin', 'x');
let asked = '';
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b' }] }));
    asked = JSON.parse(body).messages.at(-1).content;
    res.write(JSON.stringify({ message: { content: 'Eine klare Grotesk wie Inter.' }, done: false }) + '\n');
    res.end(JSON.stringify({ done: true }) + '\n');
  });
});
await new Promise((r) => srv.listen(11434, '127.0.0.1', r));
const app = await electron.launch({
  args: ['.', '--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${resolve('tests/fixtures/speech-like.wav')}`],
  env: { ...process.env, NOVA_E2E: '1', WHISPER_CLI: resolve('tests/fixtures/fake-whisper.mjs'), WHISPER_MODEL: '/tmp/fake-model.bin' },
});
const w = await app.firstWindow();
const errors = [];
w.on('pageerror', (e) => errors.push(e.message));
await w.waitForTimeout(3000);
await w.click('button[aria-label="Sprachmodus starten"]');
await w.waitForFunction(() => document.querySelector('.voice-bar')?.textContent?.includes('Ich höre zu'), null, { timeout: 10000 });
await w.screenshot({ path: `${out}/talk-listening.png` });
// One full turn: answer appears and gets spoken, then it listens again.
await w.waitForFunction(() => document.querySelectorAll('.msg.assistant').length >= 1 && document.querySelector('.msg.user')?.textContent?.includes('Architekturbüro'), null, { timeout: 30000 });
await w.waitForFunction(() => document.querySelector('.voice-bar')?.textContent?.includes('Ich höre zu'), null, { timeout: 20000 });
await w.screenshot({ path: `${out}/talk-after-turn.png` });
const stt = readFileSync('/tmp/fake-stt.log', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const tts = readFileSync('/tmp/fake-tts.log', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
await w.click('button[aria-label="Sprachmodus beenden"]');
await w.waitForTimeout(300);
const nodes = await w.evaluate(() => Object.keys(window.__nova.getState().doc.pages[0].nodes).length);
const checks = {
  wav16k: stt[0]?.rate === 16000 && stt[0]?.bytes > 16000,
  german: stt[0]?.lang === 'de',
  askedModel: asked.includes('Welche Schrift passt zu einem Architekturbüro?'),
  spoken: tts.some((t) => t.text.includes('Grotesk wie Inter')),
  stopped: !(await w.locator('.voice-bar').count()),
  canvasUntouched: nodes === 0,
};
console.log('[talk] checks:', JSON.stringify(checks));
console.log('[talk] page errors:', errors.length ? errors : 'none');
const ok = Object.values(checks).every(Boolean) && !errors.length;
console.log(ok ? '[talk] PASSED' : '[talk] FAILED');
await app.close();
srv.close();
process.exit(ok ? 0 : 1);
