import { beforeAll, describe, expect, it } from 'vitest';
import type * as AppModule from '../app';
import { bounds, findShape, newDoc, openingsByWall, type WallShape } from '../model';
import { takeSnapshot } from '../snapshot';
import { tierFor } from '../perf';

let A: typeof AppModule;
beforeAll(async () => {
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 0;
  A = await import('../app');
});

const walls = (n: number) => A.mutate(() => {
  for (let i = 0; i < n; i++) A.addShape({ type: 'wall', a: { x: i * 1000, y: 0 }, b: { x: i * 1000 + 900, y: 0 }, thickness: 100 });
});

describe('snapshots', () => {
  it('shares everything that did not change with the one before', () => {
    A.newDocument();
    walls(50);
    const d = A.app.doc;
    const one = takeSnapshot(d);
    expect(takeSnapshot(d, one)).toBe(one);
    (d.shapes[7] as WallShape).thickness = 250;
    const two = takeSnapshot(d, one);
    expect(two).not.toBe(one);
    expect(two.shapes.filter((s, i) => s !== one.shapes[i])).toHaveLength(1);
    expect(two.rest).toEqual(one.rest);
    d.roof.pitch = 31;
    expect(takeSnapshot(d, two).shapes).toBe(two.shapes);
  });

  it('undo puts back only what changed, so panels keep working on the same objects', () => {
    A.newDocument();
    walls(5);
    const d = A.app.doc;
    const [s0, layer] = [d.shapes[0], d.layers[0]];
    A.mutate(() => { (d.shapes[3] as WallShape).thickness = 300; });
    A.undo();
    expect(A.app.doc).toBe(d);
    expect((d.shapes[3] as WallShape).thickness).toBe(100);
    expect(d.shapes[0]).toBe(s0);
    expect(d.layers[0]).toBe(layer);
    A.redo();
    expect((d.shapes[3] as WallShape).thickness).toBe(300);
  });

  it('undoes and redoes adding, deleting and reordering in any mix', () => {
    A.newDocument();
    const states = [JSON.stringify(A.app.doc)];
    const step = (fn: () => void) => { fn(); states.push(JSON.stringify(A.app.doc)); };
    step(() => walls(6));
    step(() => { A.select([A.app.doc.shapes[2].id]); A.deleteSelection(); });
    step(() => { A.select([A.app.doc.shapes[0].id]); A.arrange('front'); });
    step(() => { A.select([A.app.doc.shapes[1].id]); A.duplicate(); });
    step(() => A.addLevel(true));
    step(() => A.deleteLevel(A.app.doc.levels[0].id));
    for (let i = states.length - 2; i >= 0; i--) { A.undo(); expect(JSON.stringify(A.app.doc)).toBe(states[i]); }
    for (let i = 1; i < states.length; i++) { A.redo(); expect(JSON.stringify(A.app.doc)).toBe(states[i]); }
  });

  it('cancelling a change half-way restores the drawing, and is not an undo step', () => {
    A.newDocument();
    walls(3);
    A.markSaved('/x.sdraw', 'x.sdraw');
    const before = JSON.stringify(A.app.doc);
    A.begin();
    (A.app.doc.shapes[1] as WallShape).b.x += 500;
    A.redraw();
    A.app.doc.shapes = A.app.doc.shapes.slice(1);
    A.cancel();
    expect(JSON.stringify(A.app.doc)).toBe(before);
    expect(A.isDirty()).toBe(false);
  });

  it('notices unsaved changes, and that undoing them leaves none', () => {
    A.newDocument();
    walls(3);
    A.markSaved('/x.sdraw', 'x.sdraw');
    expect(A.isDirty()).toBe(false);
    const rev = A.docRev();
    A.select([A.app.doc.shapes[0].id]);
    expect(A.docRev()).toBe(rev); // selecting is not a change
    A.moveSelection({ x: 100, y: 0 });
    expect(A.docRev()).toBeGreaterThan(rev);
    expect(A.isDirty()).toBe(true);
    A.undo();
    expect(A.isDirty()).toBe(false);
    A.markUnsaved();
    expect(A.isDirty()).toBe(true);
  });
});

describe('shape lookups', () => {
  it('keep up with shapes being added and removed', () => {
    const d = newDoc();
    const base = { layer: d.activeLayer, level: d.activeLevel, style: { stroke: '#000', strokeWidth: 0.5, fill: null, dash: 'solid' as const } };
    d.shapes.push({ ...base, id: 'w', type: 'wall', a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, thickness: 100 });
    expect(findShape(d, 'w')?.id).toBe('w');
    expect(findShape(d, 'o')).toBeUndefined();
    d.shapes.push({ ...base, id: 'o', type: 'opening', kind: 'window', wall: 'w', t: 1500, width: 1000, hinge: 'start', side: 1 });
    expect(openingsByWall(d).get('w')?.map((o) => o.id)).toEqual(['o']);
    expect(bounds(findShape(d, 'o')!, d)).toEqual({ x0: 1000, y0: -50, x1: 2000, y1: 50 });
    d.shapes = d.shapes.filter((s) => s.id !== 'o');
    expect(findShape(d, 'o')).toBeUndefined();
    expect(openingsByWall(d).get('w')).toBeUndefined();
  });
});

describe('automatic performance', () => {
  it('suits the machine', () => {
    expect(tierFor(4, 4)).toBe('low');
    expect(tierFor(16, 2)).toBe('low');
    expect(tierFor(8, 4)).toBe('medium');
    expect(tierFor(undefined, 8)).toBe('medium');
    expect(tierFor(8, 8)).toBe('high');
    expect(tierFor(32, 16)).toBe('high');
  });
});
