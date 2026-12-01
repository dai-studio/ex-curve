// WebMCP bridge and tools, against the real mounted editor with a fake document.modelContext.
// Covers the design's tests: "Bridge registration", "Create every catalog element",
// "Nested structures in one step" and "Input validation".
import { mountCurve, type CurveHandle } from '../src/embed';
import { CATALOG, BY_TAG, type CatalogEntry } from '../src/agent/svgCatalog';
import { AGENT_TOOLS } from '../src/agent/webmcp';
import type { ModelContextTool, ModelContextRegisterToolOptions } from '../src/agent/types';
import type { NodeSpec } from '../src/agent/build';

class FakeModelContext {
  tools = new Map<string, { tool: ModelContextTool; options?: ModelContextRegisterToolOptions }>();
  async registerTool(tool: ModelContextTool, options?: ModelContextRegisterToolOptions) {
    if (this.tools.has(tool.name)) throw new Error(`duplicate ${tool.name}`);
    this.tools.set(tool.name, { tool, options });
    options?.signal?.addEventListener('abort', () => this.tools.delete(tool.name));
  }
  call(name: string, input: unknown = {}): any {
    const t = this.tools.get(name);
    if (!t) throw new Error(`tool ${name} not registered`);
    return t.tool.execute(input, {});
  }
}

let mc: FakeModelContext;
let handle: CurveHandle;
let target: HTMLElement;

