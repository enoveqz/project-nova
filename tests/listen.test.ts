import { describe, expect, it } from 'vitest';
import { encodeWav, resample } from '../src/ui/listen';
import { cleanTranscript } from '../electron/stt';

describe('voice input', () => {
  it('resamples 48 kHz to 16 kHz', () => expect(resample(new Float32Array(48000), 48000).length).toBe(16000));
  it('writes a 16-bit mono WAV header', () => {
    const w = encodeWav(new Float32Array(160));
    const v = new DataView(w.buffer);
    expect(String.fromCharCode(...w.slice(0, 4))).toBe('RIFF');
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(w.length).toBe(44 + 320);
  });
  it('cleans whisper output', () => {
    expect(cleanTranscript(' [BLANK_AUDIO]\n Hallo NOVA.\n (Musik)\n')).toBe('Hallo NOVA.');
    expect(cleanTranscript('[00:00:00.000 --> 00:00:02.000]  Wie geht es dir?')).toBe('Wie geht es dir?');
  });
});
