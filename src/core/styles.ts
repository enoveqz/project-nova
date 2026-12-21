// Shared colour and text styles (doc.styles). Nodes link to a style via
// fillStyleId / textStyleId; editing a style updates every linked node.
// Manual edits of fill / typography unlink (see updateNode).

import { uid } from './factory';
import { autoSizeText, isInstance } from './ops';
import type { ColorStyle, NovaDocument, Page, SceneNode, SharedStyle, TextNode, TextStyle } from './types';

export type TextStyleProps = Pick<TextStyle, 'fontFamily' | 'fontSize' | 'fontWeight' | 'lineHeight' | 'letterSpacing'>;

export function getStyle(doc: NovaDocument, id: string | undefined): SharedStyle | undefined {
  return id ? (doc.styles ?? []).find((s) => s.id === id) : undefined;
}

export function createColorStyle(doc: NovaDocument, name: string, color: string): string {
  doc.styles ??= [];
  const st: ColorStyle = { id: uid('style'), name: name || 'Farbe', type: 'color', color };
  doc.styles.push(st);
  return st.id;
}

export function createTextStyle(doc: NovaDocument, name: string, props: TextStyleProps): string {
  doc.styles ??= [];
  const st: TextStyle = {
    id: uid('style'),
    name: name || 'Text',
    type: 'text',
    fontFamily: props.fontFamily,
    fontSize: props.fontSize,
    fontWeight: props.fontWeight,
    lineHeight: props.lineHeight,
    letterSpacing: props.letterSpacing,
  };
  doc.styles.push(st);
  return st.id;
}

/** Creates a style from a node (solid fill → colour style, text → text style) and links the node. */
export function styleFromNode(doc: NovaDocument, page: Page, nodeId: string, kind: 'color' | 'text', name?: string): string {
  const n = page.nodes[nodeId];
  if (!n) throw new Error(`Objekt ${nodeId} existiert nicht`);
  if (kind === 'color') {
    if (n.fill.type !== 'solid') throw new Error('Farbstile brauchen eine einfarbige Füllung');
    const id = createColorStyle(doc, name ?? n.fill.color, n.fill.color);
    n.fillStyleId = id;
    return id;
  }
  if (n.type !== 'text') throw new Error('Textstile brauchen ein Textobjekt');
  const id = createTextStyle(doc, name ?? `${n.fontSize}/${n.fontWeight}`, n);
  n.textStyleId = id;
  return id;
}

function applyToNode(n: SceneNode, st: SharedStyle) {
  if (st.type === 'color') {
    if (n.type === 'line') n.stroke = { type: 'solid', color: st.color };
    else n.fill = { type: 'solid', color: st.color };
    n.fillStyleId = st.id;
  } else if (n.type === 'text') {
    const t = n as TextNode;
    t.fontFamily = st.fontFamily;
    t.fontSize = st.fontSize;
    t.fontWeight = st.fontWeight;
    t.lineHeight = st.lineHeight;
    t.letterSpacing = st.letterSpacing;
    t.textStyleId = st.id;
    if (t.widthMode !== 'fill' && t.widthMode !== 'fixed') autoSizeText(t);
  }
}

/** Links nodes to a style and applies its values. Returns how many nodes changed. */
export function applyStyle(doc: NovaDocument, page: Page, ids: string[], styleId: string): number {
  const st = getStyle(doc, styleId);
  if (!st) throw new Error(`Stil "${styleId}" existiert nicht`);
  let count = 0;
  for (const id of ids) {
    const n = page.nodes[id];
    if (!n || isInstance(n)) continue;
    if (st.type === 'text' && n.type !== 'text') continue;
    applyToNode(n, st);
    count++;
  }
  return count;
}

/** Edits a style and updates all linked nodes on every page. */
export function updateStyle(doc: NovaDocument, styleId: string, patch: Partial<Omit<ColorStyle, 'id' | 'type'>> & Partial<Omit<TextStyle, 'id' | 'type'>>) {
  const st = getStyle(doc, styleId) as any;
  if (!st) throw new Error(`Stil "${styleId}" existiert nicht`);
  for (const [k, v] of Object.entries(patch)) if (v !== undefined && k !== 'id' && k !== 'type') st[k] = v;
  if (Object.keys(patch).every((k) => k === 'name')) return;
  for (const p of doc.pages)
    for (const n of Object.values(p.nodes)) {
      if (st.type === 'color' && n.fillStyleId === styleId) applyToNode(n, st);
      if (st.type === 'text' && n.type === 'text' && n.textStyleId === styleId) applyToNode(n, st);
    }
}

/** Removes a style; linked nodes keep their current look. */
export function deleteStyle(doc: NovaDocument, styleId: string) {
  doc.styles = (doc.styles ?? []).filter((s) => s.id !== styleId);
  for (const p of doc.pages)
    for (const n of Object.values(p.nodes)) {
      if (n.fillStyleId === styleId) delete n.fillStyleId;
      if (n.textStyleId === styleId) delete n.textStyleId;
    }
}
