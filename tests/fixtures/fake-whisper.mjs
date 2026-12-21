#!/usr/bin/env node
// Stand-in for whisper-cli in tests: checks the WAV and prints a fixed transcript.
import { readFileSync, appendFileSync } from 'node:fs';
const a = process.argv.slice(2);
const wav = readFileSync(a[a.indexOf('-f') + 1]);
const rate = wav.readUInt32LE(24);
appendFileSync(process.env.FAKE_STT_LOG ?? '/tmp/fake-stt.log', JSON.stringify({ rate, bytes: wav.length, lang: a[a.indexOf('-l') + 1] }) + '\n');
console.log(' Welche Schrift passt zu einem Architekturbüro?');
