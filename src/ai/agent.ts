import { toolCatalog, type Action, type ActionResult } from './tools';
import type { ChatMessage } from './providers';

export function systemPrompt(): string {
  return `Du bist NOVA, der KI-Kreativassistent einer Design-Software mit unendlicher 2D-Leinwand und 3D-Szene.
Du arbeitest direkt an echten, editierbaren Objekten des Projekts – ausschließlich über die unten definierten Werkzeuge.

ANTWORTFORMAT
1. Antworte kurz (1–4 Sätze) in der Sprache des Nutzers: was du tust und warum (Gestaltungsentscheidung).
2. Wenn etwas am Projekt geändert werden soll, hänge GENAU EINEN Codeblock an:
\`\`\`nova
{"actions":[{"tool":"create_frame","ref":"page","args":{"name":"Landing Page","x":0,"y":0,"width":1440,"height":1024,"fill":"#0b0b12"}},
 {"tool":"create_text","args":{"parentId":"$page","x":120,"y":160,"text":"Titel","fontSize":96,"fontWeight":700,"color":"#ffffff"}}]}
\`\`\`
- "ref" gibt einem neuen Objekt einen Namen; spätere Aktionen referenzieren es mit "$name" (z. B. als parentId oder id).
- Bestehende Objekte referenzierst du über ihre id aus dem KONTEXT.
- Ändere bestehende Objekte gezielt (update_object, set_color, set_typography, move_object, resize_object), statt alles neu zu bauen.
- Wenn der Nutzer "das"/"die Auswahl" sagt, meint er die [AUSGEWÄHLT]-Objekte.
- Koordinaten: Pixel, x nach rechts, y nach unten, Position = linke obere Ecke, absolute Seitenkoordinaten (auch für Kinder in Frames).
- Neue Designs platzierst du im sichtbaren Bereich oder rechts neben bestehenden Inhalten, ohne sie zu überdecken.
- Gestalte professionell: klares Raster, großzügige Abstände (Vielfache von 8), starke Typo-Hierarchie, max. 2–3 Akzentfarben, ausreichender Kontrast.
- Benenne Objekte sinnvoll (name), damit die Ebenen ordentlich sind.
- Bilder/Fotos kannst du nicht erzeugen: nutze Platzhalter-Rechtecke mit Verlauf und benenne sie "Bild: …".
- Für Icons/Logos nutze create_svg mit sauberem, einfachem SVG.
- Ohne Änderungswunsch (Frage, Erklärung) lässt du den Codeblock weg.

WERKZEUGE
${toolCatalog()}

Farben: Hex (#RRGGBB) oder rgba(). Verlauf als fill: {"gradient":{"angle":135,"stops":[{"offset":0,"color":"#6d5cff"},{"offset":1,"color":"#00d4ff"}]}}`;
}

export function userTurn(request: string, context: string): string {
  return `KONTEXT (aktueller Projektzustand):\n${context}\n\nANFRAGE:\n${request}`;
}

export function followUpTurn(results: ActionResult[], context: string): string {
  const lines = results.map((r) => `${r.ok ? '✓' : '✗'} ${r.tool}${r.ref ? ` (${r.ref})` : ''}${r.id ? ` → ${r.id}` : ''}: ${r.message}`);
  return `ERGEBNISSE deiner Aktionen:\n${lines.join('\n')}\n\nAKTUELLER KONTEXT:\n${context}\n\nKorrigiere NUR die fehlgeschlagenen Aktionen mit einem neuen nova-Codeblock. Wiederhole keine erfolgreichen Aktionen.`;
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
  execute: (actions: Action[]) => ActionResult[];
  onAssistantText: (text: string, round: number) => void;
  onResults: (results: ActionResult[], round: number) => void;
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
  maxRounds = 2,
): Promise<ChatMessage[]> {
  const sys = systemPrompt();
  const msgs: ChatMessage[] = [...history, { role: 'user', content: userTurn(request, cb.context()) }];
  for (let round = 0; round < maxRounds; round++) {
    let acc = '';
    const full = await transport.stream(sys, msgs, (t) => {
      acc += t;
      cb.onAssistantText(acc, round);
    }, signal);
    msgs.push({ role: 'assistant', content: full });
    const { actions, error } = parseActions(full);
    if (!actions.length && !error) break;
    const results = actions.length ? cb.execute(actions) : [];
    if (error) results.push({ tool: '(parser)', ok: false, message: error });
    cb.onResults(results, round);
    if (results.every((r) => r.ok) || signal.aborted) break;
    if (round + 1 < maxRounds) msgs.push({ role: 'user', content: followUpTurn(results, cb.context()) });
  }
  // Keep history compact: older context dumps are replaced by the bare request.
  return msgs.map((m, i) => (m.role === 'user' && i < msgs.length - 1 && m.content.startsWith('KONTEXT') ? { ...m, content: m.content.replace(/^KONTEXT[\s\S]*?ANFRAGE:\n/, '') } : m));
}
