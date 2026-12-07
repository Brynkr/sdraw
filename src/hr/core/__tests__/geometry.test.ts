import { describe, expect, it } from 'vitest';
import type { Opening, Wall } from '../model';
import {
  bboxOfLevel, clampOpening, computeJoinExtensions, computeRoofGeometry, convexHull, distancePointToSegment, ensureCCW,
  findNearestEndpoint, levelSlabs, polygonArea, polygonCentroid, projectPointOnSegment, snapAngle, snapToGrid,
  triangulatePolygon, wallLength, wallNormal, wallPieces,
} from '../geometry';
import { createEmptyProject } from '../defaults';

const wall = (over: Partial<Wall> = {}): Wall => ({
  id: 'w', start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, thickness: 0.2, height: 2.5, materialId: 'mat-plaster', ...over,
});
const op = (over: Partial<Opening> = {}): Opening => ({
  id: 'o', wallId: 'w', kind: 'door', offset: 5, width: 1, height: 2.1, sillHeight: 0, ...over,
});
const volume = (boxes: ReturnType<typeof wallPieces>) => boxes.reduce((s, b) => s + b.size[0] * b.size[1] * b.size[2], 0);

describe('wallPieces', () => {
  it('no openings gives one full box', () => {
    const b = wallPieces(wall(), []);
    expect(b).toHaveLength(1);
    expect(b[0].size).toEqual([10, 2.5, 0.2]);
    expect(b[0].center).toEqual([5, 1.25, 0]);
    expect(b[0].rotationY).toBe(0);
  });
  it('one door: two solids + above piece, volume matches', () => {
    const b = wallPieces(wall(), [op()]);
    expect(b.map((x) => x.kind).sort()).toEqual(['above', 'solid', 'solid']);
    expect(volume(b)).toBeCloseTo(10 * 2.5 * 0.2 - 1 * 2.1 * 0.2, 6);
  });
  it('one window: below + above pieces', () => {
    const b = wallPieces(wall(), [op({ kind: 'window', sillHeight: 0.9, height: 1.2 })]);
    expect(b.filter((x) => x.kind === 'below')).toHaveLength(1);
    expect(b.filter((x) => x.kind === 'above')).toHaveLength(1);
    expect(volume(b)).toBeCloseTo((10 * 2.5 - 1.2) * 0.2, 6);
  });
  it('many openings, adds level elevation', () => {
    const ops = [op({ id: 'a', offset: 2 }), op({ id: 'b', kind: 'window', offset: 5, sillHeight: 0.9, height: 1.2 }), op({ id: 'c', offset: 8 })];
    const b = wallPieces(wall(), ops, undefined, 3);
    expect(volume(b)).toBeCloseTo((10 * 2.5 - 2.1 - 1.2 - 2.1) * 0.2, 6);
    expect(Math.min(...b.map((x) => x.bottom))).toBe(3);
  });
  it('clamps openings past the wall end and reports it', () => {
    const c = clampOpening(op({ offset: 9.8, width: 1 }), wall())!;
    expect(c.clamped).toBe(true);
    expect(c.to).toBeCloseTo(10);
    expect(c.from).toBeCloseTo(9);
    const b = wallPieces(wall(), [op({ offset: 9.8 })]);
    expect(volume(b)).toBeCloseTo(10 * 2.5 * 0.2 - 2.1 * 0.2, 6);
  });
  it('clamps oversize width and height', () => {
    const c = clampOpening(op({ width: 50, height: 9 }), wall())!;
    expect(c.to - c.from).toBeCloseTo(10);
    expect(c.top).toBe(2.5);
  });
  it('overlapping openings do not double-cut', () => {
    const b = wallPieces(wall(), [op({ id: 'a', offset: 5 }), op({ id: 'b', offset: 5.5 })]);
    expect(volume(b)).toBeGreaterThan(10 * 2.5 * 0.2 - 2 * 2.1 * 0.2);
    expect(volume(b)).toBeLessThanOrEqual(10 * 2.5 * 0.2 - 1.5 * 2.1 * 0.2 + 1e-6);
  });
  it('rotation for a wall along +y', () => {
    const b = wallPieces(wall({ end: { x: 0, y: 10 } }), []);
    expect(b[0].rotationY).toBeCloseTo(-Math.PI / 2);
    expect(b[0].center[2]).toBeCloseTo(5);
  });
  it('join extensions lengthen the pieces', () => {
    const b = wallPieces(wall(), [], { start: 0.1, end: 0.1 });
    expect(b[0].size[0]).toBeCloseTo(10.2);
  });
});

