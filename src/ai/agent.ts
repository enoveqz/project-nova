import { z } from 'zod';
import { toolDescriptions, toolSchemas, type Action, type ActionResult, type ToolName } from './tools';
import type { ChatMessage } from './providers';
import { agentToolCatalog } from './agentTools';
import { profilePrompt, type AgentProfile } from './profile';
import { filterActions, gateFor, NO_CANVAS_HINT } from './intent';

export interface McpToolRef {
  server: string;
  name: string;
  description: string;
  params: string;
}

export interface PromptExtras {
  mcpTools?: McpToolRef[];
  /** Legacy free-text instructions (before the agent profile existed). */
  memory?: string;
  /** The self-improving agent profile (persona, rules, preferences, tool switches). */
  profile?: AgentProfile;
  /** Pre-formatted "ÄNDERUNGEN DES NUTZERS …" block for the next user turn. */
  userChanges?: string;
  /** Matching passages from the user's knowledge library for this request. */
  knowledge?: string;
}

/** App-level tools (not part of the document): NOVA can adapt itself. */
export const APP_TOOLS = ['set_ui', 'remember'] as const;

// First sentence; ignores abbreviations like "z. B." (single letter before the dot).
const firstSentence = (s: string) => (s.match(/^.*?(?<!\b[a-zA-Z])[.!?](?=\s|$)/)?.[0] ?? s).trim();

/** Optional style params shared by the create_* tools, abbreviated as "…stil" in the catalog. */
const STYLE_PARAMS = ['name', 'parentId', 'fill', 'stroke', 'strokeWidth', 'opacity', 'rotation', 'shadow'];

function paramStr(name: string, s: any, required: boolean): string {
  let t = '';
  const opts = s?.anyOf ?? [s];
  const en = opts.find((o: any) => o?.enum)?.enum;
  if (en) t = `:${en.join('|')}`;
  else if (opts.some((o: any) => o?.prefixItems)) t = ':[x,y,z]';
  else if (opts.some((o: any) => o?.type === 'array')) t = '[]';
  return `${name}${required ? '' : '?'}${t}`;
}

/** One short line per document tool: required params first, optional with "?". */
export function compactCatalog(): string {
  return (Object.keys(toolSchemas) as ToolName[])
    .map((k) => {
      const js = z.toJSONSchema(toolSchemas[k], { io: 'input', unrepresentable: 'any' }) as any;
      const req: string[] = js.required ?? [];
      const props = Object.entries(js.properties ?? {}) as [string, any][];
      const style = STYLE_PARAMS.every((sp) => props.some(([p]) => p === sp) && !req.includes(sp));
      const ordered = [...props.filter(([p]) => req.includes(p)), ...props.filter(([p]) => !req.includes(p) && !(style && STYLE_PARAMS.includes(p)))];
      const desc = toolDescriptions[k] ? ` – ${firstSentence(toolDescriptions[k])}` : '';
      const params = ordered.map(([p, sc]) => paramStr(p, sc, req.includes(p)));
      if (style) params.push('…stil');
      return `- ${k}(${params.join(', ')})${desc}`;
    })
    .concat('  (…stil = name?, parentId?, fill?, stroke?, strokeWidth?, opacity?, rotation?, shadow?{x,y,blur,color})')
    .join('\n');
}

const MEGA_RE = /mega[\s-]?prompt|ausf(ü|ue)hrliche[nrs]?\s+prompt|detaillierte[nrs]?\s+prompt|gro(ß|ss)e[nrs]?\s+prompt/i;

/** True when the user asks for a Mega-Prompt (long structured prompt). */
export const isMegaPromptRequest = (text: string) => MEGA_RE.test(text);

export const MEGA_PROMPT_REMINDER =
  '(HINWEIS: Schreibe jetzt einen ausführlichen Mega-Prompt in Markdown mit den Abschnitten Rolle, Ziel, Kontext, Anforderungen, Stil, Einschränkungen, Ausgabeformat, Qualitätskriterien, Beispiele. Konkret und direkt verwendbar. Kein nova-Block.)';

