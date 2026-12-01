// src/agent/svgCatalog.ts
// The SVG element catalog: the single source for what agents can create through WebMCP
// (design: "SVG element catalog", requirement "Every SVG element type is creatable").
// Per tag: category, where it may be placed, what it may contain and a minimal valid sample.
// script is not in the catalog: the sanitiser removes it (rule "Sanitise imports").

export type Category =
  | 'shape' | 'text' | 'container' | 'structure' | 'embedded' | 'paint' | 'clip' | 'marker'
  | 'filter' | 'filter-primitive' | 'light-source' | 'transfer-function' | 'animation' | 'descriptive';

/**
 * - canvas: rendered content; default parent is the current scope (root, entered group).
 * - defs: definitions (rule "Definition-only elements live in defs"); default parent is <defs>.
 * - child: only inside one of `parents` ('*' = any element), which must be given.
 */
export type Placement = 'canvas' | 'defs' | 'child';

export interface CatalogEntry {
  tag: string;
  category: Category;
  placement: Placement;
  parents?: string[];
  /** May hold text content (`text` input). */
  text?: boolean;
  /** foreignObject: may hold sanitised XHTML (`html` input). */
  html?: boolean;
  /** Definitions are referenced by id, so one is generated when none is given. */
  needsId?: boolean;
  /** Minimal valid attributes (documentation and the coverage test). */
  sample: Record<string, string>;
  /** Children the sample needs to be meaningful (e.g. a gradient's stops). */
  sampleChildren?: { tag: string; attributes?: Record<string, string>; text?: string }[];
  /** Children are expected (shown in the tool description). */
  note?: string;
}

const FE_PARENTS = ['filter'];
const LIGHTING = ['feDiffuseLighting', 'feSpecularLighting'];
const fe = (tag: string, sample: Record<string, string>, extra: Partial<CatalogEntry> = {}): CatalogEntry =>
  ({ tag, category: 'filter-primitive', placement: 'child', parents: FE_PARENTS, sample: { result: tag.slice(2).toLowerCase(), ...sample }, ...extra });