describe('computeJoinExtensions', () => {
  it('extends by half of the other wall thickness at corners only', () => {
    const a = wall({ id: 'a', thickness: 0.2 });
    const b = wall({ id: 'b', start: { x: 10, y: 0 }, end: { x: 10, y: 5 }, thickness: 0.3 });
    const c = wall({ id: 'c', start: { x: 20, y: 20 }, end: { x: 25, y: 20 } });
    const e = computeJoinExtensions([a, b, c]);
    expect(e.a).toEqual({ start: 0, end: 0.15 });
    expect(e.b).toEqual({ start: 0.1, end: 0 });
    expect(e.c).toEqual({ start: 0, end: 0 });
  });
  it('tolerates 1cm gaps', () => {
    const a = wall({ id: 'a' });
    const b = wall({ id: 'b', start: { x: 10.005, y: 0 }, end: { x: 10, y: 5 } });
    expect(computeJoinExtensions([a, b]).a.end).toBeCloseTo(0.1);
  });
});

describe('polygon helpers', () => {
  const sq = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }];
  it('area & centroid', () => {
    expect(polygonArea(sq)).toBe(12);
    expect(polygonCentroid(sq)).toEqual({ x: 2, y: 1.5 });
    expect(polygonArea([...sq].reverse())).toBe(12);
  });
  it('ensureCCW', () => {
    const cw = [...sq].reverse();
    const ccw = ensureCCW(cw);
    const s = ccw.reduce((acc, p, i) => acc + (p.x * ccw[(i + 1) % 4].y - ccw[(i + 1) % 4].x * p.y), 0);
    expect(s).toBeGreaterThan(0);
  });
  it('convex hull drops interior points', () => {
    const h = convexHull([...sq, { x: 2, y: 1 }, { x: 1, y: 1 }]);
    expect(h).toHaveLength(4);
    expect(polygonArea(h)).toBe(12);
  });
  it('triangulates a concave L polygon with the correct area', () => {
    const L = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 4 }, { x: 0, y: 4 }];
    const tris = triangulatePolygon(L);
    expect(tris).toHaveLength(4);
    const a = tris.reduce((s, t) => s + polygonArea(t.map((i) => L[i])), 0);
    expect(a).toBeCloseTo(12);
  });
});

