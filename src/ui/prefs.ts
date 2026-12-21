// User interface preferences. Stored locally, changed by the user in Settings
// or by the assistant via set_ui. The assistant's memory ("remember") lives in
// the agent profile (stylePreferences); the old free-text memory is migrated once.

import { addStylePreference, migrateMemory } from '../ai/profile';
import { getProfile, saveProfile } from '../platform';

export type ThemePref = 'system' | 'light' | 'dark';

export interface UiPrefs {
  accent?: string;
  glass?: number;
  radius?: number;
  chatWidth?: number;
  chatDocked?: boolean;
  /** Legacy: free-text instructions, migrated into the agent profile. */
  memory?: string;
  /** Colour scheme. Default: follow the operating system. */
  theme?: ThemePref;
  /** Layout of the shell (persisted between sessions). */
  canvasOpen?: boolean;
  leftPanel?: boolean;
  rightPanel?: boolean;
  sidebarCollapsed?: boolean;
  /** Read-aloud: engine, voice (edge-tts id), rate in percent, read every answer automatically. */
  voiceEngine?: 'edge' | 'system';
  voice?: string;
  voiceRate?: number;
  voiceAuto?: boolean;
}

const KEY = 'nova.prefs';
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const HEX = /^#[0-9a-fA-F]{6}$/;

export function loadPrefs(): UiPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '{}') as UiPrefs & { layoutV?: number };
    // NOVA is chat-first: the studio (canvas & 3D) starts closed once for everyone, then it is the user's choice.
    if ((p.layoutV ?? 0) < 2) {
      p.layoutV = 2;
      p.canvasOpen = false;
      localStorage.setItem(KEY, JSON.stringify(p));
    }
    return p;
  } catch {
    return {};
  }
}

/** Validates and stores a patch, then applies it. Returns what was actually changed. */
export function updatePrefs(patch: Record<string, unknown>): string[] {
  const p = loadPrefs();
  const changed: string[] = [];
  if (typeof patch.accent === 'string' && HEX.test(patch.accent)) (p.accent = patch.accent), changed.push(`Akzent ${patch.accent}`);
  if (typeof patch.glass === 'number') (p.glass = clamp(patch.glass, 0, 1)), changed.push(`Glas ${p.glass}`);
  if (typeof patch.radius === 'number') (p.radius = clamp(Math.round(patch.radius), 0, 24)), changed.push(`Radius ${p.radius}px`);
  if (typeof patch.chatWidth === 'number') (p.chatWidth = clamp(Math.round(patch.chatWidth), 320, 900)), changed.push(`Chatbreite ${p.chatWidth}px`);
  if (typeof patch.chatDocked === 'boolean') (p.chatDocked = patch.chatDocked), changed.push(patch.chatDocked ? 'Chat angedockt' : 'Chat schwebend');
  if (patch.theme === 'system' || patch.theme === 'light' || patch.theme === 'dark') {
    p.theme = patch.theme;
    changed.push({ system: 'Design wie System', light: 'Helles Design', dark: 'Dunkles Design' }[patch.theme]);
  }
  if (patch.voiceEngine === 'edge' || patch.voiceEngine === 'system') (p.voiceEngine = patch.voiceEngine), changed.push(patch.voiceEngine === 'edge' ? 'Stimme: edge-tts' : 'Stimme: Windows');
  if (typeof patch.voice === 'string' && /^[a-z]{2,3}-[A-Z]{2,4}(-[A-Za-z]+)?-[A-Za-z]+Neural$/.test(patch.voice)) (p.voice = patch.voice), changed.push(`Stimme ${patch.voice}`);
  if (typeof patch.voiceRate === 'number') (p.voiceRate = clamp(Math.round(patch.voiceRate), -50, 100)), changed.push(`Sprechtempo ${p.voiceRate}%`);
  if (typeof patch.voiceAuto === 'boolean') (p.voiceAuto = patch.voiceAuto), changed.push(patch.voiceAuto ? 'Antworten vorlesen an' : 'Antworten vorlesen aus');
  for (const k of ['canvasOpen', 'leftPanel', 'rightPanel', 'sidebarCollapsed'] as const) {
    if (typeof patch[k] === 'boolean') (p[k] = patch[k] as boolean), changed.push(k);
  }
  localStorage.setItem(KEY, JSON.stringify(p));
  applyPrefs(p);
  window.dispatchEvent(new Event('nova:prefs-changed'));
  return changed;
}

/** Stores a lasting preference of the user in the agent profile. */
export async function remember(note: string): Promise<boolean> {
  const { profile } = await getProfile();
  const next = addStylePreference(profile, note);
  if (next === profile) return false;
  await saveProfile(next, `Gemerkt: ${note.slice(0, 80)}`);
  return true;
}

/** Moves the old free-text memory into profile.stylePreferences (once). */
export async function migrateMemoryToProfile(): Promise<void> {
  const p = loadPrefs();
  if (!p.memory?.trim()) return;
  const { profile } = await getProfile();
  await saveProfile(migrateMemory(profile, p.memory), 'Alte Anweisungen übernommen');
  delete p.memory;
  localStorage.setItem(KEY, JSON.stringify(p));
}

function hexToRgb(h: string) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const darkQuery = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);

/** The theme actually shown ('system' resolved against the OS setting). */
export function resolvedTheme(p: UiPrefs = loadPrefs()): 'light' | 'dark' {
  if (p.theme === 'light' || p.theme === 'dark') return p.theme;
  return darkQuery()?.matches ? 'dark' : 'light';
}

let watchingSystem = false;
function watchSystemTheme() {
  if (watchingSystem) return;
  watchingSystem = true;
  darkQuery()?.addEventListener?.('change', () => {
    if ((loadPrefs().theme ?? 'system') === 'system') {
      applyPrefs();
      window.dispatchEvent(new Event('nova:prefs-changed'));
    }
  });
}

export function applyPrefs(p: UiPrefs = loadPrefs()) {
  const root = document.documentElement;
  const r = root.style;
  const set = (k: string, v?: string) => (v === undefined ? r.removeProperty(k) : r.setProperty(k, v));
  root.dataset.theme = resolvedTheme(p);
  watchSystemTheme();
  if (p.accent && HEX.test(p.accent)) {
    const [R, G, B] = hexToRgb(p.accent);
    const d = (v: number) => Math.round(v * 0.81);
    set('--accent', p.accent);
    set('--accent-2', p.accent);
    set('--accent-deep', `rgb(${d(R)}, ${d(G)}, ${d(B)})`);
    set('--accent-soft', `rgba(${R}, ${G}, ${B}, 0.14)`);
  } else ['--accent', '--accent-2', '--accent-deep', '--accent-soft'].forEach((k) => set(k));
  if (p.glass !== undefined) {
    set('--glass', `rgba(120, 120, 120, ${(0.04 + p.glass * 0.12).toFixed(3)})`);
    set('--blur', `blur(${Math.round(6 + p.glass * 22)}px)`);
  } else ['--glass', '--blur'].forEach((k) => set(k));
  set('--radius', p.radius !== undefined ? `${p.radius}px` : undefined);
  set('--radius-sm', p.radius !== undefined ? `${Math.max(0, p.radius - 2)}px` : undefined);
  set('--chat-w', `${p.chatWidth ?? 400}px`);
}