export function systemPrompt(extras: PromptExtras = {}): string {
  const p = extras.profile;
  const mcpOn = p ? p.tools.mcp : true;
  const webOn = p ? p.tools.web : false;
  const mcp =
    mcpOn && extras.mcpTools?.length
      ? `\nMCP (externe Programme, z. B. Blender; Aufruf als {"tool":"mcp.<server>.<werkzeug>","args":{…}}, der Nutzer bestätigt, du bekommst das Ergebnis zurück):\n${extras.mcpTools
          .map((t) => `- mcp.${t.server}.${t.name}(${t.params}): ${t.description}`)
          .join('\n')}`
      : '';
  const memory = extras.memory?.trim() ? `\n\nANWEISUNGEN DES NUTZERS (immer beachten):\n${extras.memory.trim().slice(0, 4000)}` : '';
  const head = p ? profilePrompt(p) : 'Du bist NOVA, Kreativpartner und Assistent eines Designers.';
  return `${head}${memory}

Du arbeitest in NOVA, einer Kreativ-App mit unendlicher 2D-Leinwand und 3D-Szene.

SO ARBEITEST DU
- Du bist in erster Linie ein normaler, sehr guter Chat-Assistent: Fragen beantworten, erklären, Texte schreiben, planen, Feedback geben.
- Antworte in der Sprache des Nutzers KURZ UND KNAPP (1–4 Sätze), ohne Einleitung und ohne Wiederholung der Frage. Ausführlich (Markdown, Listen, Überschriften) nur, wenn der Nutzer Details, eine Erklärung, eine Liste, Schritte oder einen Mega-Prompt verlangt.
- Beende Antworten NIE mit Angeboten oder Rückfragen wie „Soll ich das bauen?“, „Möchtest du, dass ich …?“ oder „Sag Bescheid, wenn …“. Frag nur nach, wenn es ohne Antwort wirklich nicht geht.
- Einen nova-Block schreibst du NUR, wenn der Nutzer klar etwas im Projekt erstellt oder geändert haben will (gestalten, bauen, anlegen, ändern, löschen, anordnen) oder ein Werkzeug nötig ist (Websuche, Profil, NOVA anpassen, MCP). Bei Fragen, Ideen, Meinungen, Texten: kein Block.
- Mega-Prompt: Will der Nutzer einen „Mega-Prompt“ oder ausführlichen Prompt, schreibe einen langen, strukturierten Prompt in Markdown mit den Abschnitten Rolle, Ziel, Kontext, Anforderungen, Stil, Einschränkungen, Ausgabeformat, Qualitätskriterien, Beispiele. Kein nova-Block.
- Der Nutzer arbeitet mit dir zusammen: Ändert er etwas von Hand, steht es unter ÄNDERUNGEN DES NUTZERS. Der aktuelle KONTEXT ist immer der Ausgangsstand. Mach seine Änderungen nie rückgängig.

AKTIONSBLOCK (genau einer, am Ende der Antwort)
\`\`\`nova
{"actions":[{"tool":"create_frame","ref":"page","args":{"name":"Landing Page","x":0,"y":0,"width":1440,"height":1024,"fill":"#0e0e0e"}},
 {"tool":"create_text","args":{"parentId":"$page","x":120,"y":160,"text":"Titel","fontSize":96,"fontWeight":700,"color":"#ffffff"}}]}
\`\`\`
- "ref" benennt ein neues Objekt, spätere Aktionen nutzen "$name" (als parentId oder id). Bestehende Objekte über ihre id aus dem KONTEXT. „das“/„die Auswahl“ = die [AUSGEWÄHLT]-Objekte.
- Ändere gezielt (update_object, set_color, set_typography, move_object, resize_object), statt neu zu bauen.
- Pixel, absolute Seitenkoordinaten (auch in Frames), x nach rechts, y nach unten, Position = linke obere Ecke. Neues in den sichtbaren Bereich oder rechts neben Bestehendes.
- Gestalte professionell: klares Raster, Abstände in 8er-Schritten, starke Typo-Hierarchie, 2–3 Akzentfarben, guter Kontrast, sinnvolle Namen. Fotos: Platzhalter-Rechteck mit Verlauf, Name „Bild: …“. Icons/Logos: create_svg.
- Farben: #RRGGBB oder rgba(). Verlauf als fill: {"gradient":{"angle":135,"stops":[{"offset":0,"color":"#1a1a1a"},{"offset":1,"color":"#5a5a5a"}]}}
- Ergebnisse von Web-, Profil- und MCP-Werkzeugen bekommst du in der nächsten Nachricht. Dann antworte kurz ohne Block oder mach mit einem neuen Block weiter.

WERKZEUGE (? = optional)
${compactCatalog()}
- set_ui(accent?, glass?:0..1, radius?:0..24, chatWidth?:320..900, chatDocked?, voiceAuto?, voice?, voiceRate?:-50..100) – ändert Aussehen und Stimme von NOVA (voiceAuto = Antworten vorlesen).
- remember(note) – merkt sich eine Vorliebe des Nutzers dauerhaft.
${agentToolCatalog(webOn)}${mcp}

BEISPIELE
Nutzer: Welche Schrift passt zu einem Architekturbüro?
NOVA: Eine klare Grotesk wie Inter oder Neue Haas Grotesk, für Headlines gern schmal und mit engem Zeichenabstand. Wirkt präzise und ruhig.

Nutzer: Leg mir einen schwarzen Button „Kontakt“ an.
NOVA: Schwarzer Pill-Button mit weißer Schrift.
\`\`\`nova
{"actions":[{"tool":"create_rectangle","args":{"name":"Button Kontakt","x":120,"y":120,"width":160,"height":48,"radius":24,"fill":"#111111"}},{"tool":"create_text","args":{"name":"Label Kontakt","x":163,"y":133,"text":"Kontakt","fontSize":16,"fontWeight":600,"color":"#ffffff"}}]}
\`\`\``;
}

