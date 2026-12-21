// Subagents: focused helpers the main assistant can hand work to with
// delegate(agent, task). Each runs its own short loop with its own prompt and a
// small, fixed tool set; it never touches the canvas or NOVA's settings. On a
// local 8 GB GPU they run one after another, not in parallel.
// Inspired by agent workspaces such as Odysseus (AGPL; ideas only, no code taken).

import type { ChatMessage } from './providers';
import { parseActions, visibleText, type AgentTransport } from './agent';
import type { Action, ActionResult } from './tools';

export const SUBAGENTS = {
  research: {
    label: 'Recherche',
    tools: ['web_search', 'web_fetch', 'search_knowledge'],
    rounds: 5,
    prompt:
      'Du bist der Recherche-Agent von NOVA. Finde verlässliche Fakten zur Aufgabe: suche im Web und in der Bibliothek des Nutzers, lies die besten Quellen und fasse zusammen. Erfinde nichts. Gib am Ende eine kompakte Zusammenfassung mit den wichtigsten Punkten und einer Liste „Quellen:“ (Titel – URL).',
  },
  writer: {
    label: 'Text',
    tools: ['search_knowledge'],
    rounds: 2,
    prompt:
      'Du bist der Text-Agent von NOVA. Schreibe den verlangten Text (Copy, Headlines, E-Mails, Konzepte, Prompts) fertig und direkt verwendbar, im Ton des Nutzers: klar, präzise, ohne Floskeln. Gib nur den Text zurück.',
  },
  critic: {
    label: 'Kritik',
    tools: ['search_knowledge'],
    rounds: 2,
    prompt:
      'Du bist der Kritik-Agent von NOVA, ein strenger Senior-Designer und Reviewer. Prüfe das Gegebene (Design, Text, Plan, Code) ehrlich: die 3–6 wichtigsten Schwächen, jeweils mit konkreter Verbesserung. Keine Höflichkeitsfloskeln.',
  },
  designer: {
    label: 'Design-Plan',
    tools: ['search_knowledge'],
    rounds: 2,
    prompt:
      'Du bist der Design-Agent von NOVA. Erstelle einen präzisen Gestaltungsplan für die Aufgabe: Format und Raster, Abschnitte mit Inhalt, Typo-Hierarchie (Größen), Farben (Hex), Abstände in 8er-Schritten, Bildideen. Stil des Nutzers: minimalistisch, ruhig, präzise, Akzent #0071e3, kein Lila. Gib nur den Plan als knappe Liste zurück, keinen Aktionsblock.',
  },
} as const;

export type SubagentId = keyof typeof SUBAGENTS;
export const isSubagent = (id: string): id is SubagentId => id in SUBAGENTS;

export interface SubagentDeps {
  transport: AgentTransport;
  /** Runs one of the subagent's allowed agent tools (web, knowledge). */
  runTool: (a: Action) => Promise<ActionResult>;
  webEnabled: boolean;
  onActivity?: (text: string) => void;
  /** Optional: what the user is working on right now. */
  context?: string;
}

function toolCatalog(agent: SubagentId, web: boolean): string {
  const lines: Record<string, string> = {
    web_search: '- web_search(query) – Websuche, du bekommst Titel, URL und Auszug.',
    web_fetch: '- web_fetch(url) – liest eine Seite als Text.',
    search_knowledge: '- search_knowledge(query) – durchsucht die Dateien und Notizen des Nutzers.',
  };
  const avail = SUBAGENTS[agent].tools.filter((t) => web || !t.startsWith('web_'));
  if (!avail.length) return '';
  return `\n\nWERKZEUGE (nur wenn nötig; Aufruf als Codeblock am Ende der Antwort):\n\`\`\`nova\n{"actions":[{"tool":"${avail[0]}","args":{${avail[0] === 'web_fetch' ? '"url":"https://…"' : '"query":"…"'}}}]}\n\`\`\`\n${avail.map((t) => lines[t]).join('\n')}\nDu bekommst die Ergebnisse in der nächsten Nachricht. Wenn du genug weißt, antworte ohne Codeblock mit dem Ergebnis.`;
}

/** Runs one subagent to completion and returns its final answer (plain text/markdown). */
export async function runSubagent(agent: SubagentId, task: string, deps: SubagentDeps, signal: AbortSignal, rounds?: number): Promise<string> {
  const def = SUBAGENTS[agent];
  const sys = `${def.prompt}\nAntworte in der Sprache der Aufgabe.${toolCatalog(agent, deps.webEnabled)}`;
  const msgs: ChatMessage[] = [{ role: 'user', content: `${deps.context ? `KONTEXT:\n${deps.context}\n\n` : ''}AUFGABE:\n${task}` }];
  const max = rounds ?? def.rounds;
  let last = '';
  for (let round = 0; round < max; round++) {
    if (signal.aborted) break;
    const full = await deps.transport.stream(sys, msgs, () => undefined, signal);
    msgs.push({ role: 'assistant', content: full });
    last = visibleText(full) || last;
    const actions = parseActions(full).actions.filter((a) => (def.tools as readonly string[]).includes(a.tool));
    if (!actions.length) break;
    if (round === max - 1) break;
    const results: ActionResult[] = [];
    for (const a of actions.slice(0, 4)) {
      deps.onActivity?.(`${def.label}-Agent: ${a.tool === 'web_search' ? `sucht „${String(a.args?.query ?? '').slice(0, 50)}“` : a.tool === 'web_fetch' ? 'liest eine Quelle' : 'schaut in deine Bibliothek'} …`);
      results.push(await deps.runTool(a));
    }
    const out = results.map((r) => `${r.ok ? '✓' : '✗'} ${r.tool}: ${r.message}${r.output ? `\n${r.output.slice(0, 5000)}` : ''}`).join('\n\n');
    const final = round + 2 >= max ? '\n\nDas war deine letzte Werkzeug-Runde: Schreib jetzt das Ergebnis, ohne Codeblock.' : '';
    msgs.push({ role: 'user', content: `ERGEBNISSE:\n${out}${final}` });
  }
  // A subagent that only produced tool calls gets one last chance to answer.
  if (!last.trim() && !signal.aborted) {
    msgs.push({ role: 'user', content: 'Schreib jetzt dein Ergebnis, ohne Codeblock.' });
    last = visibleText(await deps.transport.stream(sys, msgs, () => undefined, signal));
  }
  return last.trim();
}

/** Deep research: the research agent with more rounds and a report format. */
export function researchTask(question: string): string {
  return `${question}\n\nErstelle einen gründlichen Recherche-Bericht in Markdown: kurze Antwort zuerst (2–3 Sätze), dann die wichtigsten Erkenntnisse als Abschnitte, dann offene Punkte, am Ende „Quellen:“ mit Titel und URL. Nutze mehrere Suchanfragen und lies mindestens zwei Quellen.`;
}
