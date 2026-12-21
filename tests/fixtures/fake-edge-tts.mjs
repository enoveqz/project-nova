#!/usr/bin/env node
// Stand-in for `python -m edge_tts` in tests: records the call and writes a short MP3.
import { appendFileSync, copyFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('edge-tts 7.4.2 (fake)');
  process.exit(0);
}
const get = (k) => args[args.indexOf(k) + 1];
const rate = args.find((a) => a.startsWith('--rate='));
appendFileSync(process.env.FAKE_TTS_LOG ?? '/tmp/fake-tts.log', JSON.stringify({ voice: get('--voice'), rate, text: readFileSync(get('--file'), 'utf8') }) + '\n');
copyFileSync(join(dirname(fileURLToPath(import.meta.url)), 'beep.mp3'), get('--write-media'));