export function userTurn(request: string, context: string, userChanges = '', knowledge = ''): string {
  const changes = userChanges.trim() ? `\n\n${userChanges.trim()}` : '';
  const kb = knowledge.trim() ? `\n\nWISSEN AUS DER BIBLIOTHEK (nutze es nur, wenn es zur Anfrage passt; nenne die Quelle kurz):\n${knowledge.trim()}` : '';
  const mega = isMegaPromptRequest(request) ? `\n\n${MEGA_PROMPT_REMINDER}` : !gateFor(request).canvas ? `\n\n${NO_CANVAS_HINT}` : '';
  return `KONTEXT (aktueller Projektzustand):\n${context}${changes}${kb}\n\nANFRAGE:\n${request}${mega}`;
}

export function followUpTurn(results: ActionResult[], context: string): string {
  const lines = results.map((r) => `${r.ok ? '✓' : '✗'} ${r.tool}${r.ref ? ` (${r.ref})` : ''}${r.id ? ` → ${r.id}` : ''}: ${r.message}`);
  const outputs = results.filter((r) => r.output).map((r) => `--- Ausgabe ${r.tool} ---\n${r.output}`);
  const tail = outputs.length
    ? 'Nutze diese Ausgaben: Mach mit einem neuen nova-Block weiter, wenn noch Schritte fehlen, oder antworte abschließend kurz ohne Codeblock. Wiederhole keine erfolgreichen Aktionen.'
    : 'Korrigiere NUR die fehlgeschlagenen Aktionen mit einem neuen nova-Codeblock. Wiederhole keine erfolgreichen Aktionen.';
  return `ERGEBNISSE deiner Aktionen:\n${lines.join('\n')}${outputs.length ? `\n\n${outputs.join('\n\n')}` : ''}\n\nAKTUELLER KONTEXT:\n${context}\n\n${tail}`;
}

