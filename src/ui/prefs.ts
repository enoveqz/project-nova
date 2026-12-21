// User interface preferences and the assistant's memory. Stored locally,
// changed by the user in Settings or by the assistant via set_ui / remember.

export interface UiPrefs {
  accent?: string;
  glass?: number;
  radius?: number;
  chatWidth?: number;
  chatDocked?: boolean;
  memory?: string;
}

const KEY = 'nova.prefs';
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const HEX = /^#[0-9a-fA-F]{6}$/;

export function loadPrefs(): UiPrefs {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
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
  if (typeof patch.memory === 'string') (p.memory = patch.memory.slice(0, 4000)), changed.push('Anweisungen');
  localStorage.setItem(KEY, JSON.stringify(p));
  applyPrefs(p);
  window.dispatchEvent(new Event('nova:prefs-changed'));
  return changed;
}

export function remember(note: string) {
  const p = loadPrefs();
  const line = note.trim().replace(/\s+/g, ' ').slice(0, 400);
  if (!line) return;
  const memory = [p.memory?.trim(), `- ${line}`].filter(Boolean).join('\n').slice(-4000);
  updatePrefs({ memory });
}

function hexToRgb(h: string) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function applyPrefs(p: UiPrefs = loadPrefs()) {
  const r = document.documentElement.style;
  const set = (k: string, v?: string) => (v === undefined ? r.removeProperty(k) : r.setProperty(k, v));
  if (p.accent && HEX.test(p.accent)) {
    const [R, G, B] = hexToRgb(p.accent);
    set('--accent', p.accent);
    set('--accent-2', p.accent);
    set('--accent-deep', `rgb(${Math.round(R * 0.62)}, ${Math.round(G * 0.62)}, ${Math.round(B * 0.85)})`);
    set('--accent-soft', `rgba(${R}, ${G}, ${B}, 0.16)`);
  } else ['--accent', '--accent-2', '--accent-deep', '--accent-soft'].forEach((k) => set(k));
  if (p.glass !== undefined) {
    set('--glass', `rgba(120, 120, 120, ${(0.04 + p.glass * 0.16).toFixed(3)})`);
    set('--blur', `blur(${Math.round(6 + p.glass * 22)}px) saturate(120%)`);
  } else ['--glass', '--blur'].forEach((k) => set(k));
  set('--radius', p.radius !== undefined ? `${p.radius}px` : undefined);
  set('--radius-sm', p.radius !== undefined ? `${Math.max(0, p.radius - 2)}px` : undefined);
  set('--chat-w', `${p.chatWidth ?? 440}px`);
}
