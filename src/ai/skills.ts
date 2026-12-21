// Skills: slash commands in the chat. A skill hands the request straight to one
// subagent with a fixed brief, so "/recherche …" always gives a sourced report and
// "/kritik" always an honest review, no matter how the main model feels today.

import { researchTask, type SubagentId } from './subagents';

export interface Skill {
  command: string;
  aliases: string[];
  label: string;
  hint: string;
  agent: SubagentId;
  rounds?: number;
  /** Adds the current canvas description to the task (for reviews of the work). */
  withCanvas?: boolean;
  task: (input: string) => string;
}

export const SKILLS: Skill[] = [
  {
    command: 'recherche',
    aliases: ['research', 'deep'],
    label: 'Deep Research',
    hint: 'gründlicher Bericht mit Quellen aus Web und Bibliothek',
    agent: 'research',
    rounds: 8,
    task: researchTask,
  },
  {
    command: 'text',
    aliases: ['schreib', 'copy'],
    label: 'Text schreiben',
    hint: 'fertige Copy, Headlines, Mails, Konzepte',
    agent: 'writer',
    task: (s) => s,
  },
  {
    command: 'kritik',
    aliases: ['feedback', 'review'],
    label: 'Ehrliche Kritik',
    hint: 'Review mit konkreten Verbesserungen (ohne Text: das aktuelle Design)',
    agent: 'critic',
    withCanvas: true,
    task: (s) => s || 'Bewerte das aktuelle Design auf der Leinwand.',
  },
  {
    command: 'plan',
    aliases: ['konzept'],
    label: 'Design-Plan',
    hint: 'Raster, Abschnitte, Typo und Farben, bevor gebaut wird',
    agent: 'designer',
    task: (s) => s,
  },
];

export interface SkillCall {
  skill: Skill;
  input: string;
}

/** "/kritik das Logo" → {skill: critic, input: "das Logo"}; anything else → null. */
export function parseSkill(text: string): SkillCall | null {
  const m = text.trim().match(/^\/([a-zäöüß]+)(?:\s+([\s\S]*))?$/i);
  if (!m) return null;
  const name = m[1].toLowerCase();
  const skill = SKILLS.find((s) => s.command === name || s.aliases.includes(name));
  if (!skill) return null;
  const input = (m[2] ?? '').trim();
  if (!input && !skill.withCanvas) return null;
  return { skill, input };
}

/** Skills that match what the user has typed so far ("/re" → recherche). */
export function skillSuggestions(text: string): Skill[] {
  const m = text.match(/^\/([a-zäöüß]*)$/i);
  if (!m) return [];
  const q = m[1].toLowerCase();
  return SKILLS.filter((s) => s.command.startsWith(q) || s.aliases.some((a) => a.startsWith(q)));
}
