import { History } from '../src/engine/history';

const el = () => document.createElementNS('http://www.w3.org/2000/svg', 'rect');

describe('History state ids', () => {
  it('starts at 0 and returns to the same id after undo', () => {
    const h = new History();
    const r = el();
    expect(h.stateId).toBe(0);
    r.setAttribute('x', '1');
    h.pushAttr('Move', [{ el: r, before: { x: null }, after: { x: '1' } }]);
    const a = h.stateId;
    expect(a).toBeGreaterThan(0);
    r.setAttribute('x', '2');
    h.pushAttr('Move', [{ el: r, before: { x: '1' }, after: { x: '2' } }]);
    expect(h.stateId).not.toBe(a);
    h.undo();
    expect(h.stateId).toBe(a);
    expect(r.getAttribute('x')).toBe('1');
    h.undo();
    expect(h.stateId).toBe(0);
    h.redo();
    expect(h.stateId).toBe(a);
  });

  it('drops no-op patches and exposes labels', () => {
    const h = new History();
    h.pushAttr('Nothing', [{ el: el(), before: { x: '1' }, after: { x: '1' } }]);
    expect(h.canUndo).toBe(false);
    h.pushAttr('Move', [{ el: el(), before: { x: '1' }, after: { x: '2' } }]);
    expect(h.undoLabel).toBe('Move');
    h.undo();
    expect(h.redoLabel).toBe('Move');
  });
});

describe('History.transaction (agent tool calls)', () => {
  it('merges everything recorded into one labelled step', () => {
    const h = new History();
    const r = el();
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    h.transaction('Agent: Create', () => {
      h.mutate('Insert', [{ type: 'insert', el: r, parent: g, before: null }]);
      r.setAttribute('fill', 'red');
      h.pushAttr('Fill', [{ el: r, before: { fill: null }, after: { fill: 'red' } }]);
    });
    expect(h.undoLabel).toBe('Agent: Create');
    h.undo();
    expect(g.childNodes.length).toBe(0);
    expect(r.getAttribute('fill')).toBeNull();
    expect(h.canUndo).toBe(false);
    h.redo();
    expect(g.firstChild).toBe(r);
    expect(r.getAttribute('fill')).toBe('red');
  });

  it('relabels a single entry and rolls back when the work throws', () => {
    const h = new History();
    const r = el();
    h.transaction('Agent: Move', () => { r.setAttribute('x', '1'); h.pushAttr('Move', [{ el: r, before: { x: null }, after: { x: '1' } }]); });
    expect(h.undoLabel).toBe('Agent: Move');
    const id = h.stateId;
    expect(() => h.transaction('Agent: Bad', () => {
      r.setAttribute('x', '2');
      h.pushAttr('Move', [{ el: r, before: { x: '1' }, after: { x: '2' } }]);
      throw new Error('boom');
    })).toThrow('boom');
    expect(r.getAttribute('x')).toBe('1');
    expect(h.stateId).toBe(id);
    expect(h.canRedo).toBe(false);
  });
});