beforeAll(() => {
  // jsdom lacks these browser APIs the editor uses.
  (globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= function () {};
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as any;
});

function mount(webmcp: boolean | object = true, svg = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect id="box" x="10" y="10" width="50" height="40" fill="#f00"/></svg>') {
  target = document.createElement('div');
  document.body.append(target);
  handle = mountCurve({ target, svg, displayName: 'test.svg', webmcp: webmcp as any });
  return handle;
}

beforeEach(() => {
  try { localStorage.clear(); } catch { /* none */ }
  mc = new FakeModelContext();
  Object.defineProperty(document, 'modelContext', { value: mc, configurable: true });
});

afterEach(() => {
  handle?.destroy();
  target?.remove();
  delete (document as any).modelContext;
});

const svgOf = () => handle.getSvg();
const call = (name: string, input: unknown = {}) => mc.call(`curve_${name}`, input);
const fails = (name: string, input: unknown, msg: RegExp) => expect(() => call(name, input)).toThrow(msg);

describe('bridge registration', () => {
  it('registers every tool with a valid name, description and schema', () => {
    mount();
    expect(mc.tools.size).toBe(AGENT_TOOLS.length);
    for (const [name, { tool }] of mc.tools) {
      expect(name).toMatch(/^[A-Za-z0-9_.-]{1,128}$/);
      expect(tool.description.length).toBeGreaterThan(20);
      expect((tool.inputSchema as any).type).toBe('object');
    }
    expect(mc.tools.get('curve_get_svg')!.tool.annotations).toMatchObject({ readOnlyHint: true, untrustedContentHint: true });
    expect(mc.tools.get('curve_new_document')!.tool.annotations).toMatchObject({ consequentialHint: true });
  });

  it('is off by default in embeds', () => {
    mount(false);
    expect(mc.tools.size).toBe(0);
  });

  it('is a no-op without WebMCP in the browser', () => {
    delete (document as any).modelContext;
    expect(() => mount()).not.toThrow();
  });

  it('unregisters on destroy and when the user turns agents off', async () => {
    mount();
    const state = (globalThis as any).__curve;
    state.setAgentsAllowed(false);
    expect(mc.tools.size).toBe(0);
    expect(state.agentStatus).toBe('disabled');
    state.setAgentsAllowed(true);
    expect(mc.tools.size).toBe(AGENT_TOOLS.length);
    handle.destroy();
    expect(mc.tools.size).toBe(0);
    handle = undefined as any;
  });

  it('uses a custom prefix and passes exposedTo', () => {
    mount({ prefix: 'svg_', exposedTo: ['https://agent.example'] });
    const t = mc.tools.get('svg_create_element')!;
    expect(t.options?.exposedTo).toEqual(['https://agent.example']);
    expect(mc.tools.get('svg_get_document')!.tool.description).not.toContain('curve_');
  });
});

describe('read tools', () => {
  it('describe the document, elements and points', () => {
    mount();
    const d = call('get_document');
    expect(d).toMatchObject({ open: true, name: 'test.svg', width: 400, height: 300, unsavedChanges: false });
    const list = call('list_elements');
    expect(list.elements).toHaveLength(1);
    expect(list.elements[0]).toMatchObject({ tag: 'rect', id: 'box', bbox: { x: 10, y: 10, width: 50, height: 40 } });
    const el = call('get_element', { ref: list.elements[0].ref });
    expect(el.attributes.fill).toBe('#f00');
    expect(el.points.length).toBeGreaterThan(0);
    expect(call('get_element', { ref: '#box' }).ref).toBe(list.elements[0].ref);
    expect(call('get_svg').svg).toContain('<rect id="box"');
  });
});

/** Wrap a child-only element in the parents it needs, up to a creatable root. */
function specFor(e: CatalogEntry): { spec: NodeSpec; parent?: string } {
  let spec: NodeSpec = { tag: e.tag, attributes: e.sample, ...(e.sampleChildren ? { children: e.sampleChildren } : {}), ...(e.text ? { text: 'Hello' } : {}) };
  if (e.html) spec.html = '<p>Hi <b>there</b></p>';
  let cur = e;
  while (cur.placement === 'child') {
    const p = cur.parents![0];
    if (p === 'svg') return { spec, parent: 'root' };
    const pe = p === '*' ? BY_TAG.get('rect')! : BY_TAG.get(p)!;
    const siblings = (pe.sampleChildren ?? []).filter((c) => c.tag !== spec.tag);
    spec = { tag: pe.tag, attributes: pe.sample, children: [...siblings, spec] };
    cur = pe;
  }
  return { spec };
}

describe('create every catalog element', () => {
  for (const entry of CATALOG) {
    it(`<${entry.tag}>`, () => {
      mount();
      const before = svgOf();
      const { spec, parent } = specFor(entry);
      const r = call('create_element', { ...spec, ...(parent ? { parent } : {}) });
      const made = r.created.find((c: any) => c.tag === entry.tag);
      expect(made, `created ${entry.tag}`).toBeTruthy();
      const doc = new DOMParser().parseFromString(svgOf(), 'image/svg+xml');
      const found = Array.from(doc.getElementsByTagName(entry.tag));
      expect(found.length, `${entry.tag} in getSvg()`).toBeGreaterThan(0);
      if (entry.placement === 'defs') expect(found[0].parentElement!.localName).toBe('defs');
      if (entry.needsId) expect(found[0].getAttribute('id')).toBeTruthy();
      // One undo step removes everything the call created (including a new <defs>).
      handle.undo();
      expect(svgOf()).toBe(before);
      handle.redo();
      expect(svgOf()).toContain(`<${entry.tag}`);
    });
  }

  it('rejects script', () => {
    mount();
    fails('create_element', { tag: 'script', text: 'alert(1)' }, /must be one of|script/);
  });
});

describe('nested structures in one step', () => {
  it('gradient with stops applied to a rect', () => {
    mount();
    const r = call('create_paint', { kind: 'radial', stops: [{ offset: 0, color: '#fff' }, { offset: 0.5, color: '#f80' }, { offset: 1, color: '#000', opacity: 0.5 }], applyTo: [{ ref: '#box' }] });
    expect(r.paint).toMatch(/^url\(#radialGradient-\d+\)$/);
    expect(svgOf()).toContain(`fill="${r.paint}"`);
    expect(svgOf().match(/<stop /g)).toHaveLength(3);
    handle.undo();
    expect(svgOf()).toContain('fill="#f00"');
    expect(svgOf()).not.toContain('radialGradient');
  });

  it('filter preset applied to a group, text with spans and on a path', () => {
    mount();
    const g = call('create_element', { tag: 'g', children: [{ tag: 'circle', attributes: { cx: 50, cy: 50, r: 20 } }] });
    const f = call('create_effect', { kind: 'filter', preset: 'glow', color: '#0ff', applyTo: [g.created[0].ref] });
    expect(svgOf()).toContain(`filter="url(#${f.id})"`);
    expect(svgOf()).toContain('<feMergeNode');
    const p = call('draw_shape', { shape: 'path', d: 'M0 100 C 50 0 150 0 200 100' });
    const t = call('add_text', { x: 10, y: 20, spans: [{ text: 'Hello ' }, { text: 'world', fontWeight: 'bold' }], pathRef: p.ref });
    expect(t.created.map((c: any) => c.tag)).toEqual(['text', 'textPath', 'tspan', 'tspan']);
    expect(svgOf()).toMatch(/<path [^>]*id="text-path-1"/);
    handle.undo(); // the text, and the path's new id, in one step
    expect(svgOf()).not.toContain('text-path-1');
  });

  it('marker, clipPath from existing elements, and a symbol with instances', () => {
    mount();
    const line = call('draw_shape', { shape: 'line', x1: 0, y1: 0, x2: 100, y2: 0 });
    call('create_effect', { kind: 'marker', content: [{ tag: 'path', attributes: { d: 'M0 0 L10 5 L0 10 z' } }], applyTo: [line.ref], markerPosition: 'end' });
    expect(svgOf()).toMatch(/marker-end="url\(#marker-1\)"/);
    const c = call('draw_shape', { shape: 'circle', cx: 30, cy: 30, r: 20 });
    call('create_effect', { kind: 'clipPath', moveRefs: [c.ref], applyTo: ['#box'] });
    expect(svgOf()).toMatch(/<clipPath id="clipPath-1"><circle/);
    const s = call('create_symbol', { fromRefs: ['#box'], replaceOriginals: true, place: [{ x: 200, y: 200 }] });
    expect(s.instances).toHaveLength(2);
    expect(svgOf()).toMatch(/<symbol id="symbol-1" viewBox="10 10 50 40"><rect id="box"/);
  });

  it('insert_svg sanitises and merges defs', () => {
    mount();
    const r = call('insert_svg', { svg: '<defs><linearGradient id="box"><stop offset="0"/></linearGradient></defs><rect width="5" height="5" fill="url(#box)" onclick="x()"/><script>x()</script>' });
    expect(r.removedForSafety).toMatch(/script.*unsafe attribute/);
    expect(svgOf()).toContain('<linearGradient id="box-2"');
    expect(svgOf()).toContain('fill="url(#box-2)"');
    expect(svgOf()).not.toContain('onclick');
  });
});

describe('edit tools', () => {
  it('edit natively and as one step each', () => {
    mount();
    call('transform', { refs: ['#box'], moveBy: { dx: 5, dy: 0 } });
    expect(svgOf()).toContain('<rect id="box" x="15" y="10"');
    call('set_style', { refs: ['#box'], properties: { fill: '#00f', 'stroke-width': 2 } });
    expect(svgOf()).toContain('fill="#00f"');
    const path = call('draw_shape', { shape: 'path', d: 'M0 0 L100 0' });
    const pts = call('get_element', { ref: path.ref }).points;
    const end = pts.find((p: any) => p.kind === 'anchor' && p.x === 100);
    call('edit_points', { ref: path.ref, moves: [{ pointId: end.id, x: 100, y: 50 }] });
    expect(svgOf()).toContain('d="M0 0 L100 50"');
    const grp = call('arrange', { op: 'group', refs: ['#box', path.ref] });
    expect(grp.elements[0].tag).toBe('g');
    const undo = (globalThis as any).__curve.editor.history.undoLabel;
    expect(undo).toBe('Agent: Arrange');
    call('run_command', { id: 'undo' });
    expect(svgOf()).not.toContain('<g>');
  });

  it('new_document refuses to discard unsaved changes', () => {
    mount();
    call('draw_shape', { shape: 'circle', cx: 1, cy: 1, r: 1 });
    fails('new_document', { width: 100, height: 100 }, /unsaved changes/);
    expect(call('new_document', { width: 100, height: 100, discardChanges: true })).toMatchObject({ width: 100 });
    expect(call('get_document').width).toBe(100);
  });
});

describe('input validation', () => {
  it('rejects bad input with a message and leaves the document unchanged', () => {
    mount();
    const before = svgOf();
    const ed = (globalThis as any).__curve.editor;
    const undo = ed.history.undoLabel;
    fails('create_element', { tag: 'blink' }, /must be one of/);
    fails('create_element', { tag: 'stop' }, /must be created inside/);
    fails('create_element', { tag: 'rect', attributes: { onclick: 'x()' } }, /Event handler/);
    fails('create_element', { tag: 'a', attributes: { href: 'javascript:alert(1)' } }, /Rejected for safety/);
    fails('create_element', { tag: 'g', children: [{ tag: 'rect' }, { tag: 'stop' }] }, /must be inside/);
    fails('create_element', { tag: 'rect', attributes: { id: 'box' } }, /already used/);
    fails('set_attributes', { ref: 'e999999', set: { x: 1 } }, /No element "e999999"/);
    fails('set_attributes', { ref: '#box', set: { href: 'javascript:alert(1)' } }, /Rejected for safety/);
    fails('draw_shape', { shape: 'rect', x: 'a' }, /must be number/);
    fails('draw_shape', { shape: 'rect', x: 1 }, /needs y, width, height/);
    fails('transform', { refs: ['#box'], spin: 1 }, /not a known field/);
    fails('insert_svg', { svg: '<rect' }, /well-formed/);
    fails('create_element', { tag: 'text', text: 'x'.repeat(20_000) }, /too long/);
    expect(svgOf()).toBe(before);
    expect(ed.history.undoLabel).toBe(undo);
  });

  it('rolls back a call that fails halfway', () => {
    mount();
    const before = svgOf();
    // The gradient is created, then applying it to a missing element fails: nothing remains.
    fails('create_paint', { kind: 'linear', stops: [{ offset: 0, color: '#000' }, { offset: 1, color: '#fff' }], applyTo: [{ ref: '#nope' }] }, /No element with id "nope"/);
    expect(svgOf()).toBe(before);
  });
});
