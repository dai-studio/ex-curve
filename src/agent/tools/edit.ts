// src/agent/tools/edit.ts
// W3 · Edit & arrange tools: agents edit through the same adapters and Editor methods as the user,
// so native attributes stay native (rule "Write native attributes").
import type { AgentTool } from '../types';
import type { AttrPatch } from '../../engine/model';
import { NO_MODS } from '../../engine/model';
import { adapterFor } from '../../engine/adapters/registry';
import type { AlignEdge } from '../../engine/arrange';
import { InputError } from '../schema';
import { REFS_SCHEMA, REF_SCHEMA, attrName, attrValue, checkPatch, refOf, resolve, resolveAll, summary } from '../util';

const MUT = { mutates: true } as const;
const NUMBER = { type: 'number' } as const;

export const setAttributes: AgentTool<{ ref: string; set: Record<string, string | number | null> }> = {
  name: 'set_attributes',
  title: 'Set attributes',
  description: 'Set or remove (null) attributes of one element, verbatim. For fill / stroke / opacity / fonts prefer curve_set_style, which edits a property where it is already defined. One undo step.',
  inputSchema: {
    type: 'object', required: ['ref', 'set'], additionalProperties: false,
    properties: {
      ref: REF_SCHEMA,
      set: { type: 'object', additionalProperties: { type: ['string', 'number', 'null'], maxLength: 500_000 }, description: 'name → value, or null to remove.' },
    },
  },
  ...MUT,
  run({ ref, set }, { editor }) {
    const el = resolve(editor, ref);
    const patch: AttrPatch = {};
    for (const [k, v] of Object.entries(set)) {
      const name = attrName(k);
      if (name === 'id' && v !== null) {
        const err = editor.setId(el, String(v));
        if (err) throw new InputError(err);
        continue;
      }
      patch[name] = v === null ? null : attrValue(v);
      if (name === 'href' && el.hasAttribute('xlink:href')) patch['xlink:href'] = null;
    }
    checkPatch(el, patch);
    editor.applyPatches([[el, patch]], 'Set attributes');
    return summary(editor, el);
  },
};

