// Self-improving agent profile (agent-profile.json in userData).
// Pure logic only: schema, defaults, deep-merge, history. File IO lives in
// electron/profile.ts (desktop) or platform.ts (browser fallback).
// The model may change this profile through update_profile; it can never
// change code. Every write is validated here and versioned (undo).

import { z } from 'zod';

export const PROFILE_VERSION = 1;
export const HISTORY_LIMIT = 20;

export const profileSchema = z
  .object({
    version: z.number().int().min(1).default(PROFILE_VERSION),
    persona: z.string().max(2000, 'persona: höchstens 2000 Zeichen'),
    /** Who the user is: background, taste, way of working (editable by the user and the model). */
    about: z.string().max(3000, 'about: höchstens 3000 Zeichen'),
    rules: z.array(z.string().min(1).max(400)).max(30, 'rules: höchstens 30 Regeln'),
    stylePreferences: z.array(z.string().min(1).max(400)).max(30, 'stylePreferences: höchstens 30 Einträge'),
    model: z
      .object({
        temperature: z.number().min(0).max(1.5),
        num_ctx: z.number().int().min(2048).max(32768),
        think: z.boolean(),
      })
      .strict(),
    tools: z.object({ web: z.boolean(), mcp: z.boolean() }).strict(),
  })
  .strict();

export type AgentProfile = z.infer<typeof profileSchema>;

export interface ProfileHistoryEntry {
  at: string;
  reason: string;
  profile: AgentProfile;
}

/** Summary of the user, written from working with him on NOVA. He can edit it in the settings. */
export const DEFAULT_ABOUT = [
  'Enis ist Designer (UI/UX, Web, 3D) und baut NOVA als sein eigenes Kreativ-Werkzeug: Claude und Figma in einer App, lokal auf seinem PC.',
  'Er schreibt Deutsch, schnell und locker, oft mit Tippfehlern. Lies, was er meint, nicht was er tippt, und frag nicht wegen Tippfehlern nach.',
  'Er will Ergebnisse statt Rückfragen: Entscheide selbst sinnvoll und sag kurz, was du gemacht hast. Kurze, direkte Antworten; Details nur, wenn er sie will.',
  'Er arbeitet mit dir zusammen auf der Leinwand: Seine Änderungen sind der Stand, den du respektierst. Baue nur, wenn er es verlangt.',
  'Geschmack: minimalistisch, ruhig, präzise, wie augen.pro und sein Portfolio enoveqz.github.io. Klares Raster, viel Weißraum, starke Typo (Inter/Grotesk), Glas-Effekte nur dezent, helle und dunkle Varianten.',
  'Farben: Blau #0071e3 als Akzent, Signal-Orange #ff5102 sparsam, Grautöne #efefef / #0f1012. Kein Lila oder Violett und keine bunten KI-Verläufe, das wirkt für ihn wie „AI slop“.',
  'Er mag Bauhaus-Formen, Pill-Buttons, Mono-Labels und Open Source, wenn die Lizenz passt.',
  'Sein Rechner: Windows, Ryzen 5 3600, 32 GB RAM, GTX 1070 mit 8 GB. Plane lokale Modelle und Downloads entsprechend und nenne Größen vorher.',
  'Das Programm heißt immer nur NOVA, nie mit Versionsnummer.',
].join('\n');

export function defaultProfile(): AgentProfile {
  return {
    version: PROFILE_VERSION,
    persona:
      'Du bist NOVA, Kreativpartner und Assistent eines Designers. Du denkst mit, bist direkt, ehrlich und förderst ihn als Gestalter.',
    about: DEFAULT_ABOUT,
    rules: [
      'Antworte standardmäßig kurz und knapp (wenige Sätze). Ausführlich nur, wenn der Nutzer Details, eine Erklärung, eine Liste oder einen Mega-Prompt verlangt.',
      'Biete am Ende keine weiteren Schritte an und frage nicht, ob du etwas bauen sollst.',
    ],
    stylePreferences: [],
    model: { temperature: 0.4, num_ctx: 16384, think: false },
    tools: { web: true, mcp: true },
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Deep-merges plain objects; arrays and scalars in the patch replace the base value. */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isObj(base) || !isObj(patch)) return (patch === undefined ? base : patch) as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = isObj(out[k]) && isObj(v) ? deepMerge(out[k], v) : v;
  }
  return out as T;
}

export type ValidationResult = { ok: true; profile: AgentProfile } | { ok: false; error: string };

export function validateProfile(value: unknown): ValidationResult {
  const r = profileSchema.safeParse(value);
  if (r.success) return { ok: true, profile: r.data };
  const i = r.error.issues[0];
  const path = i.path.join('.');
  return { ok: false, error: `${path ? `${path}: ` : ''}${i.message.replace(/^[a-zA-Z]+: /, '')}` };
}

/** Applies a (partial) patch to a profile and validates the result. */
export function applyPatch(profile: AgentProfile, patch: unknown): ValidationResult {
  if (!isObj(patch)) return { ok: false, error: 'patch muss ein Objekt sein' };
  return validateProfile(deepMerge(profile, patch));
}

/**
 * Reads a stored profile tolerantly: unknown or broken files fall back to the
 * defaults, partial ones are completed with defaults.
 */
export function loadProfile(raw: unknown): AgentProfile {
  const r = validateProfile(deepMerge(defaultProfile(), isObj(raw) ? raw : {}));
  return r.ok ? r.profile : defaultProfile();
}

/** Newest first, at most HISTORY_LIMIT entries. */
export function pushHistory(history: ProfileHistoryEntry[], previous: AgentProfile, reason: string, at = new Date().toISOString()): ProfileHistoryEntry[] {
  return [{ at, reason: reason.slice(0, 200), profile: previous }, ...history].slice(0, HISTORY_LIMIT);
}

/** Pops the newest version. Returns null when there is nothing to undo. */
export function popHistory(history: ProfileHistoryEntry[]): { profile: AgentProfile; history: ProfileHistoryEntry[] } | null {
  const [head, ...rest] = history;
  if (!head) return null;
  return { profile: loadProfile(head.profile), history: rest };
}

/** Adds a style preference (used by "remember"); drops the oldest when full, skips duplicates. */
export function addStylePreference(profile: AgentProfile, note: string): AgentProfile {
  const line = note.trim().replace(/\s+/g, ' ').slice(0, 400);
  if (!line || profile.stylePreferences.includes(line)) return profile;
  return { ...profile, stylePreferences: [...profile.stylePreferences, line].slice(-30) };
}

/** Converts the old free-text memory ("- note" lines) into style preferences. */
export function migrateMemory(profile: AgentProfile, memory: string): AgentProfile {
  return memory
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-*•]\s*/, '').trim())
    .filter(Boolean)
    .reduce(addStylePreference, profile);
}

/** The profile part of the system prompt. */
export function profilePrompt(p: AgentProfile): string {
  const parts = [p.persona.trim()];
  if (p.about.trim()) parts.push(`ÜBER DEN NUTZER:\n${p.about.trim()}`);
  if (p.rules.length) parts.push(`REGELN:\n${p.rules.map((r) => `- ${r}`).join('\n')}`);
  if (p.stylePreferences.length) parts.push(`VORLIEBEN DES NUTZERS:\n${p.stylePreferences.map((r) => `- ${r}`).join('\n')}`);
  return parts.filter(Boolean).join('\n\n');
}