export const CATALOG: CatalogEntry[] = [
  // Basic shapes
  { tag: 'rect', category: 'shape', placement: 'canvas', sample: { x: '10', y: '10', width: '80', height: '60' } },
  { tag: 'circle', category: 'shape', placement: 'canvas', sample: { cx: '50', cy: '50', r: '40' } },
  { tag: 'ellipse', category: 'shape', placement: 'canvas', sample: { cx: '60', cy: '40', rx: '50', ry: '30' } },
  { tag: 'line', category: 'shape', placement: 'canvas', sample: { x1: '0', y1: '0', x2: '100', y2: '50', stroke: '#000' } },
  { tag: 'polyline', category: 'shape', placement: 'canvas', sample: { points: '0,0 50,25 100,0', fill: 'none', stroke: '#000' } },
  { tag: 'polygon', category: 'shape', placement: 'canvas', sample: { points: '50,0 100,100 0,100' } },
  { tag: 'path', category: 'shape', placement: 'canvas', sample: { d: 'M0 0 C 40 -40 60 40 100 0' } },

  // Text
  { tag: 'text', category: 'text', placement: 'canvas', text: true, sample: { x: '10', y: '40' }, note: 'Use text, or tspan / textPath children.' },
  { tag: 'tspan', category: 'text', placement: 'child', parents: ['text', 'tspan', 'textPath'], text: true, sample: { dx: '4' } },
  { tag: 'textPath', category: 'text', placement: 'child', parents: ['text'], text: true, sample: { href: '#curve-path' }, note: 'href points at a path id.' },

  // Containers and structure
  { tag: 'g', category: 'container', placement: 'canvas', sample: {} },
  { tag: 'svg', category: 'container', placement: 'canvas', sample: { x: '0', y: '0', width: '100', height: '100', viewBox: '0 0 100 100' } },
  { tag: 'a', category: 'container', placement: 'canvas', sample: { href: 'https://example.com' } },
  { tag: 'switch', category: 'container', placement: 'canvas', sample: {} },
  { tag: 'defs', category: 'structure', placement: 'child', parents: ['svg'], sample: {} },
  { tag: 'symbol', category: 'structure', placement: 'defs', needsId: true, sample: { viewBox: '0 0 24 24' } },
  { tag: 'use', category: 'structure', placement: 'canvas', sample: { href: '#symbol', x: '0', y: '0' }, note: 'href points at a symbol or element id.' },
  { tag: 'view', category: 'structure', placement: 'child', parents: ['svg'], needsId: true, sample: { viewBox: '0 0 50 50' } },

  // Embedded content
  { tag: 'image', category: 'embedded', placement: 'canvas', sample: { href: 'data:image/png;base64,iVBORw0KGgo=', x: '0', y: '0', width: '50', height: '50' } },
  { tag: 'foreignObject', category: 'embedded', placement: 'canvas', html: true, sample: { x: '0', y: '0', width: '120', height: '60' }, note: 'Use html for XHTML content (sanitised).' },

  // Paint servers
  { tag: 'linearGradient', category: 'paint', placement: 'defs', needsId: true, sample: { x1: '0', y1: '0', x2: '1', y2: '0' },
    sampleChildren: [{ tag: 'stop', attributes: { offset: '0', 'stop-color': '#4d47bd' } }, { tag: 'stop', attributes: { offset: '1', 'stop-color': '#753cec' } }] },
  { tag: 'radialGradient', category: 'paint', placement: 'defs', needsId: true, sample: { cx: '0.5', cy: '0.5', r: '0.5' },
    sampleChildren: [{ tag: 'stop', attributes: { offset: '0', 'stop-color': '#fff' } }, { tag: 'stop', attributes: { offset: '1', 'stop-color': '#000' } }] },
  { tag: 'stop', category: 'paint', placement: 'child', parents: ['linearGradient', 'radialGradient'], sample: { offset: '0', 'stop-color': '#000' } },
  { tag: 'pattern', category: 'paint', placement: 'defs', needsId: true, sample: { width: '10', height: '10', patternUnits: 'userSpaceOnUse' },
    sampleChildren: [{ tag: 'circle', attributes: { cx: '5', cy: '5', r: '2' } }] },

  // Clipping and masking
  { tag: 'clipPath', category: 'clip', placement: 'defs', needsId: true, sample: {}, sampleChildren: [{ tag: 'circle', attributes: { cx: '50', cy: '50', r: '40' } }] },
  { tag: 'mask', category: 'clip', placement: 'defs', needsId: true, sample: {}, sampleChildren: [{ tag: 'rect', attributes: { width: '100', height: '100', fill: '#fff' } }] },

  // Markers
  { tag: 'marker', category: 'marker', placement: 'defs', needsId: true, sample: { viewBox: '0 0 10 10', refX: '5', refY: '5', markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse' },
    sampleChildren: [{ tag: 'path', attributes: { d: 'M0 0 L10 5 L0 10 z' } }] },

  // Filters
  { tag: 'filter', category: 'filter', placement: 'defs', needsId: true, sample: {}, sampleChildren: [{ tag: 'feGaussianBlur', attributes: { stdDeviation: '2' } }] },
  fe('feBlend', { in: 'SourceGraphic', in2: 'BackgroundImage', mode: 'multiply' }),
  fe('feColorMatrix', { type: 'saturate', values: '0.5' }),
  fe('feComponentTransfer', {}, { sampleChildren: [{ tag: 'feFuncA', attributes: { type: 'linear', slope: '0.5' } }] }),
  { tag: 'feFuncR', category: 'transfer-function', placement: 'child', parents: ['feComponentTransfer'], sample: { type: 'identity' } },
  { tag: 'feFuncG', category: 'transfer-function', placement: 'child', parents: ['feComponentTransfer'], sample: { type: 'identity' } },
  { tag: 'feFuncB', category: 'transfer-function', placement: 'child', parents: ['feComponentTransfer'], sample: { type: 'identity' } },
  { tag: 'feFuncA', category: 'transfer-function', placement: 'child', parents: ['feComponentTransfer'], sample: { type: 'identity' } },
  fe('feComposite', { in: 'SourceGraphic', in2: 'SourceAlpha', operator: 'in' }),
  fe('feConvolveMatrix', { order: '3', kernelMatrix: '0 -1 0 -1 5 -1 0 -1 0' }),
  fe('feDiffuseLighting', { surfaceScale: '2', 'lighting-color': '#fff' }, { sampleChildren: [{ tag: 'feDistantLight', attributes: { azimuth: '45', elevation: '45' } }] }),
  fe('feSpecularLighting', { specularExponent: '20', 'lighting-color': '#fff' }, { sampleChildren: [{ tag: 'fePointLight', attributes: { x: '50', y: '50', z: '100' } }] }),
  { tag: 'feDistantLight', category: 'light-source', placement: 'child', parents: LIGHTING, sample: { azimuth: '45', elevation: '45' } },
  { tag: 'fePointLight', category: 'light-source', placement: 'child', parents: LIGHTING, sample: { x: '0', y: '0', z: '50' } },
  { tag: 'feSpotLight', category: 'light-source', placement: 'child', parents: LIGHTING, sample: { x: '0', y: '0', z: '50', pointsAtX: '50', pointsAtY: '50', limitingConeAngle: '30' } },
  fe('feDisplacementMap', { in: 'SourceGraphic', in2: 'turbulence', scale: '10' }),
  fe('feDropShadow', { dx: '2', dy: '2', stdDeviation: '2' }),
  fe('feFlood', { 'flood-color': '#000', 'flood-opacity': '0.5' }),
  fe('feGaussianBlur', { stdDeviation: '2' }),
  fe('feImage', { href: '#symbol' }),
  fe('feMerge', {}, { sampleChildren: [{ tag: 'feMergeNode', attributes: { in: 'SourceGraphic' } }] }),
  { tag: 'feMergeNode', category: 'filter-primitive', placement: 'child', parents: ['feMerge'], sample: { in: 'SourceGraphic' } },
  fe('feMorphology', { operator: 'dilate', radius: '1' }),
  fe('feOffset', { dx: '2', dy: '2' }),
  fe('feTile', { in: 'SourceGraphic' }),
  fe('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.05', numOctaves: '2' }),

  // Animation (animates its parent; the sanitiser removes ones that target href or on*)
  { tag: 'animate', category: 'animation', placement: 'child', parents: ['*'], sample: { attributeName: 'opacity', values: '1;0.2;1', dur: '2s', repeatCount: 'indefinite' } },
  { tag: 'animateMotion', category: 'animation', placement: 'child', parents: ['*'], sample: { path: 'M0 0 L50 0', dur: '2s', repeatCount: 'indefinite' } },
  { tag: 'animateTransform', category: 'animation', placement: 'child', parents: ['*'], sample: { attributeName: 'transform', type: 'rotate', from: '0', to: '360', dur: '4s', repeatCount: 'indefinite' } },
  { tag: 'set', category: 'animation', placement: 'child', parents: ['*'], sample: { attributeName: 'fill', to: 'red', begin: '1s' } },
  { tag: 'mpath', category: 'animation', placement: 'child', parents: ['animateMotion'], sample: { href: '#motion-path' } },

  // Descriptive and style
  { tag: 'title', category: 'descriptive', placement: 'child', parents: ['*'], text: true, sample: {} },
  { tag: 'desc', category: 'descriptive', placement: 'child', parents: ['*'], text: true, sample: {} },
  { tag: 'metadata', category: 'descriptive', placement: 'child', parents: ['*'], text: true, sample: {} },
  { tag: 'style', category: 'descriptive', placement: 'child', parents: ['svg', 'defs', 'g', 'symbol'], text: true, sample: {} },
];

