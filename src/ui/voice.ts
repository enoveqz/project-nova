// Read-aloud in the renderer: edge-tts (via the main process) when installed,
// otherwise the voices Windows/the browser bring (speechSynthesis, offline).

import { bridge } from '../platform';
import { loadPrefs } from './prefs';

export interface VoiceOption {
  id: string;
  label: string;
}

/** A short list of good edge-tts voices; the user's own (en-US-AndrewNeural) first among English. */
export const EDGE_VOICES: VoiceOption[] = [
  { id: 'de-DE-ConradNeural', label: 'Conrad (Deutsch, männlich)' },
  { id: 'de-DE-FlorianMultilingualNeural', label: 'Florian (Deutsch, männlich, mehrsprachig)' },
  { id: 'de-DE-KatjaNeural', label: 'Katja (Deutsch, weiblich)' },
  { id: 'de-DE-SeraphinaMultilingualNeural', label: 'Seraphina (Deutsch, weiblich, mehrsprachig)' },
  { id: 'en-US-AndrewNeural', label: 'Andrew (Englisch, männlich) – aus deinem Skript' },
  { id: 'en-US-BrianNeural', label: 'Brian (Englisch, männlich)' },
  { id: 'en-US-AvaNeural', label: 'Ava (Englisch, weiblich)' },
  { id: 'en-US-EmmaNeural', label: 'Emma (Englisch, weiblich)' },
  { id: 'en-GB-RyanNeural', label: 'Ryan (Britisch, männlich)' },
];

export const DEFAULT_VOICE = 'de-DE-FlorianMultilingualNeural';

/** Markdown answer → plain speakable text (no code, links as their label, no symbols). */
export function speakableText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_~>|]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

let audio: HTMLAudioElement | null = null;
let current = 0;
let edgeOk: boolean | null = null;
const listeners = new Set<(playing: string | null) => void>();
let playingId: string | null = null;

const setPlaying = (id: string | null) => {
  playingId = id;
  listeners.forEach((l) => l(id));
};

export const onVoiceChange = (cb: (playing: string | null) => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
export const playingMessage = () => playingId;

export async function edgeTtsAvailable(recheck = false): Promise<boolean> {
  const b = bridge();
  if (!b?.voiceStatus) return false;
  if (edgeOk === null || recheck) edgeOk = (await b.voiceStatus(recheck).catch(() => ({ edgeTts: false }))).edgeTts;
  return edgeOk;
}

export function stopSpeaking() {
  current++;
  audio?.pause();
  audio = null;
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  setPlaying(null);
}

function speakSystem(text: string, rate: number, token: number, id: string) {
  if (typeof speechSynthesis === 'undefined') throw new Error('Keine Stimme verfügbar');
  const u = new SpeechSynthesisUtterance(text);
  const voices = speechSynthesis.getVoices();
  u.voice = voices.find((v) => v.lang.startsWith('de')) ?? voices[0] ?? null;
  u.lang = u.voice?.lang ?? 'de-DE';
  u.rate = Math.max(0.5, Math.min(2, 1 + rate / 100));
  u.onend = () => token === current && setPlaying(null);
  speechSynthesis.speak(u);
  setPlaying(id);
}

/** Reads a (markdown) answer aloud. Starting again stops what is playing. */
export async function speak(md: string, id = 'x'): Promise<void> {
  stopSpeaking();
  const token = current;
  const text = speakableText(md);
  if (!text) return;
  const p = loadPrefs();
  const rate = p.voiceRate ?? 0;
  const b = bridge();
  if ((p.voiceEngine ?? 'edge') === 'edge' && b?.voiceSpeak && (await edgeTtsAvailable())) {
    setPlaying(id);
    const mp3 = await b.voiceSpeak(text, p.voice ?? DEFAULT_VOICE, rate).catch((e) => {
      if (token === current) setPlaying(null);
      throw e;
    });
    if (token !== current) return;
    audio = new Audio(`data:audio/mpeg;base64,${mp3}`);
    audio.onended = () => token === current && setPlaying(null);
    await audio.play();
    return;
  }
  speakSystem(text, rate, token, id);
}

/** Speaks and resolves once playback ended or was stopped. */
export async function speakAndWait(md: string, id = 'x'): Promise<void> {
  await speak(md, id);
  if (playingId !== id) return;
  await new Promise<void>((resolve) => {
    const off = onVoiceChange((p) => {
      if (p !== id) {
        off();
        resolve();
      }
    });
  });
}
