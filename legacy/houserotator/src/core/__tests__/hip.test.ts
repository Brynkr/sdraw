import { describe, expect, it } from 'vitest';
import { erodeRects, hipFaces, maximalRects, polyArea } from '../hip';
import type { PlanRect } from '../model';

const R = (x0: number, y0: number, x1: number, y1: number): PlanRect => ({ x0, y0, x1, y1 });
const planArea = (faces: ReturnType<typeof hipFaces>) => faces.reduce((s, f) => s + polyArea(f.points), 0);

describe('maximalRects', () => {
  it('returns one rectangle for tiled cells', () => {
    expect(maximalRects([R(0, 0, 2, 3), R(2, 0, 5, 3)])).toEqual([R(0, 0, 5, 3)]);
  });
  it('returns both arms of an L shape', () => {
    const m = maximalRects([R(0, 0, 10, 4), R(0, 4, 3, 8)]);
    expect(m).toHaveLength(2);
    expect(m).toContainEqual(R(0, 0, 10, 4));
    expect(m).toContainEqual(R(0, 0, 3, 8));
  });
});

describe('erodeRects', () => {
  it('moves every outer edge of an L inwards', () => {
    const e = erodeRects([R(0, 0, 10, 4), R(0, 0, 3, 8)], 0.5);
    expect(e).toContainEqual(R(0.5, 0.5, 9.5, 3.5));
    expect(e).toContainEqual(R(0.5, 0.5, 2.5, 7.5));
  });
});

describe('hipFaces', () => {
  it('builds four faces with a ridge on a rectangle', () => {
    const faces = hipFaces([R(0, 0, 10, 6)], 0.5);
    expect(faces).toHaveLength(4);
    expect(planArea(faces)).toBeCloseTo(60, 4);
    expect(Math.max(...faces.flatMap((f) => f.rise))).toBeCloseTo(1.5, 6);
    // eaves are level all round
    for (const f of faces) expect(f.rise.filter((h) => h < 1e-6)).toHaveLength(2);
  });

  it('covers an L exactly once, at the height of the largest square that fits', () => {
    const foot = [R(0, 0, 10, 4), R(0, 0, 4, 9)];
    const faces = hipFaces(foot, 1);
    expect(planArea(faces)).toBeCloseTo(10 * 4 + 4 * 5, 3);
    for (const f of faces) {
      f.points.forEach((p, i) => {
        const expected = Math.max(...foot.map((r) => Math.min(p.x - r.x0, r.x1 - p.x, p.y - r.y0, r.y1 - p.y)));
        expect(f.rise[i]).toBeCloseTo(Math.max(0, expected), 4);
      });
    }
  });

  it('covers a cross and a notched outline without overlap', () => {
    expect(planArea(hipFaces([R(2, 0, 6, 12), R(0, 3, 10, 8)], 1))).toBeCloseTo(48 + 50 - 20, 3);
    expect(planArea(hipFaces([R(0, 0, 12, 2), R(0, 0, 11, 9), R(0, 0, 8, 10)], 1))).toBeCloseTo(99 + 2 + 8, 3);
  });

  it('has no repeated or in-line corners (they shade black)', () => {
    const faces = hipFaces([R(-0.7, -0.7, 12, 1.7), R(-0.7, -0.7, 11.3, 8.6), R(-0.7, -0.7, 8.2, 9.35)], 0.41, [R(8.1, 1.55, 11.33, 8.7), R(7.1, 3.24, 11.33, 6.67)]);
    for (const { points: p } of faces) {
      p.forEach((b, i) => {
        const a = p[(i + p.length - 1) % p.length], c = p[(i + 1) % p.length];
        expect(Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))).toBeGreaterThan(1e-8);
      });
    }
  });

  it('leaves out the cut area', () => {
    const faces = hipFaces([R(0, 0, 10, 6)], 0.5, [R(6, 1, 10, 5)]);
    expect(planArea(faces)).toBeCloseTo(60 - 16, 3);
  });
});
