import { beforeAll, describe, expect, it } from 'vitest';
import type * as AppModule from '../app';
import type * as SnapModule from '../snap';
import { defaultStyles } from '../model';
import { distToSeg } from '../geom';

let A: typeof AppModule;
let S: typeof SnapModule;
beforeAll(async () => {
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 0;
  A = await import('../app');
  S = await import('../snap');
});

describe('snapping onto walls', () => {
  const setup = () => {
    A.newDocument();
    const d = A.app.doc;
    A.app.view = { z: 0.1, tx: 0, ty: 0 }; // 10 px snap reach = 100 mm
    // An angled wall, so its middle is off the grid.
    d.shapes.push({ id: 'w', type: 'wall', layer: d.layers[1].id, level: d.activeLevel, style: defaultStyles().wall, a: { x: 0, y: 0 }, b: { x: 4000, y: 1000 }, thickness: 100 });
    return d.shapes[0] as { a: { x: number; y: number }; b: { x: number; y: number } };
  };

  it('lands on the centreline partway along a wall', () => {
    const w = setup();
    const r = S.snap({ x: 1030, y: 290 });
    expect(r.kind).toBe('on');
    expect(distToSeg(r.p, w.a, w.b)).toBeLessThan(1e-6);
  });

  it('lands where an angle-snapped line meets the wall', () => {
    setup();
    const r = S.snap({ x: 1000, y: 280 }, { anchor: { x: 1000, y: 3000 } });
    expect(r.kind).toBe('on');
    expect(r.p.x).toBeCloseTo(1000);
    expect(r.p.y).toBeCloseTo(250);
  });

  it('prefers wall ends and midpoints, and can be turned off', () => {
    setup();
    expect(S.snap({ x: 30, y: 20 }).kind).toBe('end');
    expect(S.snap({ x: 2030, y: 540 }).kind).toBe('mid');
    expect(S.snap({ x: 1030, y: 290 }, { noWall: true }).kind).not.toBe('on');
    expect(S.snap({ x: 1030, y: 290 }, { free: true }).kind).toBe('none');
  });
});
