// Agent tools that do not touch the document: read-only internet access and
// the self-improving profile. Their results go back to the model as
// ActionResult.output, so it can chain further rounds.

import { z } from 'zod';
import type { Action, ActionResult } from './tools';
import type { AgentProfile } from './profile';
import { formatSearchResults, type SearchResult } from './webparse';

export const AGENT_TOOLS = ['web_search', 'web_fetch', 'update_profile', 'search_knowledge', 'delegate'] as const;
export type AgentToolName = (typeof AGENT_TOOLS)[number];

export const isAgentTool = (a: Action) => (AGENT_TOOLS as readonly string[]).includes(a.tool);

export const agentToolSchemas = {
  web_search: z.object({ query: z.string().min(1).max(300) }),
  web_fetch: z.object({ url: z.string().min(4).max(2000) }),
  update_profile: z.object({ patch: z.record(z.string(), z.any()), reason: z.string().min(1).max(200) }),
  search_knowledge: z.object({ query: z.string().min(1).max(300) }),
  delegate: z.object({ agent: z.enum(['research', 'writer', 'critic', 'designer']), task: z.string().min(3).max(4000) }),
};

export interface AgentToolDeps {
  webEnabled: boolean;
  webSearch: (query: string) => Promise<SearchResult[]>;
  webFetch: (url: string) => Promise<{ url: string; title: string; text: string }>;
  updateProfile: (patch: unknown, reason: string) => Promise<AgentProfile>;
  /** Searches the local knowledge library; returns formatted passages ('' when nothing matches). */
  searchKnowledge?: (query: string) => Promise<string>;
  /** Runs a subagent and returns its answer. */
  delegate?: (agent: 'research' | 'writer' | 'critic' | 'designer', task: string) => Promise<string>;
}

/** Catalog lines for the system prompt (web tools only when internet access is on). */
export function agentToolCatalog(web: boolean): string {
  const lines = [
    '- delegate(agent, task) – gibt eine Teilaufgabe an einen Spezial-Agenten ab und bekommt sein Ergebnis zurück: research (Fakten aus Web und Bibliothek, mit Quellen), writer (fertige Texte), critic (ehrliches Review mit Verbesserungen), designer (Gestaltungsplan vor dem Bauen). Nutze es für größere Aufgaben, nicht für einfache Fragen. Beschreibe die Aufgabe vollständig, der Agent kennt den Chat nicht.',
    '- search_knowledge(query) – durchsucht die Wissens-Bibliothek des Nutzers (seine Dateien, Projekt-Doku, Code). Nutze es bei Fragen zu seinen Projekten, zu NOVA oder zu seinem Stil.',
    '- update_profile(patch, reason) – ändert DEIN Agenten-Profil (persona, about (wer der Nutzer ist), rules[], stylePreferences[], model{temperature,num_ctx,think}, tools{web,mcp}); Arrays werden ersetzt. Nur wenn der Nutzer will, dass du dich anpasst/optimierst. Programmcode kannst und darfst du nicht ändern.',
  ];
  if (web)
    lines.unshift(
      '- web_search(query) – sucht im Internet, du bekommst die Treffer (Titel, URL, Auszug) zurück.',
      '- web_fetch(url) – liest eine öffentliche Seite als Text. Nutze es für Fakten, Aktuelles, Inspiration; nenne Quellen kurz.',
    );
  return lines.join('\n');
}

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u.slice(0, 40);
  }
};

/** Short German label for what a tool call is doing right now (chat activity line). */
export function activityLabel(a: Action): string {
  const args = (a.args ?? {}) as Record<string, unknown>;
  switch (a.tool) {
    case 'web_search':
      return `Sucht im Web: „${String(args.query ?? '').slice(0, 60)}“ …`;
    case 'web_fetch':
      return `Liest ${host(String(args.url ?? ''))} …`;
    case 'update_profile':
      return 'Passt das eigene Profil an …';
    case 'delegate':
      return `${{ research: 'Recherche', writer: 'Text', critic: 'Kritik', designer: 'Design' }[String(args.agent)] ?? 'Spezial'}-Agent arbeitet …`;
    case 'search_knowledge':
      return `Sucht in deiner Bibliothek: „${String(args.query ?? '').slice(0, 60)}“ …`;
    case 'remember':
      return 'Merkt sich das …';
    case 'set_ui':
      return 'Passt NOVA an …';
    default:
      return a.tool.startsWith('mcp.') ? `Ruft ${a.tool.slice(4)} auf …` : 'Plant Änderungen am Projekt …';
  }
}

const err = (e: any) => String(e?.message ?? e);

export async function runAgentTool(a: Action, deps: AgentToolDeps): Promise<ActionResult> {
  const name = a.tool as AgentToolName;
  const parsed = agentToolSchemas[name]?.safeParse(a.args ?? {});
  if (!parsed) return { tool: a.tool, ok: false, message: `Unbekanntes Werkzeug "${a.tool}"` };
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return { tool: a.tool, ok: false, message: `Ungültige Parameter: ${i.path.join('.') || '(args)'} – ${i.message}` };
  }
  const args: any = parsed.data;
  if ((name === 'web_search' || name === 'web_fetch') && !deps.webEnabled)
    return { tool: name, ok: false, message: 'Internetzugriff ist in den Einstellungen ausgeschaltet.' };
  try {
    if (name === 'web_search') {
      const results = await deps.webSearch(args.query);
      return { tool: name, ok: true, message: `„${args.query}“: ${results.length} Treffer`, output: formatSearchResults(args.query, results) };
    }
    if (name === 'web_fetch') {
      const page = await deps.webFetch(args.url);
      return { tool: name, ok: true, message: `${host(page.url)} gelesen`, output: `${page.title ? `Titel: ${page.title}\n` : ''}URL: ${page.url}\n\n${page.text}` };
    }
    if (name === 'delegate') {
      if (!deps.delegate) return { tool: name, ok: false, message: 'Spezial-Agenten sind hier nicht verfügbar.' };
      const label = { research: 'Recherche', writer: 'Text', critic: 'Kritik', designer: 'Design' }[args.agent as string];
      const answer = await deps.delegate(args.agent, args.task);
      return { tool: name, ok: !!answer, message: `${label}-Agent ${answer ? 'fertig' : 'ohne Ergebnis'}`, output: answer ? `Ergebnis des ${label}-Agenten:\n${answer}\n\nNutze das Ergebnis für deine Antwort (oder deinen nova-Block, falls der Nutzer etwas gebaut haben will).` : 'Kein Ergebnis.' };
    }
    if (name === 'search_knowledge') {
      const text = deps.searchKnowledge ? await deps.searchKnowledge(args.query) : '';
      return { tool: name, ok: true, message: text ? `Bibliothek: Treffer zu „${args.query}“` : `Bibliothek: nichts zu „${args.query}“`, output: text || 'Keine passenden Stellen in der Bibliothek.' };
    }
    const next = await deps.updateProfile(args.patch, args.reason);
    // Feedback for the model; also chains a round so it can confirm briefly.
    return {
      tool: name,
      ok: true,
      message: `Profil aktualisiert: ${args.reason}`,
      output: `Profil gespeichert (Rückgängig in den Einstellungen möglich). Aktuelle Regeln:\n${next.rules.map((x) => `- ${x}`).join('\n') || '(keine)'}\nBestätige dem Nutzer kurz, was du geändert hast.`,
    };
  } catch (e) {
    return { tool: name, ok: false, message: err(e) };
  }
}
