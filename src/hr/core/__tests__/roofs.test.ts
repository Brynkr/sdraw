import { describe, expect, it } from 'vitest';
import type { Level, RoofSettings } from '../model';
import { createLevel, defaultRoof } from '../defaults';
import { bboxOfLevel, type BBox } from '../geometry';
import { computeLowerRoof, rectDifference, resolveLowerRoof, uncoveredRegions } from '../roofs';

const R = (x0: number, y0: number, x1: number, y1: number): BBox => ({ min: { x: x0, y: y0 }, max: { x: x1, y: y1 } });
const area = (r: BBox) => (r.max.x - r.min.x) * (r.max.y - r.min.y);

/** Level whose walls form a rectangle with the given outer bbox (0.2 m walls, centrelines inset by 0.1). */
function boxLevel(x0: number, y0: number, x1: number, y1: number, elevation = 0, name = 'L'): Level {
  const l = createLevel(name, elevation);
  const a = { x: x0 + 0.1, y: y0 + 0.1 }, b = { x: x1 - 0.1, y: y0 + 0.1 };
  const c = { x: x1 - 0.1, y: y1 - 0.1 }, d = { x: x0 + 0.1, y: y1 - 0.1 };
  const mk = (id: string, s: typeof a, e: typeof a) => ({ id: `${name}${id}`, start: s, end: e, thickness: 0.2, height: l.height, materialId: 'mat-plaster' });
  l.walls.push(mk('1', a, b), mk('2', b, c), mk('3', c, d), mk('4', d, a));
  return l;
}
const roofOf = (over: Partial<RoofSettings> = {}): RoofSettings => ({ ...defaultRoof(), type: 'gable', ...over });
const col = (pos: number[], k: number) => pos.filter((_, i) => i % 3 === k);

describe('rectDifference', () => {
  const a = R(0, 0, 10, 8);
  it('no overlap gives the whole rectangle', () => {
    expect(rectDifference(a, R(20, 0, 25, 8))).toEqual([a]);
  });
  it('full cover gives nothing', () => {
    expect(rectDifference(a, R(-1, -1, 11, 9))).toEqual([]);
    expect(rectDifference(a, a)).toEqual([]);
  });
  it('upper in a corner gives 2 pieces covering the rest', () => {
    const d = rectDifference(a, R(6, 0, 10, 4));
    expect(d).toHaveLength(2);
    expect(d.reduce((s, r) => s + area(r), 0)).toBeCloseTo(80 - 16);
  });
  it('upper in the middle of one side gives 3 pieces', () => {
    const d = rectDifference(a, R(6, 2, 10, 6));
    expect(d).toHaveLength(3);
    expect(d.reduce((s, r) => s + area(r), 0)).toBeCloseTo(80 - 16);
  });
  it('upper fully inside gives 4 pieces', () => {
    const d = rectDifference(a, R(3, 2, 7, 6));
    expect(d).toHaveLength(4);
    expect(d.reduce((s, r) => s + area(r), 0)).toBeCloseTo(80 - 16);
  });
  it('drops slivers narrower than 0.8 m', () => {
    const g = boxLevel(0, 0, 11.3, 8.6), up = boxLevel(7.1, 0.5, 11.3, 8.1, 2.7, 'U');
    const regs = uncoveredRegions(g, up);
    expect(regs).toHaveLength(1);
    expect(regs[0].min.x).toBeCloseTo(0);
    expect(regs[0].max.x).toBeCloseTo(7.1);
    expect(regs[0].max.y - regs[0].min.y).toBeCloseTo(8.6);
  });
  it('same footprint gives no uncovered region and no roof', () => {
    const g = boxLevel(0, 0, 8, 6), up = boxLevel(0, 0, 8, 6, 2.7, 'U');
    expect(uncoveredRegions(g, up)).toEqual([]);
    expect(computeLowerRoof(g, up, roofOf())).toBeNull();
  });
});