export const BY_TAG = new Map(CATALOG.map((e) => [e.tag, e]));
export const TAGS = CATALOG.map((e) => e.tag);

/** Tags agents may not create, with the reason. */
export const REJECTED: Record<string, string> = {
  script: 'scripts are removed for safety (Sanitise imports); Curve documents never run code',
};

/** Parents that hold rendered content (shapes, text, containers, use, embedded). */
const GRAPHICS_PARENTS = new Set(['svg', 'g', 'a', 'switch', 'defs', 'symbol', 'mask', 'pattern', 'marker']);
/** clipPath only takes shapes, text and use (plus animation / descriptive children). */
const CLIP_CONTENT = new Set<Category>(['shape', 'text']);

/** Why `tag` can't go inside `parentTag`, or null when it can. */
export function placementError(tag: string, parentTag: string): string | null {
  const e = BY_TAG.get(tag);
  if (!e) return `<${tag}> is not a creatable SVG element`;
  if (e.placement === 'child') {
    if (e.parents!.includes('*') || e.parents!.includes(parentTag)) return null;
    return `<${tag}> must be inside ${e.parents!.map((p) => `<${p}>`).join(' or ')}, not <${parentTag}>`;
  }
  if (e.placement === 'defs') {
    return parentTag === 'defs' ? null : `<${tag}> is a definition and must be inside <defs> (omit parent to use the document's <defs>)`;
  }
  if (parentTag === 'clipPath') {
    return CLIP_CONTENT.has(e.category) || tag === 'use' ? null : '<clipPath> only takes shapes, text and <use>';
  }
  if (tag === 'tspan' || tag === 'textPath') return null;
  return GRAPHICS_PARENTS.has(parentTag) ? null : `<${parentTag}> can't hold <${tag}>`;
}
