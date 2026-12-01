// src/agent/tools/create.ts
// W2 · Create every SVG element. curve_create_element covers every catalog tag (including nested
// structures in one call); the other tools are typed shortcuts for common cases.
import type { AgentTool } from '../types';
import type { Editor } from '../../engine/editor/editor';
import { polygonPoints } from '../../engine/tools/shapes';
import { fmt } from '../../engine/num';
import { collectIds, uniquifyIds } from '../../engine/ids';
import { describeReport, emptyReport, sanitize } from '../../engine/sanitize';
import { unionRect } from '../../engine/arrange';
import { CATALOG, TAGS } from '../svgCatalog';
import { InputError, type JSONSchema } from '../schema';
import { LIMITS, NODE_SCHEMA, PARENT_PROPS, buildNode, defsOf, insertBuilt, placeFor, type NodeSpec, type Placed } from '../build';
import { ATTRS_SCHEMA, REFS_SCHEMA, REF_SCHEMA, refOf, requireDoc, resolve, resolveAll, summary, uniqueId } from '../util';

const MUT = { mutates: true } as const;
const num = (v: number) => fmt(v);

function catalogText(): string {
  const groups = new Map<string, string[]>();
  for (const e of CATALOG) groups.set(e.category, [...(groups.get(e.category) ?? []), e.tag]);
  return [...groups].map(([c, tags]) => `${c}: ${tags.join(', ')}`).join('; ');
}

/** Create one built root through the shared path and return the new nodes. */
function create(editor: Editor, spec: NodeSpec, label: string, parent?: string, before?: string) {
  const place = placeFor(editor, spec.tag, parent, before);
  const el = buildNode(editor, spec, place.parent.localName);
  return { el, created: insertBuilt(editor, [{ el, place }], label) };
}

// ---------------------------------------------------------------- curve_create_element

export const createElement: AgentTool<NodeSpec & { parent?: string; before?: string }> = {
  name: 'create_element',
  title: 'Create element',
  description:
    `Create any SVG element, with nested children in the same call (a gradient with its stops, a filter with its primitives, text with tspans, a group of shapes). ` +
    `Definitions (gradients, patterns, clipPath, mask, marker, filter, symbol) go into the document <defs> and get an id automatically; reference them with url(#id) or href="#id". ` +
    `Child-only elements (stop, tspan, filter primitives, animation, title …) need a parent. Elements Curve can create — ${catalogText()}. ` +
    `script is not allowed. Returns refs for every created element. One undo step.`,
  inputSchema: {
    type: 'object', required: ['tag'], additionalProperties: false,
    $defs: { node: NODE_SCHEMA },
    properties: {
      ...NODE_SCHEMA.properties,
      tag: { type: 'string', enum: TAGS, description: 'SVG element name (case-sensitive).' },
      ...PARENT_PROPS,
    },
  },
  ...MUT,
  run({ parent, before, ...spec }, { editor }) {
    const { created } = create(editor, spec, `Create <${spec.tag}>`, parent, before);
    return { created };
  },
};

// ---------------------------------------------------------------- curve_draw_shape

type ShapeKind = 'rect' | 'circle' | 'ellipse' | 'line' | 'polyline' | 'polygon' | 'star' | 'path';
interface DrawInput {
  shape: ShapeKind;
  x?: number; y?: number; width?: number; height?: number; cornerRadius?: number;
  cx?: number; cy?: number; r?: number; rx?: number; ry?: number;
  x1?: number; y1?: number; x2?: number; y2?: number;
  points?: number[][]; sides?: number; innerRatio?: number; rotation?: number; d?: string;
  fill?: string; stroke?: string; strokeWidth?: number; opacity?: number; id?: string; attributes?: Record<string, string | number>;
  parent?: string; before?: string;
}

const need = (inp: DrawInput, ...keys: (keyof DrawInput)[]) => {
  const miss = keys.filter((k) => inp[k] === undefined);
  if (miss.length) throw new InputError(`${inp.shape} needs ${miss.join(', ')}`);
};
const pts = (p: { x: number; y: number }[]) => p.map((q) => `${num(q.x)},${num(q.y)}`).join(' ');