describe('computeLowerRoof', () => {
  const g = boxLevel(0, 0, 11.3, 8.6);
  const up = boxLevel(7.1, 0, 11.3, 8.6, 2.7, 'U'); // east wing, full depth

  it('auto: skillion when adjacent to the upper storey, high edge against it', () => {
    const r = computeLowerRoof(g, up, roofOf())!;
    expect(r.pieces).toHaveLength(1);
    expect(r.pieces[0].shape).toBe('skillion');
    expect(r.pieces[0].highSide).toBe('maxX');
    expect(r.gableEndStart).toBeDefined();
    expect(r.baseY).toBeCloseTo(2.7);
  });
  it('auto: gable with the ridge along the longer side when not adjacent', () => {
    const lone = boxLevel(0, 0, 10, 6);
    const far = boxLevel(30, 30, 34, 34, 2.7, 'F');
    const r = computeLowerRoof(lone, far, roofOf())!;
    expect(r.pieces).toHaveLength(1);
    expect(r.pieces[0].shape).toBe('gable');
    expect(r.pieces[0].ridgeAxis).toBe('x');
  });
  it('explicit types force the shape; none gives null; flat is a 0.15 m slab', () => {
    const h = { ...g, lowerRoof: { type: 'gable' as const, pitchDeg: 20 } };
    expect(computeLowerRoof(h, up, roofOf())!.pieces[0].shape).toBe('gable');
    const f = computeLowerRoof({ ...g, lowerRoof: { type: 'flat', pitchDeg: 20 } }, up, roofOf())!;
    expect(f.pieces[0].shape).toBe('flat');
    const ys = col(f.positions, 1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(0.15);
    expect(computeLowerRoof({ ...g, lowerRoof: { type: 'none', pitchDeg: 20 } }, up, roofOf())).toBeNull();
  });
  it('auto follows project.roof none; an explicit type overrides it', () => {
    expect(resolveLowerRoof(g, roofOf({ type: 'none' })).type).toBe('none');
    expect(computeLowerRoof(g, up, roofOf({ type: 'none' }))).toBeNull();
    const h = { ...g, lowerRoof: { type: 'skillion' as const, pitchDeg: 15 } };
    expect(computeLowerRoof(h, up, roofOf({ type: 'none' }))).not.toBeNull();
  });
  it('caps the skillion high edge 0.3 m below the upper wall top', () => {
    const steep = { ...g, lowerRoof: { type: 'skillion' as const, pitchDeg: 70 } };
    const r = computeLowerRoof(steep, up, roofOf())!;
    const cap = up.elevation + up.height - 0.3;
    expect(r.pieces[0].topY!).toBeCloseTo(cap);
    expect(Math.max(...col(r.positions, 1))).toBeLessThanOrEqual(cap + 1e-9);
    expect(computeLowerRoof(g, up, roofOf())!.pieces[0].topY!).toBeLessThan(cap);
  });
  it('overhang on free sides only, 0.05 m into the upper storey', () => {
    const r = computeLowerRoof(g, up, roofOf({ overhang: 0.4 }))!;
    const xs = col(r.positions, 0), zs = col(r.positions, 2);
    const bb = bboxOfLevel(g)!;
    expect(Math.min(...xs)).toBeCloseTo(bb.min.x - 0.4);
    expect(Math.max(...xs)).toBeCloseTo(bboxOfLevel(up)!.min.x + 0.05);
    expect(Math.min(...zs)).toBeCloseTo(bb.min.y - 0.4);
    expect(Math.max(...zs)).toBeCloseTo(bb.max.y + 0.4);
  });
  it('face normals point outward', () => {
    for (const type of ['skillion', 'gable', 'flat'] as const) {
      const r = computeLowerRoof({ ...g, lowerRoof: { type, pitchDeg: 20 } }, up, roofOf())!;
      const split = r.gableEndStart ?? r.indices.length;
      const cx = col(r.positions, 0).reduce((a, b) => a + b, 0) / (r.positions.length / 3);
      const cz = col(r.positions, 2).reduce((a, b) => a + b, 0) / (r.positions.length / 3);
      for (let t = 0; t < r.indices.length; t += 3) {
        const [A, B, C] = [0, 1, 2].map((k) => r.indices[t + k] * 3).map((i) => [r.positions[i], r.positions[i + 1], r.positions[i + 2]]);
        const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const fx = (A[0] + B[0] + C[0]) / 3 - cx, fz = (A[2] + B[2] + C[2]) / 3 - cz;
        if (t < split && type !== 'flat') expect(n[1]).toBeGreaterThan(0); // sloped faces face up
        if (t >= split) {
          expect(Math.abs(n[1])).toBeLessThan(1e-9); // vertical triangles, pointing away from the roof centre
          expect(n[0] * fx + n[2] * fz).toBeGreaterThan(0);
        }
      }
    }
  });
});
