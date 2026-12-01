// src/agent/build.ts
// Builds SVG elements from agent specs and inserts them as one undo step. Every create tool
// (curve_create_element, curve_draw_shape, curve_create_paint …) goes through here, so placement
// rules, id generation, limits and sanitising are enforced in one place.
import type { Editor } from '../engine/editor/editor';
import { describeReport, emptyReport, sanitize } from '../engine/sanitize';
import { BY_TAG, REJECTED, placementError } from './svgCatalog';
import { InputError, type JSONSchema } from './schema';
import { ATTRS_SCHEMA, REF_SCHEMA, requireDoc, resolve, setAttrs, subtree, summary, uniqueId, type ElementSummary } from './util';
import { byId, isDefinitionContent } from '../engine/defs';

export interface NodeSpec {
  tag: string;
  attributes?: Record<string, string | number>;
  text?: string;
  html?: string;
  children?: NodeSpec[];
}

export const LIMITS = { depth: 8, nodes: 500, text: 10_000, html: 100_000 };

export const NODE_SCHEMA: JSONSchema = {
  type: 'object',
  required: ['tag'],
  additionalProperties: false,
  properties: {
    tag: { type: 'string', minLength: 1, maxLength: 64, description: 'SVG element name, case-sensitive (e.g. linearGradient, feGaussianBlur).' },
    attributes: ATTRS_SCHEMA,
    text: { type: 'string', maxLength: LIMITS.text, description: 'Text content (text, tspan, textPath, title, desc, style, metadata).' },
    html: { type: 'string', maxLength: LIMITS.html, description: 'foreignObject only: XHTML content, sanitised.' },
    children: { type: 'array', maxItems: LIMITS.nodes, items: { $ref: '#/$defs/node' } },
  },
};

interface BuildState { nodes: number; taken: Set<string> }

/** Build `spec` as a child of a `parentTag` element. Throws InputError on any rule violation. */
export function buildNode(editor: Editor, spec: NodeSpec, parentTag: string, st: BuildState = { nodes: 0, taken: new Set() }, depth = 1): Element {
  const doc = requireDoc(editor);
  if (REJECTED[spec.tag]) throw new InputError(`<${spec.tag}> can't be created: ${REJECTED[spec.tag]}.`);
  const entry = BY_TAG.get(spec.tag);
  if (!entry) {
    const near = [...BY_TAG.keys()].find((t) => t.toLowerCase() === spec.tag.toLowerCase());
    throw new InputError(`<${spec.tag}> is not a creatable SVG element${near ? ` (did you mean <${near}>?)` : ''}. Tags are case-sensitive.`);
  }
  const why = placementError(spec.tag, parentTag);
  if (why) throw new InputError(why);
  if (depth > LIMITS.depth) throw new InputError(`Nesting is limited to ${LIMITS.depth} levels`);
  if (++st.nodes > LIMITS.nodes) throw new InputError(`One call can create at most ${LIMITS.nodes} elements`);
  if (spec.text !== undefined && !entry.text) throw new InputError(`<${spec.tag}> has no text content; use a text element`);
  if (spec.html !== undefined && !entry.html) throw new InputError('html is only allowed on <foreignObject>');

  const el = document.createElementNS(doc.namespaceURI, spec.tag);
  // Definitions are referenced by id: generate one (written first, where ids conventionally go).
  if (entry.needsId && spec.attributes?.id === undefined) el.setAttribute('id', uniqueId(doc, spec.tag, st.taken));
  setAttrs(el, spec.attributes);
  if (spec.attributes?.id !== undefined) {
    if (st.taken.has(el.id) || byId(doc, el.id)) throw new InputError(`The id "${el.id}" is already used in the document`);
    st.taken.add(el.id);
  }
  if (spec.text !== undefined) el.textContent = spec.text;
  if (spec.html !== undefined) {
    const body = new DOMParser().parseFromString(`<body>${spec.html}</body>`, 'text/html').body;
    for (const n of Array.from(body.childNodes)) el.appendChild(document.importNode(n, true));
  }
  for (const c of spec.children ?? []) el.appendChild(buildNode(editor, c, spec.tag, st, depth + 1));

  if (depth === 1) {
    const report = sanitize(el, emptyReport());
    const msg = describeReport(report);
    if (msg) throw new InputError(`${msg.replace('Removed for safety', 'Rejected for safety')} Curve documents never contain scripts, event handlers or javascript: links.`);
  }
  return el;
}

/** The document's top-level <defs>, and whether it has to be inserted. */
export function defsOf(editor: Editor): { defs: Element; isNew: boolean } {
  const doc = requireDoc(editor);
  const found = Array.from(doc.children).find((c) => c.localName === 'defs');
  if (found) return { defs: found, isNew: false };
  return { defs: document.createElementNS(doc.namespaceURI, 'defs'), isNew: true };
}

export interface Placed { parent: Element; before: Element | null; newDefs: Element | null }

/** Where a new `tag` goes: the given parent, <defs> for definitions, else the current scope. */
export function placeFor(editor: Editor, tag: string, parentKey?: string, beforeKey?: string): Placed {
  const doc = requireDoc(editor);
  const entry = BY_TAG.get(tag);
  let parent: Element, newDefs: Element | null = null;
  if (parentKey) parent = resolve(editor, parentKey, 'parent');
  else if (entry?.placement === 'defs') {
    const d = defsOf(editor);
    parent = d.defs;
    if (d.isNew) newDefs = d.defs;
  } else if (entry?.placement === 'child') {
    throw new InputError(`<${tag}> must be created inside ${entry.parents!.includes('*') ? 'the element it belongs to' : entry.parents!.map((p) => `<${p}>`).join(' or ')}: pass parent (or nest it in children).`);
  } else parent = editor.insertionScope ?? doc;
  if (editor.isLocked(parent) && parent !== doc) throw new InputError(`The parent ${parentKey} is locked; unlock it first (curve_arrange op "unlock").`);
  const before = beforeKey ? resolve(editor, beforeKey) : null;
  if (before && before.parentElement !== parent) throw new InputError('before must be a child of the parent');
  return { parent, before, newDefs };
}

/** Insert built roots as one history entry; rendered ones are selected. Returns summaries of every new node. */
export function insertBuilt(editor: Editor, roots: { el: Element; place: Placed }[], label: string): ElementSummary[] {
  const doc = requireDoc(editor);
  const items: { el: Element; parent: Node; before: Node | null }[] = [];
  const addedDefs = new Set<Element>();
  for (const { el, place } of roots) {
    if (place.newDefs && !addedDefs.has(place.newDefs)) {
      addedDefs.add(place.newDefs);
      items.push({ el: place.newDefs, parent: doc, before: doc.firstChild });
    }
    items.push({ el, parent: place.parent, before: place.before });
  }
  const rendered = roots.map((r) => r.el).filter((el) => BY_TAG.get(el.localName)?.placement === 'canvas');
  editor.insertNodes(items, label, []);
  const visible = rendered.filter((el) => !isDefinitionContent(el));
  editor.selectElements(visible);
  return roots.flatMap((r) => subtree(r.el)).map((el) => summary(editor, el));
}

export const PARENT_PROPS: Record<string, JSONSchema> = {
  parent: { ...REF_SCHEMA, description: 'Where to create it: a ref or #id. Default: the current scope (or the document <defs> for definitions).' },
  before: { ...REF_SCHEMA, description: 'Insert before this child of the parent. Default: on top (last).' },
};