describe('segments and snapping', () => {
  it('projection & distance', () => {
    const r = projectPointOnSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(r.point).toEqual({ x: 5, y: 0 });
    expect(r.t).toBe(0.5);
    expect(distancePointToSegment({ x: 15, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
  });
  it('wall length/normal', () => {
    expect(wallLength(wall())).toBe(10);
    expect(wallNormal(wall())).toEqual({ x: -0, y: 1 });
  });
  it('snaps', () => {
    expect(snapToGrid({ x: 1.26, y: 2.04 }, 0.1)).toEqual({ x: 1.3, y: 2 });
    const s = snapAngle({ x: 0, y: 0 }, { x: 10, y: 1 }, 15);
    expect(s.y).toBeCloseTo(0, 6);
    expect(Math.hypot(s.x, s.y)).toBeCloseTo(Math.hypot(10, 1));
    const hit = findNearestEndpoint({ x: 9.9, y: 0.1 }, [wall()], 0.5)!;
    expect(hit.which).toBe('end');
    expect(findNearestEndpoint({ x: 5, y: 5 }, [wall()], 0.5)).toBeNull();
  });
});

describe('slabs, bbox and roof', () => {
  it('slab from hull when no rooms; from rooms otherwise', () => {
    const p = createEmptyProject();
    const l = p.levels[0];
    l.walls.push(wall({ id: 'a', end: { x: 10, y: 0 } }), wall({ id: 'b', start: { x: 10, y: 0 }, end: { x: 10, y: 8 } }), wall({ id: 'c', start: { x: 10, y: 8 }, end: { x: 0, y: 0 } }));
    const s = levelSlabs(l);
    expect(s).toHaveLength(1);
    expect(polygonArea(s[0].polygon)).toBeCloseTo(40);
    l.rooms.push({ id: 'r', name: 'R', polygon: [{ x: 0, y: 0 }, { x: 0, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 0 }], floorMaterialId: 'mat-oak' });
    const s2 = levelSlabs(l);
    expect(s2).toHaveLength(1);
    expect(s2[0].roomId).toBe('r');
    expect(polygonArea(s2[0].polygon)).toBe(4);
  });
  it('bbox is inflated by half thickness', () => {
    const p = createEmptyProject();
    p.levels[0].walls.push(wall());
    const b = bboxOfLevel(p.levels[0])!;
    expect(b.min.y).toBeCloseTo(-0.1);
    expect(b.max.x).toBeCloseTo(10.1);
    expect(bboxOfLevel(createEmptyProject().levels[0])).toBeNull();
  });
  it('gable and flat roofs', () => {
    const p = createEmptyProject();
    p.levels[0].walls.push(
      wall({ id: 'a', thickness: 0.2 }),
      wall({ id: 'b', start: { x: 10, y: 0 }, end: { x: 10, y: 6 } }),
      wall({ id: 'c', start: { x: 10, y: 6 }, end: { x: 0, y: 6 } }),
      wall({ id: 'd', start: { x: 0, y: 6 }, end: { x: 0, y: 0 } }),
    );
    p.roof = { type: 'gable', pitchDeg: 30, overhang: 0.5, materialId: 'mat-slate', ridgeAxis: 'auto' };
    const g = computeRoofGeometry(p)!;
    expect(g.ridgeAxis).toBe('x');
    expect(g.positions.length / 3).toBe(4 + 4 + 3 + 3);
    expect(g.indices.length).toBe(3 * (2 + 2 + 1 + 1));
    expect(g.ridgeY).toBeCloseTo(2.5 + 3.1 * Math.tan(Math.PI / 6), 3);
    p.roof.ridgeAxis = 'y';
    expect(computeRoofGeometry(p)!.ridgeAxis).toBe('y');
    p.roof.type = 'flat';
    const f = computeRoofGeometry(p)!;
    expect(f.positions.length / 3).toBe(24);
    expect(f.indices.length).toBe(36);
    p.roof.type = 'none';
    expect(computeRoofGeometry(p)).toBeNull();
  });
  it('gable: planes face up/outward, end triangles are separate and face outward', () => {
    const p = createEmptyProject();
    p.levels[0].walls.push(
      wall({ id: 'a' }),
      wall({ id: 'b', start: { x: 10, y: 0 }, end: { x: 10, y: 6 } }),
      wall({ id: 'c', start: { x: 10, y: 6 }, end: { x: 0, y: 6 } }),
      wall({ id: 'd', start: { x: 0, y: 6 }, end: { x: 0, y: 0 } }),
    );
    p.roof = { type: 'gable', pitchDeg: 30, overhang: 0.5, materialId: 'mat-slate', ridgeAxis: 'x' };
    const g = computeRoofGeometry(p)!;
    expect(g.gableEndStart).toBe(12);
    const cx = (g.wallBox.min.x + g.wallBox.max.x) / 2;
    const cz = (g.wallBox.min.y + g.wallBox.max.y) / 2;
    for (let t = 0; t < g.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => g.indices[t + k] * 3);
      const P = (o: number) => [g.positions[o], g.positions[o + 1], g.positions[o + 2]];
      const A = P(a), B = P(b), C = P(c);
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const mid = [(A[0] + B[0] + C[0]) / 3 - cx, (A[2] + B[2] + C[2]) / 3 - cz];
      const outward = n[0] * mid[0] + n[2] * mid[1];
      if (t < g.gableEndStart!) {
        expect(n[1]).toBeGreaterThan(0);
        expect(outward).toBeGreaterThan(0);
      } else {
        expect(Math.abs(n[1])).toBeLessThan(1e-9);
        expect(outward).toBeGreaterThan(0);
      }
    }
  });
});
