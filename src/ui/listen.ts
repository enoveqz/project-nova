// Microphone capture for the voice mode: records until the user stops talking
// (simple energy-based voice activity detection), then returns 16 kHz mono WAV.

export interface ListenOptions {
  /** Silence after speech that ends the turn. */
  silenceMs?: number;
  /** Give up when nobody speaks for this long. */
  maxWaitMs?: number;
  /** Hard cap for one utterance. */
  maxSpeechMs?: number;
  signal?: AbortSignal;
  /** 0..1 input level for a meter. */
  onLevel?: (level: number, speaking: boolean) => void;
  /** Test hook: use this stream instead of the microphone. */
  stream?: MediaStream;
}

export class ListenAborted extends Error {}
export class NothingHeard extends Error {}

/** Linear-interpolation resampler (enough for speech recognition). */
export function resample(input: Float32Array, from: number, to = 16000): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const x = i * ratio;
    const i0 = Math.floor(x);
    const i1 = Math.min(i0 + 1, input.length - 1);
    out[i] = input[i0] + (input[i1] - input[i0]) * (x - i0);
  }
  return out;
}

/** 16-bit PCM WAV. */
export function encodeWav(samples: Float32Array, rate = 16000): Uint8Array {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Uint8Array(buf);
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Records one utterance. Resolves with WAV bytes; rejects with NothingHeard or ListenAborted. */
export async function listenOnce(o: ListenOptions = {}): Promise<Uint8Array> {
  const silenceMs = o.silenceMs ?? 1100;
  const maxWait = o.maxWaitMs ?? 15000;
  const maxSpeech = o.maxSpeechMs ?? 45000;
  const stream = o.stream ?? (await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }));
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(2048, 1, 1);
  const sink = ctx.createGain();
  sink.gain.value = 0;
  const chunks: Float32Array[] = [];
  const pre: Float32Array[] = []; // a little audio from before speech started
  let noise = 0.004;
  let speaking = false;
  let speechStart = 0;
  let lastVoice = 0;
  const t0 = performance.now();
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      const finish = () => {
        const total = chunks.reduce((n, c) => n + c.length, 0);
        const all = new Float32Array(total);
        let off = 0;
        for (const c of chunks) all.set(c, off), (off += c.length);
        resolve(encodeWav(resample(all, ctx.sampleRate)));
      };
      o.signal?.addEventListener('abort', () => reject(new ListenAborted('abgebrochen')), { once: true });
      proc.onaudioprocess = (e) => {
        if (o.signal?.aborted) return;
        const data = new Float32Array(e.inputBuffer.getChannelData(0));
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        const rms = Math.sqrt(sum / data.length);
        const now = performance.now();
        const threshold = Math.max(0.012, noise * 3);
        const voiced = rms > threshold;
        if (!speaking) {
          noise = noise * 0.95 + rms * 0.05;
          pre.push(data);
          if (pre.length > 6) pre.shift();
          if (voiced) {
            speaking = true;
            speechStart = now;
            lastVoice = now;
            chunks.push(...pre);
          } else if (now - t0 > maxWait) return reject(new NothingHeard('Nichts gehört'));
        } else {
          chunks.push(data);
          if (voiced) lastVoice = now;
          if (now - lastVoice > silenceMs || now - speechStart > maxSpeech) {
            proc.onaudioprocess = null;
            // Very short blips (a cough, a click) are not speech.
            if (lastVoice - speechStart < 300) return reject(new NothingHeard('Zu kurz'));
            finish();
          }
        }
        o.onLevel?.(Math.min(1, rms / 0.15), speaking);
      };
      src.connect(proc);
      proc.connect(sink);
      sink.connect(ctx.destination);
    });
  } finally {
    proc.onaudioprocess = null;
    src.disconnect();
    proc.disconnect();
    if (!o.stream) stream.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => undefined);
  }
}