export function shapeSpec(inp: DrawInput, defaults: Editor['defaultStyle']): NodeSpec {
  const a: Record<string, string | number> = {};
  let tag: string = inp.shape;
  let open = false;
  switch (inp.shape) {
    case 'rect':
      need(inp, 'x', 'y', 'width', 'height');
      Object.assign(a, { x: inp.x!, y: inp.y!, width: inp.width!, height: inp.height! });
      if (inp.cornerRadius) a.rx = inp.cornerRadius;
      break;
    case 'circle': need(inp, 'cx', 'cy', 'r'); Object.assign(a, { cx: inp.cx!, cy: inp.cy!, r: inp.r! }); break;
    case 'ellipse': need(inp, 'cx', 'cy', 'rx', 'ry'); Object.assign(a, { cx: inp.cx!, cy: inp.cy!, rx: inp.rx!, ry: inp.ry! }); break;
    case 'line': need(inp, 'x1', 'y1', 'x2', 'y2'); Object.assign(a, { x1: inp.x1!, y1: inp.y1!, x2: inp.x2!, y2: inp.y2! }); open = true; break;
    case 'polyline':
      need(inp, 'points');
      a.points = pts(inp.points!.map(([x, y]) => ({ x, y })));
      open = true;
      break;
    case 'polygon':
    case 'star': {
      tag = 'polygon';
      if (inp.points && inp.shape === 'polygon') { a.points = pts(inp.points.map(([x, y]) => ({ x, y }))); break; }
      need(inp, 'cx', 'cy', 'r');
      const sides = inp.sides ?? (inp.shape === 'star' ? 5 : 6);
      const angle = ((inp.rotation ?? 0) - 90) * (Math.PI / 180);
      a.points = pts(polygonPoints({ x: inp.cx!, y: inp.cy! }, inp.r!, sides, angle, inp.shape === 'star' ? inp.innerRatio ?? 0.5 : 0));
      break;
    }
    case 'path':
      need(inp, 'd');
      a.d = inp.d!;
      open = !/z\s*$/i.test(inp.d!.trim());
      break;
  }
  if (inp.points && inp.points.some((p) => p.length !== 2)) throw new InputError('points are [x, y] pairs');
  const style = { ...defaults[open ? 'stroke' : 'shape'] };
  if (inp.fill !== undefined) style.fill = inp.fill;
  if (inp.stroke !== undefined) style.stroke = inp.stroke;
  if (inp.strokeWidth !== undefined) style['stroke-width'] = num(inp.strokeWidth);
  if (inp.opacity !== undefined) style.opacity = num(inp.opacity);
  if (inp.id) a.id = inp.id;
  return { tag, attributes: { ...a, ...style, ...(inp.attributes ?? {}) } };
}

const NUMBER = { type: 'number' } as const;

