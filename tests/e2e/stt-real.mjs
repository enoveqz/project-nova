// Manual check with a real whisper-cli and model: WHISPER_CLI=… WHISPER_MODEL=… node tests/e2e/stt-real.mjs <wav> <lang>
import { _electron as electron } from 'playwright-core';
import { readFileSync } from 'node:fs';
const [wav, lang = 'de'] = process.argv.slice(2);
const app = await electron.launch({ args: ['.', '--no-sandbox'], env: { ...process.env, NOVA_E2E: '1' } });
const w = await app.firstWindow();
await w.waitForTimeout(2500);
const st = await w.evaluate(() => window.nova.sttStatus());
const t0 = Date.now();
const text = await w.evaluate(([b, l]) => window.nova.sttTranscribe(b, l), [readFileSync(wav).toString('base64'), lang]);
console.log('[stt] status:', JSON.stringify({ cli: st.cli, ready: st.ready }), '| ms:', Date.now() - t0);
console.log('[stt] text:', text);
await app.close();
