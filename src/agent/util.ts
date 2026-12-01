// src/agent/util.ts
// Shared helpers for agent tools: element refs (design decision "Element references"), safe
// attribute writes and compact element descriptions.
import type { Editor } from '../engine/editor/editor';
import { adapterFor } from '../engine/adapters/registry';
import { elementId, type AttrPatch, type Rect } from '../engine/model';
import { byId } from '../engine/defs';
import { fmt } from '../engine/num';
import { emptyReport, sanitize, describeReport } from '../engine/sanitize';
import { InputError, type JSONSchema } from './schema';

export const XLINK = 'http://www.w3.org/1999/xlink';
export const XML_NS = 'http://www.w3.org/XML/1998/namespace';

/** Ref of an element: Curve's session-stable ephemeral id (never written to the document). */
export const refOf = (el: Element): string => elementId(el);

export function requireDoc(editor: Editor): SVGSVGElement {
  if (!editor.doc) throw new InputError('No document is open. Call curve_new_document first.');
  return editor.doc;
}

/** Resolve "e12" (ref) or "#logo" (id) to an element of the open document. */
export function resolve(editor: Editor, key: string, what = 'element'): Element {
  const doc = requireDoc(editor);
  const k = key.trim();
  if (k === 'root' || k === '#root') return doc;
  if (k.startsWith('#')) {
    const el = byId(doc, k.slice(1));
    if (!el) throw new InputError(`No ${what} with id "${k.slice(1)}" in the open document.`);
    return el;
  }
  if (k === refOf(doc)) return doc;
  for (const el of Array.from(doc.querySelectorAll('*'))) if (refOf(el) === k) return el;
  throw new InputError(`No ${what} "${k}" in the open document. Refs change when a document is opened or created; call curve_list_elements for current refs.`);
}

export const resolveAll = (editor: Editor, keys: string[]): Element[] => keys.map((k) => resolve(editor, k));

/** Display name: <title> child, inkscape:label, or id. */
export function nameOf(el: Element): string | undefined {
  const t = Array.from(el.children).find((c) => c.localName === 'title')?.textContent?.trim();
  return t || el.getAttribute('inkscape:label') || el.id || undefined;
}

const round = (r: Rect) => ({ x: Number(fmt(r.x)), y: Number(fmt(r.y)), width: Number(fmt(r.width)), height: Number(fmt(r.height)) });

/** Box in the parent's user space, or undefined for elements without geometry. */
export function boxOf(editor: Editor, el: Element): { x: number; y: number; width: number; height: number } | undefined {
  if (!adapterFor(el)) return undefined;
  try {
    const b = editor.getBox(el)?.box;
    return b && [b.x, b.y, b.width, b.height].every(Number.isFinite) ? round(b) : undefined;
  } catch {
    return undefined;
  }
}

export interface ElementSummary {
  ref: string;
  id?: string;
  tag: string;
  name?: string;
  bbox?: { x: number; y: number; width: number; height: number };
}

export function summary(editor: Editor, el: Element): ElementSummary {
  const out: ElementSummary = { ref: refOf(el), tag: el.localName };
  if (el.id) out.id = el.id;
  const n = nameOf(el);
  if (n && n !== el.id) out.name = n;
  const b = boxOf(editor, el);
  if (b) out.bbox = b;
  return out;
}

/** Every element of a created subtree, root first. */
export const subtree = (el: Element): Element[] => [el, ...Array.from(el.querySelectorAll('*'))];

const ATTR_NAME = /^[A-Za-z_][\w.:-]*$/;

/** Normalise and check an attribute name agents may write. */
export function attrName(name: string): string {
  if (!ATTR_NAME.test(name)) throw new InputError(`"${name}" is not a valid attribute name`);
  if (/^on/i.test(name)) throw new InputError(`Event handler attributes (${name}) are not allowed`);
  // SVG 2: plain href replaces xlink:href.
  return name === 'xlink:href' ? 'href' : name;
}

export const attrValue = (v: string | number): string => (typeof v === 'number' ? fmt(v) : v);

/** Set attributes on a new element (namespaced xml:* handled). */
export function setAttrs(el: Element, attrs: Record<string, string | number> | undefined): void {
  for (const [k, v] of Object.entries(attrs ?? {})) {
    const name = attrName(k);
    if (name.startsWith('xml:')) el.setAttributeNS(XML_NS, name, attrValue(v));
    else el.setAttribute(name, attrValue(v));
  }
}

/** Reject an attribute patch the sanitiser would strip (javascript: URLs and the like). */
export function checkPatch(el: Element, patch: AttrPatch): void {
  const probe = el.cloneNode(false) as Element;
  for (const [k, v] of Object.entries(patch)) if (v !== null) probe.setAttribute(k, v);
  const r = sanitize(probe, emptyReport());
  if (r.removedAttributes) throw new InputError(`Rejected for safety: ${describeReport(r).replace(/^Removed for safety: /, '')}`);
}

/** Schema for an attribute map. */
export const ATTRS_SCHEMA: JSONSchema = {
  type: 'object',
  description: 'Attribute name → value. Numbers are written with the document precision. Use href (not xlink:href).',
  additionalProperties: { type: ['string', 'number'], maxLength: 100_000 },
};

/** Schema for a ref ("e12") or an id ("#logo"). */
export const REF_SCHEMA: JSONSchema = {
  type: 'string', minLength: 1, maxLength: 200,
  description: 'Element ref from another Curve tool (e.g. "e12"), or "#id" for an element id.',
};

export const REFS_SCHEMA: JSONSchema = { type: 'array', items: REF_SCHEMA, minItems: 1, maxItems: 500 };

/** Unique id with `base` as prefix (definitions need ids to be referenced). */
export function uniqueId(doc: Element, base: string, taken: Set<string>): string {
  const clean = base.replace(/[^\w.-]/g, '') || 'el';
  for (let n = 1; ; n++) {
    const id = `${clean}-${n}`;
    if (!taken.has(id) && !byId(doc, id)) { taken.add(id); return id; }
  }
}