/** Shrinks older turns so the history fits a small local context window. */
export function compactHistory(msgs: ChatMessage[]): ChatMessage[] {
  return msgs.map((m, i) => {
    if (m.role !== 'user' || i === msgs.length - 1) return m;
    if (m.content.startsWith('KONTEXT'))
      return { ...m, content: m.content.replace(/^KONTEXT[\s\S]*?\n\nANFRAGE:\n/, '').replace(/\n\n\(HINWEIS: [\s\S]*$/, '') };
    if (m.content.startsWith('ERGEBNISSE')) {
      const c = m.content.replace(/\n\nAKTUELLER KONTEXT:\n[\s\S]*$/, '');
      return { ...m, content: c.length > 1500 ? c.slice(0, 1500) + ' …' : c };
    }
    return m;
  });
}

/** Extracts the action list from a model reply. Tolerates common formatting slips. */
export function parseActions(text: string): { actions: Action[]; error?: string } {
  const blocks = [...text.matchAll(/```(?:nova|json)?\s*\n?([\s\S]*?)```/g)].map((m) => m[1].trim());
  // Unterminated block while streaming or from sloppy models.
  if (!blocks.length) {
    const open = text.match(/```(?:nova|json)\s*\n([\s\S]*)$/);
    if (open) blocks.push(open[1].trim());
  }
  const actions: Action[] = [];
  let error: string | undefined;
  for (const b of blocks) {
    if (!b.includes('"tool"')) continue;
    try {
      const j = JSON.parse(b);
      const list = Array.isArray(j) ? j : Array.isArray(j.actions) ? j.actions : null;
      if (!list) throw new Error('kein "actions"-Array');
      for (const a of list) if (a && typeof a === 'object' && typeof a.tool === 'string') actions.push({ tool: a.tool, args: a.args ?? a.arguments ?? a.parameters ?? {}, ref: a.ref });
    } catch (e: any) {
      error = `Aktionsblock ist kein gültiges JSON (${e.message})`;
    }
  }
  return { actions, error };
}

/** Text shown to the user: the reply without the machine-readable block. */
export function visibleText(text: string): string {
  return text
    .replace(/```(?:nova|json)?\s*\n?[\s\S]*?```/g, '')
    .replace(/```(?:nova|json)\s*\n[\s\S]*$/, '')
    .trim();
}

export interface AgentTransport {
  stream: (system: string, messages: ChatMessage[], onText: (t: string) => void, signal: AbortSignal) => Promise<string>;
}

export interface AgentCallbacks {
  context: () => string;
  execute: (actions: Action[]) => ActionResult[] | Promise<ActionResult[]>;
  onAssistantText: (text: string, round: number) => void;
  onResults: (results: ActionResult[], round: number) => void;
  /** Actions dropped because the request did not ask for them (not executed). */
  onBlocked?: (actions: Action[], round: number) => void;
  /** Fresh prompt extras after the model changed its own profile (update_profile). */
  refreshExtras?: () => PromptExtras | Promise<PromptExtras>;
}

/**
 * One user request: stream the reply, execute its actions, and give the model
 * one chance to repair failed actions. Returns the updated chat history.
 */
export async function runAgent(
  transport: AgentTransport,
  history: ChatMessage[],
  request: string,
  cb: AgentCallbacks,
  signal: AbortSignal,
  maxRounds = 6,
  extras: PromptExtras = {},
): Promise<ChatMessage[]> {
  let sys = systemPrompt(extras);
  let repairs = 0;
  const gate = gateFor(request);
  const msgs: ChatMessage[] = [...history, { role: 'user', content: userTurn(request, cb.context(), extras.userChanges, extras.knowledge) }];
  for (let round = 0; round < maxRounds; round++) {
    let acc = '';
    const full = await transport.stream(sys, msgs, (t) => {
      acc += t;
      cb.onAssistantText(acc, round);
    }, signal);
    msgs.push({ role: 'assistant', content: full });
    const parsed = parseActions(full);
    // Hard gate: canvas/self changes only when the user asked for them, whatever the model wrote.
    const { allowed: actions, blocked } = filterActions(parsed.actions, gate);
    const error = blocked.length && !actions.length ? undefined : parsed.error;
    if (blocked.length) cb.onBlocked?.(blocked, round);
    if (!actions.length && !error) break;
    const results = actions.length ? await cb.execute(actions) : [];
    if (error) results.push({ tool: '(parser)', ok: false, message: error });
    cb.onResults(results, round);
    // A changed profile applies from the very next round on.
    if (cb.refreshExtras && results.some((r) => r.ok && r.tool === 'update_profile')) sys = systemPrompt({ ...extras, ...(await cb.refreshExtras()) });
    const hasOutput = results.some((r) => r.output);
    const failed = results.some((r) => !r.ok);
    if (signal.aborted || (!hasOutput && !failed)) break;
    // Repairs are limited to one round; tool outputs (web, profile, MCP) may chain for more rounds.
    if (!hasOutput && repairs++ >= 1) break;
    if (round + 1 < maxRounds) msgs.push({ role: 'user', content: followUpTurn(results, cb.context()) });
  }
  // Keep history compact: older context dumps are replaced by the bare request.
  return compactHistory(msgs);
}