export const setStyle: AgentTool<{ refs: string[]; properties: Record<string, string | number | null> }> = {
  name: 'set_style',
  title: 'Set style',
  description: 'Set presentation properties (fill, stroke, stroke-width, opacity, font-family, font-size, stroke-dasharray …) on elements. Each property is edited where the element already defines it (style declaration or attribute); null removes it. One undo step.',
  inputSchema: {
    type: 'object', required: ['refs', 'properties'], additionalProperties: false,
    properties: {
      refs: REFS_SCHEMA,
      properties: { type: 'object', additionalProperties: { type: ['string', 'number', 'null'], maxLength: 2000 }, description: 'CSS property name (kebab-case) → value.' },
    },
  },
  ...MUT,
  run({ refs, properties }, { editor }) {
    const els = resolveAll(editor, refs);
    for (const [k, v] of Object.entries(properties)) {
      if (!/^-?[a-z][a-z-]*$/.test(k)) throw new InputError(`"${k}" is not a CSS property name (use kebab-case, e.g. stroke-width)`);
      if (/^on/i.test(k)) throw new InputError(`"${k}" is not allowed`);
      const value = v === null ? null : attrValue(v);
      if (value !== null && /url\(\s*['"]?\s*(javascript|data:text\/html)/i.test(value)) throw new InputError('Rejected for safety: unsafe url()');
      editor.setStyle(els, k, value);
    }
    return { updated: els.map(refOf) };
  },
};

interface TransformInput {
  refs: string[];
  moveBy?: { dx: number; dy: number };
  moveTo?: { x: number; y: number };
  box?: { x: number; y: number; width: number; height: number };
  rotate?: number;
  rotateBy?: number;
}

export const transform: AgentTool<TransformInput> = {
  name: 'transform',
  title: 'Move, resize or rotate',
  description:
    'Move (moveBy dx/dy, or moveTo x/y for the top-left of the box), resize (box: x, y, width, height) or rotate (rotate: absolute degrees, rotateBy: relative) elements about their centre, like the bounding box handles. ' +
    'Coordinates are in each element\'s parent user space. Unrotated shapes are edited natively (a rect keeps x / y / width / height); otherwise a transform is written. One undo step.',
  inputSchema: {
    type: 'object', required: ['refs'], additionalProperties: false,
    properties: {
      refs: REFS_SCHEMA,
      moveBy: { type: 'object', required: ['dx', 'dy'], additionalProperties: false, properties: { dx: NUMBER, dy: NUMBER } },
      moveTo: { type: 'object', required: ['x', 'y'], additionalProperties: false, properties: { x: NUMBER, y: NUMBER } },
      box: { type: 'object', required: ['x', 'y', 'width', 'height'], additionalProperties: false, properties: { x: NUMBER, y: NUMBER, width: { type: 'number', minimum: 0 }, height: { type: 'number', minimum: 0 } } },
      rotate: NUMBER,
      rotateBy: NUMBER,
    },
  },
  ...MUT,
  run(inp, { editor }) {
    const els = resolveAll(editor, inp.refs);
    if (!inp.moveBy && !inp.moveTo && !inp.box && inp.rotate === undefined && inp.rotateBy === undefined) throw new InputError('Give moveBy, moveTo, box, rotate or rotateBy');
    for (const el of els) {
      if (!adapterFor(el)) throw new InputError(`${refOf(el)} (<${el.localName}>) has no geometry to transform`);
      if (editor.isLocked(el)) throw new InputError(`${refOf(el)} is locked`);
      const cur = () => editor.getBox(el)!.box;
      if (inp.box) editor.setBox(el, inp.box);
      if (inp.moveTo) { const b = cur(); editor.setBox(el, { ...b, x: inp.moveTo.x, y: inp.moveTo.y }); }
      if (inp.moveBy) editor.moveBy([el], [{ x: inp.moveBy.dx, y: inp.moveBy.dy }], 'Move');
      if (inp.rotate !== undefined) editor.setRotation(el, inp.rotate);
      if (inp.rotateBy !== undefined) editor.setRotation(el, (editor.getBox(el)?.rotation ?? 0) + inp.rotateBy);
    }
    return { elements: els.map((el) => summary(editor, el)) };
  },
};

interface PointsInput {
  ref: string;
  moves?: { pointId: string; x: number; y: number }[];
  insert?: string[];
  delete?: string[];
  nodeType?: { pointId: string; type: 'corner' | 'smooth' | 'symmetric' }[];
  click?: string[];
}

export const editPoints: AgentTool<PointsInput> = {
  name: 'edit_points',
  title: 'Edit points',
  description:
    'Edit a shape through its editor points (ids from curve_get_element): move anchors / controls / parameters to x, y (local user space), insert a vertex at a ghost point, delete anchors, ' +
    'set a path node type (corner, smooth, symmetric) or press click points (arc flags). Path commands keep their original form (relative / absolute, shorthand). Runs in that order. One undo step.',
  inputSchema: {
    type: 'object', required: ['ref'], additionalProperties: false,
    properties: {
      ref: REF_SCHEMA,
      moves: { type: 'array', maxItems: 10_000, items: { type: 'object', required: ['pointId', 'x', 'y'], additionalProperties: false, properties: { pointId: { type: 'string' }, x: NUMBER, y: NUMBER } } },
      insert: { type: 'array', maxItems: 1000, items: { type: 'string' }, description: 'Ghost point ids (role insert) to turn into vertices.' },
      delete: { type: 'array', maxItems: 10_000, items: { type: 'string' }, description: 'Anchor point ids to delete.' },
      nodeType: { type: 'array', maxItems: 10_000, items: { type: 'object', required: ['pointId', 'type'], additionalProperties: false, properties: { pointId: { type: 'string' }, type: { type: 'string', enum: ['corner', 'smooth', 'symmetric'] } } } },
      click: { type: 'array', maxItems: 100, items: { type: 'string' }, description: 'Click-action point ids (arc large-arc / sweep toggles).' },
    },
  },
  ...MUT,
  run(inp, { editor }) {
    const el = resolve(editor, inp.ref);
    const a = adapterFor(el);
    if (!a) throw new InputError(`<${el.localName}> has no editor points`);
    if (editor.isLocked(el)) throw new InputError(`${inp.ref} is locked`);
    const point = (id: string) => {
      const p = a.getPoints(el).find((q) => q.id === id);
      if (!p) throw new InputError(`No point "${id}" on ${inp.ref}; call curve_get_element for current point ids`);
      return p;
    };
    const apply = (patch: AttrPatch | null, label: string, what: string) => {
      if (!patch) throw new InputError(`${what} is not possible here`);
      editor.applyPatches([[el, patch]], label);
    };
    const inserted: string[] = [];
    for (const m of inp.moves ?? []) {
      const p = point(m.pointId);
      if (p.kind === 'ghost' || p.kind === 'bounding') throw new InputError(`${m.pointId} is a ${p.kind} point; use insert for ghosts and curve_transform for the bounding box`);
      apply(a.dragPoint(el, p.id, { x: m.x, y: m.y }, NO_MODS), 'Move point', `Moving ${m.pointId}`);
    }
    for (const id of inp.insert ?? []) {
      point(id);
      const r = a.insertPoint?.(el, id);
      if (!r) throw new InputError(`${id} can't be inserted`);
      apply(r.patch, 'Insert point', `Inserting ${id}`);
      inserted.push(r.pointId);
    }
    if (inp.delete?.length) {
      for (const id of inp.delete) if (point(id).kind !== 'anchor') throw new InputError(`${id} is not an anchor`);
      apply(a.deletePoint?.(el, inp.delete) ?? null, 'Delete points', 'Deleting these points (the shape would have too few)');
    }
    for (const n of inp.nodeType ?? []) {
      point(n.pointId);
      const item = a.pointMenu?.(el, n.pointId).find((i) => i.label === `Node: ${n.type}`);
      if (!item) throw new InputError(`${n.pointId} has no node type (only path anchors between curves do)`);
      apply(item.run(), 'Node type', `Setting the node type of ${n.pointId}`);
    }
    for (const id of inp.click ?? []) {
      if (point(id).action !== 'click') throw new InputError(`${id} is not a click point`);
      apply(a.clickPoint?.(el, id) ?? null, 'Toggle', `Clicking ${id}`);
    }
    editor.selectElements([el]);
    return { ref: refOf(el), insertedPointIds: inserted, points: a.getPoints(el).map((p) => ({ id: p.id, kind: p.kind, role: p.role, x: p.x, y: p.y })) };
  },
};

type ArrangeOp =
  | 'forward' | 'backward' | 'front' | 'back' | 'group' | 'ungroup' | 'duplicate' | 'delete'
  | 'align' | 'distribute' | 'flip' | 'lock' | 'unlock' | 'hide' | 'show' | 'convert';

export const arrange: AgentTool<{ op: ArrangeOp; refs: string[]; edge?: AlignEdge; toPage?: boolean; axis?: 'x' | 'y'; to?: 'path' | 'ellipse' }> = {
  name: 'arrange',
  title: 'Arrange',
  description:
    'Layer and layout operations on elements: forward / backward / front / back (z-order; same parent), group / ungroup, duplicate, delete, ' +
    'align (edge: left, center, right, top, middle, bottom; to the selection bounds, or the page with toPage or a single element), distribute (axis x / y; 3+ elements), flip (axis), ' +
    'lock / unlock / hide / show, convert (to: path, or ellipse for circles). Returns the resulting elements. One undo step.',
  inputSchema: {
    type: 'object', required: ['op', 'refs'], additionalProperties: false,
    properties: {
      op: { type: 'string', enum: ['forward', 'backward', 'front', 'back', 'group', 'ungroup', 'duplicate', 'delete', 'align', 'distribute', 'flip', 'lock', 'unlock', 'hide', 'show', 'convert'] },
      refs: REFS_SCHEMA,
      edge: { type: 'string', enum: ['left', 'center', 'right', 'top', 'middle', 'bottom'] },
      toPage: { type: 'boolean', default: false },
      axis: { type: 'string', enum: ['x', 'y'] },
      to: { type: 'string', enum: ['path', 'ellipse'] },
    },
  },
  ...MUT,
  run({ op, refs, edge, toPage, axis, to }, { editor }) {
    const els = resolveAll(editor, refs);
    if (els.includes(editor.doc!)) throw new InputError('The document root can\'t be arranged');
    const sameParent = () => { if (els.some((e) => e.parentElement !== els[0].parentElement)) throw new InputError(`${op} needs elements with the same parent`); };
    const pick = () => { editor.select(els); };
    switch (op) {
      case 'forward': case 'backward': case 'front': case 'back': sameParent(); pick(); editor.zOrder(op); break;
      case 'group': sameParent(); pick(); editor.group(); break;
      case 'ungroup': pick(); editor.ungroup(); break;
      case 'duplicate': pick(); editor.duplicate(); break;
      case 'delete': editor.removeNodes(els, 'Delete'); return { deleted: refs };
      case 'align': if (!edge) throw new InputError('align needs edge'); pick(); editor.align(edge, toPage); break;
      case 'distribute': if (!axis) throw new InputError('distribute needs axis'); if (els.length < 3) throw new InputError('distribute needs 3 or more elements'); pick(); editor.distribute(axis); break;
      case 'flip': if (!axis) throw new InputError('flip needs axis'); pick(); editor.flip(axis); break;
      case 'lock': case 'unlock': editor.setLocked(els, op === 'lock'); return { elements: els.map((e) => summary(editor, e)) };
      case 'hide': case 'show': editor.setHidden(els, op === 'hide'); break;
      case 'convert': {
        const kind = to ?? 'path';
        pick();
        if (!editor.canConvert(kind)) throw new InputError(kind === 'ellipse' ? 'Only circles convert to ellipses' : 'These elements can\'t be converted to a path');
        editor.convert(kind);
        break;
      }
    }
    return { elements: editor.selection.map((e) => summary(editor, e)) };
  },
};

export const select: AgentTool<{ refs: string[] }> = {
  name: 'select',
  title: 'Select',
  description: 'Select elements on the canvas to show the user what you mean (enters their parent group). Changes only the view, not the document. An empty list clears the selection.',
  inputSchema: {
    type: 'object', required: ['refs'], additionalProperties: false,
    properties: { refs: { ...REFS_SCHEMA, minItems: 0 } },
  },
  run({ refs }, { editor }) {
    const els = refs.length ? resolveAll(editor, refs) : [];
    editor.selectElements(els);
    return { selected: editor.selection.map((e) => summary(editor, e)) };
  },
};

export const EDIT_TOOLS = [setAttributes, setStyle, transform, editPoints, arrange, select];
