import { toolSchemas, type Action } from './tools';

/**
 * Code-level gate for what the model may change: NOVA must never touch the
 * canvas (or its own look/profile) unless the user clearly asked for it.
 * The prompt asks for this too, but small local models ignore it sometimes.
 */

// Imperative verbs that ask for something to be made or changed (German + English).
const BUILD_RE = new RegExp(
  [
    String.raw`\b(erstell|bau|gestalt|entwirf|entwerf|zeichne|skizzier|leg\w*\b[^.?!]{0,80}\ban\b|anlegen|füg|fueg|hinzu|ergänz|ergaenz|änder|aender|verschieb|verschieben|vergrößer|vergroesser|verkleiner|skalier|dreh|lösch|loesch|entfern|ersetz|setz|platzier|positionier|richt\w*\s+aus|ausricht|färb|faerb|umfärb|tausch|animier|extrudier|dupliz|kopier|gruppier|anordn|ordne|verteil|layoute|stell\w*\s+\w*\s*(dar|um)|import|exportier)\w*`,
    String.raw`\bmach(e)?\b`,
    String.raw`(^\s*(please\s+)?|\b(can|could|would)\s+you\s+(please\s+)?)(create|build|design|draw|make|add|insert|change|edit|move|resize|scale|rotate|delete|remove|replace|place|align|color|colour|animate|extrude|duplicate|group|arrange|render)\b`,
    String.raw`\b(neue[nrsm]?|noch\s+(ein|eine|einen))\s+(button|frame|seite|page|screen|rechteck|kreis|text|logo|icon|karte|card|section|header|footer|navigation|komponente|objekt|form|layout|landing\s*page|website|banner|poster|flyer)\b`,
  ].join('|'),
  'i',
);

// Questions *about* how to do something are not requests to do it.
const HOWTO_RE = /^\s*(wie|how)\s+(kann|könnte|koennte|mache|erstelle|baue|do|can|should)\s+(ich|man|i|you)\b/i;

// Talking about NOVA itself: allowed to adapt its own look or profile.
const SELF_RE = /\b(nova|dich|dein\w*|yourself|your)\b[\s\S]*\b(anpass|optimier|verbesser|änder|aender|einstell|stell|merk|aussehen|farbe|akzent|theme|modus|profil|regel|lern)\w*|\b(anpass|optimier|verbesser|merk)\w*\b[\s\S]*\b(dich|dein\w*|nova)\b/i;

const DOC_TOOLS = new Set<string>(Object.keys(toolSchemas));
const SELF_TOOLS = new Set(['set_ui', 'update_profile']);

/** True when the user asks NOVA to create or change something in the project. */
export function wantsCanvasChange(request: string): boolean {
  const t = request.trim();
  if (!t || HOWTO_RE.test(t)) return false;
  return BUILD_RE.test(t);
}

/** True when the user asks NOVA to adapt itself (look, rules, profile). */
export function wantsSelfChange(request: string): boolean {
  return SELF_RE.test(request) || wantsCanvasChange(request);
}

export interface ActionGate {
  canvas: boolean;
  self: boolean;
}

export const gateFor = (request: string): ActionGate => ({ canvas: wantsCanvasChange(request), self: wantsSelfChange(request) });

/** Splits actions into the ones the request allows and the ones it does not. */
export function filterActions(actions: Action[], gate: ActionGate): { allowed: Action[]; blocked: Action[] } {
  const allowed: Action[] = [];
  const blocked: Action[] = [];
  for (const a of actions) {
    const ok = DOC_TOOLS.has(a.tool) ? gate.canvas : SELF_TOOLS.has(a.tool) ? gate.self : true;
    (ok ? allowed : blocked).push(a);
  }
  return { allowed, blocked };
}

/** Line added to the user turn when the canvas is locked for this request. */
export const NO_CANVAS_HINT =
  '(HINWEIS: Der Nutzer hat nichts zum Bauen oder Ändern verlangt. Antworte nur mit Text, ohne nova-Block und ohne Leinwand-Aktionen.)';
