// E2E: read-aloud through edge-tts (faked via NOVA_PYTHON) – speaker button, chosen voice, auto-read after an answer.
// NOVA_PYTHON must point to a script that runs tests/fixtures/fake-edge-tts.mjs for "-m edge_tts …".
import { _electron as electron } from 'playwright-core';
import http from 'node:http';
import { readFileSync, rmSync } from 'node:fs';
const out = process.argv[2] ?? '/tmp/e2e-voice';
const log = '/tmp/fake-tts.log';
rmSync(log, { force: true });
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b' }] }));
    res.write(JSON.stringify({ message: { content: '**Inter** passt gut: klar und ruhig.' }, done: false }) + '\n');
    res.end(JSON.stringify({ done: true }) + '\n');
  });
});
await new Promise((r) => srv.listen(11434, '127.0.0.1', r));
const app = await electron.launch({ args: ['.', '--no-sandbox'], env: { ...process.env, NOVA_E2E: '1', FAKE_TTS_LOG: log } });
const w = await app.firstWindow();
const errors = [];
w.on('pageerror', (e) => errors.push(e.message));
await w.waitForTimeout(3000);
const st = await w.evaluate(() => window.nova.voiceStatus());
await w.evaluate(() => {
  const p = JSON.parse(localStorage.getItem('nova.prefs') ?? '{}');
  localStorage.setItem('nova.prefs', JSON.stringify({ ...p, voiceAuto: true, voice: 'en-US-AndrewNeural', voiceRate: -5 }));
});
await w.fill('.ai-input textarea', 'Welche Schrift passt zu einem Architekturbüro?');
await w.press('.ai-input textarea', 'Enter');
await w.waitForFunction(() => !document.querySelector('.send-btn.stop') && document.querySelectorAll('.msg.assistant').length >= 1, null, { timeout: 30000 });
await w.waitForTimeout(2500);
const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
await w.hover('.msg.assistant');
const hasButton = await w.locator('.msg.assistant .msg-tools button[aria-label="Vorlesen"], .msg.assistant .msg-tools button[aria-label="Vorlesen stoppen"]').count();
await w.screenshot({ path: `${out}/voice-chat.png` });
await w.locator('.msg.assistant .msg-tools button').first().click();
await w.waitForTimeout(1500);
const calls2 = readFileSync(log, 'utf8').trim().split('\n').length;
const checks = {
  edgeFound: st.edgeTts,
  autoRead: calls.length >= 1 && calls[0].text === 'Inter passt gut: klar und ruhig.',
  voice: calls[0]?.voice === 'en-US-AndrewNeural' && calls[0]?.rate === '--rate=-5%',
  speakerButton: hasButton === 1,
  buttonSpeaks: calls2 > calls.length || calls2 >= 2,
};
console.log('[voice] checks:', JSON.stringify(checks));
console.log('[voice] page errors:', errors.length ? errors : 'none');
const ok = Object.values(checks).every(Boolean) && !errors.length;
console.log(ok ? '[voice] PASSED' : '[voice] FAILED');
await app.close();
srv.close();
process.exit(ok ? 0 : 1);