export const drawShape: AgentTool<DrawInput> = {
  name: 'draw_shape',
  title: 'Draw shape',
  description:
    'Draw a basic shape with Curve\'s default style (override with fill / stroke / strokeWidth / opacity). ' +
    'rect: x, y, width, height (cornerRadius). circle: cx, cy, r. ellipse: cx, cy, rx, ry. line: x1, y1, x2, y2. polyline: points. ' +
    'polygon: points, or cx, cy, r, sides (regular; rotation in degrees). star: cx, cy, r, sides (points, default 5), innerRatio (default 0.5). path: d. ' +
    'Writes the native element (a star is a <polygon>). One undo step.',
  inputSchema: {
    type: 'object', required: ['shape'], additionalProperties: false,
    properties: {
      shape: { type: 'string', enum: ['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'star', 'path'] },
      x: NUMBER, y: NUMBER, width: { type: 'number', minimum: 0 }, height: { type: 'number', minimum: 0 }, cornerRadius: { type: 'number', minimum: 0 },
      cx: NUMBER, cy: NUMBER, r: { type: 'number', minimum: 0 }, rx: { type: 'number', minimum: 0 }, ry: { type: 'number', minimum: 0 },
      x1: NUMBER, y1: NUMBER, x2: NUMBER, y2: NUMBER,
      points: { type: 'array', minItems: 2, maxItems: 10_000, items: { type: 'array', items: NUMBER, minItems: 2, maxItems: 2 }, description: '[[x, y], …]' },
      sides: { type: 'integer', minimum: 3, maximum: 100 },
      innerRatio: { type: 'number', minimum: 0.01, maximum: 1 },
      rotation: { ...NUMBER, description: 'Degrees (polygon / star from centre).' },
      d: { type: 'string', maxLength: 500_000 },
      fill: { type: 'string', maxLength: 200 }, stroke: { type: 'string', maxLength: 200 },
      strokeWidth: { type: 'number', minimum: 0 }, opacity: { type: 'number', minimum: 0, maximum: 1 },
      id: { type: 'string', maxLength: 200 },
      attributes: ATTRS_SCHEMA,
      ...PARENT_PROPS,
    },
  },
  ...MUT,
  run(inp, { editor }) {
    const { el, created } = create(editor, shapeSpec(inp, editor.defaultStyle), `Draw ${inp.shape}`, inp.parent, inp.before);
    return { ref: refOf(el), created };
  },
};

// ---------------------------------------------------------------- curve_add_text

interface Span { text: string; fill?: string; fontWeight?: string; fontStyle?: string; fontSize?: number; dx?: number; dy?: number; x?: number }
interface TextInput {
  text?: string; spans?: Span[]; x: number; y: number;
  fontFamily?: string; fontSize?: number; fontWeight?: string; fontStyle?: string; anchor?: 'start' | 'middle' | 'end';
  fill?: string; pathRef?: string; startOffset?: string; parent?: string; before?: string;
}

function spanAttrs(s: Partial<Span>): Record<string, string | number> {
  const a: Record<string, string | number> = {};
  if (s.x !== undefined) a.x = s.x;
  if (s.dx !== undefined) a.dx = s.dx;
  if (s.dy !== undefined) a.dy = s.dy;
  if (s.fill) a.fill = s.fill;
  if (s.fontWeight) a['font-weight'] = s.fontWeight;
  if (s.fontStyle) a['font-style'] = s.fontStyle;
  if (s.fontSize) a['font-size'] = s.fontSize;
  return a;
}

export const addText: AgentTool<TextInput> = {
  name: 'add_text',
  title: 'Add text',
  description:
    'Add real, editable SVG text (not outlines). Give text, or spans for mixed styling (each becomes a <tspan>; dy / x start new lines). ' +
    'pathRef puts the text on a path (<textPath>); the path gets an id if it has none. One undo step.',
  inputSchema: {
    type: 'object', required: ['x', 'y'], additionalProperties: false,
    properties: {
      text: { type: 'string', maxLength: LIMITS.text },
      spans: {
        type: 'array', maxItems: 200,
        items: {
          type: 'object', required: ['text'], additionalProperties: false,
          properties: {
            text: { type: 'string', maxLength: LIMITS.text }, fill: { type: 'string' }, fontWeight: { type: 'string' }, fontStyle: { type: 'string' },
            fontSize: { type: 'number', minimum: 0 }, dx: NUMBER, dy: NUMBER, x: NUMBER,
          },
        },
      },
      x: NUMBER, y: NUMBER,
      fontFamily: { type: 'string', maxLength: 200 }, fontSize: { type: 'number', minimum: 0 },
      fontWeight: { type: 'string', maxLength: 20 }, fontStyle: { type: 'string', enum: ['normal', 'italic', 'oblique'] },
      anchor: { type: 'string', enum: ['start', 'middle', 'end'] },
      fill: { type: 'string', maxLength: 200 },
      pathRef: { ...REF_SCHEMA, description: 'A path to set the text along.' },
      startOffset: { type: 'string', maxLength: 20, description: 'textPath startOffset, e.g. "50%".' },
      ...PARENT_PROPS,
    },
  },
  ...MUT,
  run(inp, { editor }) {
    if (!inp.text && !inp.spans?.length) throw new InputError('Give text or spans');
    const doc = requireDoc(editor);
    const attrs: Record<string, string | number> = { x: inp.x, y: inp.y, ...editor.defaultStyle.text };
    if (inp.fontFamily) attrs['font-family'] = inp.fontFamily;
    if (inp.fontSize) attrs['font-size'] = inp.fontSize;
    if (inp.fontWeight) attrs['font-weight'] = inp.fontWeight;
    if (inp.fontStyle) attrs['font-style'] = inp.fontStyle;
    if (inp.anchor) attrs['text-anchor'] = inp.anchor;
    if (inp.fill) attrs.fill = inp.fill;
    const spans: NodeSpec[] = (inp.spans ?? []).map((s) => ({ tag: 'tspan', attributes: spanAttrs(s), text: s.text }));
    let content: NodeSpec = { tag: 'text', attributes: attrs, ...(spans.length ? { children: spans } : { text: inp.text }) };
    if (inp.pathRef) {
      const path = resolve(editor, inp.pathRef, 'path');
      if (path.localName !== 'path') throw new InputError('pathRef must be a <path>');
      if (!path.id) editor.applyPatches([[path, { id: uniqueId(doc, 'text-path', new Set()) }]], 'Name path');
      const tp: NodeSpec = { tag: 'textPath', attributes: { href: `#${path.id}`, ...(inp.startOffset ? { startOffset: inp.startOffset } : {}) }, ...(spans.length ? { children: spans } : { text: inp.text }) };
      const { x: _x, y: _y, ...onPath } = attrs;
      content = { tag: 'text', attributes: onPath, children: [tp] };
    }
    const { el, created } = create(editor, content, 'Add text', inp.parent, inp.before);
    return { ref: refOf(el), created };
  },
};

// ---------------------------------------------------------------- shared: apply a definition

const APPLY_SCHEMA: JSONSchema = {
  type: 'array', maxItems: 500,
  items: {
    type: 'object', required: ['ref'], additionalProperties: false,
    properties: { ref: REF_SCHEMA, property: { type: 'string', enum: ['fill', 'stroke'], default: 'fill' } },
  },
};

function applyStyle(editor: Editor, refs: string[], prop: string, value: string): string[] {
  const els = resolveAll(editor, refs);
  editor.setStyle(els, prop, value);
  return els.map(refOf);
}

// ---------------------------------------------------------------- curve_create_paint

interface Stop { offset: number; color: string; opacity?: number }
interface PaintInput {
  kind: 'linear' | 'radial' | 'pattern';
  stops?: Stop[]; angle?: number;
  x1?: number; y1?: number; x2?: number; y2?: number; cx?: number; cy?: number; r?: number; fx?: number; fy?: number;
  units?: 'objectBoundingBox' | 'userSpaceOnUse'; spread?: 'pad' | 'reflect' | 'repeat'; transform?: string;
  width?: number; height?: number; content?: NodeSpec[];
  id?: string; applyTo?: { ref: string; property: 'fill' | 'stroke' }[];
}

export function paintSpec(p: PaintInput): NodeSpec {
  const a: Record<string, string | number> = {};
  if (p.id) a.id = p.id;
  if (p.kind === 'pattern') {
    if (!p.width || !p.height || !p.content?.length) throw new InputError('pattern needs width, height and content');
    Object.assign(a, { width: p.width, height: p.height, patternUnits: p.units ?? 'userSpaceOnUse' });
    if (p.transform) a.patternTransform = p.transform;
    return { tag: 'pattern', attributes: a, children: p.content };
  }
  if (!p.stops || p.stops.length < 2) throw new InputError('A gradient needs at least 2 stops');
  if (p.kind === 'linear') {
    if (p.angle !== undefined) {
      const t = (p.angle * Math.PI) / 180, dx = Math.cos(t) / 2, dy = Math.sin(t) / 2;
      Object.assign(a, { x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy });
    } else for (const k of ['x1', 'y1', 'x2', 'y2'] as const) if (p[k] !== undefined) a[k] = p[k]!;
  } else for (const k of ['cx', 'cy', 'r', 'fx', 'fy'] as const) if (p[k] !== undefined) a[k] = p[k]!;
  if (p.units) a.gradientUnits = p.units;
  if (p.spread) a.spreadMethod = p.spread;
  if (p.transform) a.gradientTransform = p.transform;
  const children = p.stops.map((s): NodeSpec => ({
    tag: 'stop',
    attributes: { offset: s.offset, 'stop-color': s.color, ...(s.opacity !== undefined && s.opacity !== 1 ? { 'stop-opacity': s.opacity } : {}) },
  }));
  return { tag: p.kind === 'linear' ? 'linearGradient' : 'radialGradient', attributes: a, children };
}

export const createPaint: AgentTool<PaintInput> = {
  name: 'create_paint',
  title: 'Create gradient or pattern',
  description:
    'Create a linear or radial gradient (stops with offset 0–1, colour, opacity; linear direction by angle in degrees or x1/y1/x2/y2) or a pattern (width, height, content elements) in <defs>, ' +
    'and optionally apply it as fill or stroke of elements (written where each element already defines that property). One undo step.',
  inputSchema: {
    type: 'object', required: ['kind'], additionalProperties: false,
    $defs: { node: NODE_SCHEMA },
    properties: {
      kind: { type: 'string', enum: ['linear', 'radial', 'pattern'] },
      stops: {
        type: 'array', maxItems: 256,
        items: {
          type: 'object', required: ['offset', 'color'], additionalProperties: false,
          properties: { offset: { type: 'number', minimum: 0, maximum: 1 }, color: { type: 'string', maxLength: 100 }, opacity: { type: 'number', minimum: 0, maximum: 1 } },
        },
      },
      angle: { ...NUMBER, description: 'Linear: direction in degrees (0 = left → right, 90 = top → bottom).' },
      x1: NUMBER, y1: NUMBER, x2: NUMBER, y2: NUMBER, cx: NUMBER, cy: NUMBER, r: NUMBER, fx: NUMBER, fy: NUMBER,
      units: { type: 'string', enum: ['objectBoundingBox', 'userSpaceOnUse'] },
      spread: { type: 'string', enum: ['pad', 'reflect', 'repeat'] },
      transform: { type: 'string', maxLength: 500 },
      width: { type: 'number', minimum: 0 }, height: { type: 'number', minimum: 0 },
      content: { type: 'array', maxItems: LIMITS.nodes, items: { $ref: '#/$defs/node' }, description: 'Pattern tile content.' },
      id: { type: 'string', maxLength: 200 },
      applyTo: APPLY_SCHEMA,
    },
  },
  ...MUT,
  run(inp, { editor }) {
    const { el, created } = create(editor, paintSpec(inp), inp.kind === 'pattern' ? 'Create pattern' : 'Create gradient');
    const applied = (inp.applyTo ?? []).flatMap((t) => applyStyle(editor, [t.ref], t.property ?? 'fill', `url(#${el.id})`));
    return { id: el.id, ref: refOf(el), paint: `url(#${el.id})`, applied, created };
  },
};

// ---------------------------------------------------------------- curve_create_effect

type Preset = 'blur' | 'dropShadow' | 'glow' | 'noise';
interface EffectInput {
  kind: 'clipPath' | 'mask' | 'marker' | 'filter';
  content?: NodeSpec[]; moveRefs?: string[];
  preset?: Preset; amount?: number; color?: string; primitives?: NodeSpec[];
  region?: { x: number | string; y: number | string; width: number | string; height: number | string };
  viewBox?: string; refX?: number; refY?: number; markerWidth?: number; markerHeight?: number; orient?: string; markerUnits?: 'strokeWidth' | 'userSpaceOnUse';
  units?: 'objectBoundingBox' | 'userSpaceOnUse';
  id?: string; applyTo?: string[]; markerPosition?: 'start' | 'mid' | 'end' | 'all';
}

export function presetPrimitives(preset: Preset, amount = 4, color = '#000000'): NodeSpec[] {
  switch (preset) {
    case 'blur': return [{ tag: 'feGaussianBlur', attributes: { stdDeviation: amount } }];
    case 'dropShadow': return [{ tag: 'feDropShadow', attributes: { dx: amount / 2, dy: amount, stdDeviation: amount, 'flood-color': color, 'flood-opacity': 0.35 } }];
    case 'glow': return [
      { tag: 'feGaussianBlur', attributes: { in: 'SourceAlpha', stdDeviation: amount, result: 'blur' } },
      { tag: 'feFlood', attributes: { 'flood-color': color, result: 'color' } },
      { tag: 'feComposite', attributes: { in: 'color', in2: 'blur', operator: 'in', result: 'glow' } },
      { tag: 'feMerge', children: [{ tag: 'feMergeNode', attributes: { in: 'glow' } }, { tag: 'feMergeNode', attributes: { in: 'SourceGraphic' } }] },
    ];
    case 'noise': return [
      { tag: 'feTurbulence', attributes: { type: 'fractalNoise', baseFrequency: fmt(Math.max(0.01, amount / 10)), numOctaves: 3, result: 'noise' } },
      { tag: 'feColorMatrix', attributes: { in: 'noise', type: 'saturate', values: 0, result: 'grain' } },
      { tag: 'feComposite', attributes: { in: 'grain', in2: 'SourceGraphic', operator: 'in', result: 'masked' } },
      { tag: 'feBlend', attributes: { in: 'SourceGraphic', in2: 'masked', mode: 'multiply' } },
    ];
  }
}

const LEN = { type: ['number', 'string'] } as JSONSchema;

export const createEffect: AgentTool<EffectInput> = {
  name: 'create_effect',
  title: 'Create effect',
  description:
    'Create a clipPath, mask, marker or filter in <defs> and apply it. clipPath / mask / marker take content (element specs) and/or moveRefs (existing elements moved into it). ' +
    'filter takes a preset (blur, dropShadow, glow, noise with amount and color) or primitives (fe* element specs). ' +
    'applyTo writes clip-path / mask / filter, or marker-start / -mid / -end (markerPosition), on those elements. One undo step.',
  inputSchema: {
    type: 'object', required: ['kind'], additionalProperties: false,
    $defs: { node: NODE_SCHEMA },
    properties: {
      kind: { type: 'string', enum: ['clipPath', 'mask', 'marker', 'filter'] },
      content: { type: 'array', maxItems: LIMITS.nodes, items: { $ref: '#/$defs/node' } },
      moveRefs: { ...REFS_SCHEMA, description: 'Existing elements to move into the clipPath / mask / marker (they keep their coordinates).' },
      preset: { type: 'string', enum: ['blur', 'dropShadow', 'glow', 'noise'] },
      amount: { type: 'number', minimum: 0, maximum: 1000, description: 'Preset strength (blur radius, shadow size …). Default 4.' },
      color: { type: 'string', maxLength: 100 },
      primitives: { type: 'array', maxItems: LIMITS.nodes, items: { $ref: '#/$defs/node' } },
      region: { type: 'object', additionalProperties: false, required: ['x', 'y', 'width', 'height'], properties: { x: LEN, y: LEN, width: LEN, height: LEN }, description: 'Filter / mask region, e.g. "-20%".' },
      viewBox: { type: 'string', maxLength: 100 }, refX: NUMBER, refY: NUMBER, markerWidth: { type: 'number', minimum: 0 }, markerHeight: { type: 'number', minimum: 0 },
      orient: { type: 'string', maxLength: 40, description: 'auto, auto-start-reverse or an angle.' },
      markerUnits: { type: 'string', enum: ['strokeWidth', 'userSpaceOnUse'] },
      units: { type: 'string', enum: ['objectBoundingBox', 'userSpaceOnUse'], description: 'clipPathUnits / maskContentUnits.' },
      id: { type: 'string', maxLength: 200 },
      applyTo: REFS_SCHEMA,
      markerPosition: { type: 'string', enum: ['start', 'mid', 'end', 'all'], default: 'end' },
    },
  },
  ...MUT,
  run(inp, { editor }) {
    const a: Record<string, string | number> = {};
    if (inp.id) a.id = inp.id;
    let children: NodeSpec[] = inp.content ?? [];
    if (inp.kind === 'filter') {
      if (inp.content?.length || inp.moveRefs?.length) throw new InputError('filter takes preset or primitives, not content');
      children = inp.primitives?.length ? inp.primitives : inp.preset ? presetPrimitives(inp.preset, inp.amount, inp.color) : [];
      if (!children.length) throw new InputError('filter needs a preset or primitives');
      Object.assign(a, inp.region ?? { x: '-20%', y: '-20%', width: '140%', height: '140%' });
    } else {
      if (inp.preset || inp.primitives) throw new InputError(`${inp.kind} takes content or moveRefs, not filter primitives`);
      if (!children.length && !inp.moveRefs?.length) throw new InputError(`${inp.kind} needs content or moveRefs`);
      if (inp.kind === 'marker') {
        Object.assign(a, { viewBox: inp.viewBox ?? '0 0 10 10', refX: inp.refX ?? 5, refY: inp.refY ?? 5, markerWidth: inp.markerWidth ?? 6, markerHeight: inp.markerHeight ?? 6, orient: inp.orient ?? 'auto-start-reverse' });
        if (inp.markerUnits) a.markerUnits = inp.markerUnits;
      }
      if (inp.kind === 'clipPath' && inp.units) a.clipPathUnits = inp.units;
      if (inp.kind === 'mask') {
        if (inp.units) a.maskContentUnits = inp.units;
        if (inp.region) Object.assign(a, inp.region);
      }
    }
    const { el, created } = create(editor, { tag: inp.kind, attributes: a, children }, `Create ${inp.kind}`);
    if (inp.moveRefs?.length) {
      const els = resolveAll(editor, inp.moveRefs);
      if (els.some((m) => m === el || m.contains(el))) throw new InputError('moveRefs can\'t contain the new element');
      for (const m of els) {
        const why = inp.kind === 'clipPath' && !['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'use'].includes(m.localName);
        if (why) throw new InputError(`<clipPath> only takes shapes, text and <use>; ${refOf(m)} is <${m.localName}>`);
      }
      editor.moveElements(els, el, null);
    }
    const prop = inp.kind === 'clipPath' ? 'clip-path' : inp.kind;
    const value = `url(#${el.id})`;
    let applied: string[] = [];
    if (inp.applyTo?.length) {
      if (inp.kind === 'marker') {
        const pos = inp.markerPosition === 'all' ? ['start', 'mid', 'end'] : [inp.markerPosition ?? 'end'];
        for (const p of pos) applied = applyStyle(editor, inp.applyTo, `marker-${p}`, value);
      } else applied = applyStyle(editor, inp.applyTo, prop, value);
    }
    return { id: el.id, ref: refOf(el), reference: value, applied, created };
  },
};

// ---------------------------------------------------------------- curve_insert_svg

export const insertSvg: AgentTool<{ svg: string; parent?: string; before?: string }> = {
  name: 'insert_svg',
  title: 'Insert SVG markup',
  description:
    'Insert SVG markup (a fragment of elements, or a whole <svg> whose children are inserted) at its own coordinates. ' +
    'It is sanitised like an import: scripts, event handlers and javascript: links are removed and reported. ' +
    'Top-level <defs> content joins the document <defs>; clashing ids are renamed (references follow). One undo step.',
  inputSchema: {
    type: 'object', required: ['svg'], additionalProperties: false,
    properties: { svg: { type: 'string', minLength: 1, maxLength: 1_000_000 }, ...PARENT_PROPS },
  },
  ...MUT,
  run({ svg, parent, before }, { editor }) {
    const doc = requireDoc(editor);
    const text = /^\s*(<\?xml[^>]*>\s*)?(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(svg) ? svg : `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${svg}</svg>`;
    const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (parsed.getElementsByTagName('parsererror').length || parsed.documentElement.localName !== 'svg') {
      throw new InputError('Not well-formed SVG markup (check the xmlns and that every tag is closed).');
    }
    const root = document.importNode(parsed.documentElement, true);
    const report = sanitize(root, emptyReport());
    const defs = Array.from(root.children).filter((c) => c.localName === 'defs').flatMap((d) => Array.from(d.children));
    const content = Array.from(root.children).filter((c) => c.localName !== 'defs');
    if (!content.length && !defs.length) throw new InputError('The markup has no elements');
    uniquifyIds([...defs, ...content], collectIds(doc));
    const place = placeFor(editor, 'g', parent, before);
    const docDefs = defs.length ? defsOf(editor) : null;
    const roots: { el: Element; place: Placed }[] = [
      ...defs.map((el) => ({ el, place: { parent: docDefs!.defs, before: null, newDefs: docDefs!.isNew ? docDefs!.defs : null } })),
      ...content.map((el) => ({ el, place })),
    ];
    const created = insertBuilt(editor, roots, 'Insert SVG');
    editor.selectElements(content);
    return { created: created.length > 200 ? created.slice(0, 200) : created, createdCount: created.length, removedForSafety: describeReport(report) || null };
  },
};

// ---------------------------------------------------------------- curve_create_symbol

interface SymbolInput {
  fromRefs?: string[]; content?: NodeSpec[]; replaceOriginals?: boolean;
  id?: string; viewBox?: string; title?: string;
  place?: { x: number; y: number; width?: number; height?: number }[];
}

export const createSymbol: AgentTool<SymbolInput> = {
  name: 'create_symbol',
  title: 'Create symbol',
  description:
    'Create a reusable <symbol> in <defs> from existing elements (fromRefs: copied, or moved with replaceOriginals, which leaves a <use> in their place) or from element specs (content), ' +
    'then place <use> instances at x, y (width / height default to the symbol size). One undo step.',
  inputSchema: {
    type: 'object', additionalProperties: false,
    $defs: { node: NODE_SCHEMA },
    properties: {
      fromRefs: REFS_SCHEMA,
      replaceOriginals: { type: 'boolean', default: false },
      content: { type: 'array', maxItems: LIMITS.nodes, items: { $ref: '#/$defs/node' } },
      id: { type: 'string', maxLength: 200 },
      viewBox: { type: 'string', maxLength: 100, description: 'Default: the bounds of fromRefs, or required with content.' },
      title: { type: 'string', maxLength: 200 },
      place: {
        type: 'array', maxItems: 1000,
        items: { type: 'object', required: ['x', 'y'], additionalProperties: false, properties: { x: NUMBER, y: NUMBER, width: { type: 'number', minimum: 0 }, height: { type: 'number', minimum: 0 } } },
      },
    },
  },
  ...MUT,
  run(inp, { editor }) {
    const doc = requireDoc(editor);
    const sources = inp.fromRefs ? resolveAll(editor, inp.fromRefs) : [];
    if (!sources.length && !inp.content?.length) throw new InputError('Give fromRefs or content');
    let viewBox = inp.viewBox;
    let bounds: { x: number; y: number; width: number; height: number } | null = null;
    if (sources.length) {
      const parent = sources[0].parentElement;
      if (sources.some((s) => s.parentElement !== parent)) throw new InputError('fromRefs must share one parent');
      bounds = unionRect(sources.map((s) => editor.getBox(s)?.box ?? { x: 0, y: 0, width: 0, height: 0 }));
      viewBox ??= [bounds.x, bounds.y, bounds.width, bounds.height].map(num).join(' ');
    }
    if (!viewBox) throw new InputError('viewBox is required when the symbol is built from content');
    const vb = viewBox.trim().split(/[\s,]+/).map(Number);
    if (vb.length !== 4 || vb.some((v) => !Number.isFinite(v))) throw new InputError('viewBox is "minX minY width height"');
    const children: NodeSpec[] = [...(inp.title ? [{ tag: 'title', text: inp.title }] : []), ...(inp.content ?? [])];
    const { el: symbol, created } = create(editor, { tag: 'symbol', attributes: { ...(inp.id ? { id: inp.id } : {}), viewBox }, children }, 'Create symbol');
    const origParent = sources[0]?.parentElement ?? null;
    if (sources.length) {
      if (inp.replaceOriginals) editor.moveElements(sources, symbol, null);
      else {
        const clones = sources.map((s) => s.cloneNode(true) as Element);
        uniquifyIds(clones, collectIds(doc));
        editor.insertNodes(clones.map((c) => ({ el: c, parent: symbol, before: null })), 'Copy into symbol');
      }
    }
    const placements = [...(inp.place ?? [])];
    if (inp.replaceOriginals && bounds) placements.unshift({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
    const uses: Element[] = [];
    for (const p of placements) {
      const spec: NodeSpec = { tag: 'use', attributes: { href: `#${symbol.id}`, x: p.x, y: p.y, width: p.width ?? vb[2], height: p.height ?? vb[3] } };
      const place = placeFor(editor, 'use', inp.replaceOriginals && origParent ? refOf(origParent) : undefined);
      const use = buildNode(editor, spec, place.parent.localName);
      created.push(...insertBuilt(editor, [{ el: use, place }], 'Place symbol'));
      uses.push(use);
    }
    editor.selectElements(uses);
    return { id: symbol.id, ref: refOf(symbol), instances: uses.map((u) => summary(editor, u)), created };
  },
};

export const CREATE_TOOLS = [createElement, drawShape, addText, createPaint, createEffect, insertSvg, createSymbol];
