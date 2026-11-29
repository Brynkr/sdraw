import { beforeEach, describe, expect, it } from 'vitest';
import { FENCE_TYPES, boundaryAround, boundaryDashes, fenceBoxes, sideFence, sideName } from '../site';
import { createEmptyProject } from '../defaults';
import { validateProject } from '../validate';
import { useStore } from '../store';

const S = () => useStore.getState();

describe('fenceBoxes', () => {
  it('keeps every fence type within its side and near its height', () => {
    for (const { type, height } of FENCE_TYPES) {
      const boxes = fenceBoxes(12.3, { type, height });
      if (type === 'none') { expect(boxes).toEqual([]); continue; }
      for (const b of boxes) {
        expect(b.from).toBeGreaterThanOrEqual(0);
        expect(b.to).toBeLessThanOrEqual(12.3 + 1e-9);
        expect(b.bottom).toBeGreaterThanOrEqual(0);
        expect(b.top).toBeLessThanOrEqual(height + 0.05);
      }
      expect(Math.max(...boxes.map((b) => b.top))).toBeGreaterThan(height - 0.1);
    }
  });
  it('copes with a very short side', () => {
    for (const { type } of FENCE_TYPES) expect(() => fenceBoxes(0.1, { type, height: 0.3 })).not.toThrow();
  });
});

describe('boundaryDashes', () => {
  it('starts and ends on the corners', () => {
    const d = boundaryDashes(17);
    expect(d[0].from).toBe(0);
    expect(d[d.length - 1].to).toBeCloseTo(17, 6);
    expect(boundaryDashes(0.5)).toEqual([{ from: 0, to: 0.5 }]);
  });
});

describe('boundary in the store', () => {
  beforeEach(() => {
    S().newProject();
    S().addWalls([{ start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }, { start: { x: 10, y: 0 }, end: { x: 10, y: 8 } }]);
  });

  it('puts a rectangle around the house and names its sides', () => {
    S().addBoundary();
    const site = S().doc.project.site!;
    expect(site.boundary).toEqual([{ x: -5.1, y: -5.1 }, { x: 15.1, y: -5.1 }, { x: 15.1, y: 13.1 }, { x: -5.1, y: 13.1 }]);
    expect([0, 1, 2, 3].map((i) => sideName(site, i))).toEqual(['Top', 'Right', 'Bottom', 'Left']);
  });

  it('sets fences per side, keeps them when a side is split, and undoes', () => {
    S().addBoundary(boundaryAround(createEmptyProject()));
    S().setSideFence(1, { type: 'picket', height: 1 });
    S().splitBoundarySide(1);
    let site = S().doc.project.site!;
    expect(site.boundary).toHaveLength(5);
    expect(sideFence(site, 1).type).toBe('picket');
    expect(sideFence(site, 2).type).toBe('picket');
    expect(sideFence(site, 0).type).toBe('paling');
    S().select('boundary', '0');
    S().deleteSelection();
    expect(sideFence(S().doc.project.site!, 0).type).toBe('none');
    S().undo();
    S().undo();
    site = S().doc.project.site!;
    expect(site.boundary).toHaveLength(4);
    S().removeBoundary();
    expect(S().doc.project.site).toBeUndefined();
  });

  it('keeps at least three corners', () => {
    S().addBoundary();
    S().deleteBoundaryPoint(0);
    S().deleteBoundaryPoint(0);
    expect(S().doc.project.site!.boundary).toHaveLength(3);
  });

  it('survives saving and loading, and drops bad data', () => {
    S().addBoundary();
    S().setSideFence(2, { type: 'hedge', height: 1.2 });
    const saved = JSON.parse(JSON.stringify(S().doc.project));
    expect(validateProject(saved).project.site).toEqual(saved.site);
    saved.site.boundary = [{ x: 0, y: 0 }];
    const bad = validateProject(saved);
    expect(bad.project.site).toBeUndefined();
    expect(bad.warnings.join(' ')).toMatch(/boundary/);
  });

  it('round-trips a hip roof and its outline', () => {
    const p = JSON.parse(JSON.stringify(S().doc.project));
    p.roof.type = 'hip';
    p.levels[0].roofOutline = { rects: [{ x0: 0, y0: 0, x1: 5, y1: 5 }, { x0: 1, y0: 1, x1: 0, y1: 2 }], overhang: 0.6 };
    const v = validateProject(p).project;
    expect(v.roof.type).toBe('hip');
    expect(v.levels[0].roofOutline).toEqual({ rects: [{ x0: 0, y0: 0, x1: 5, y1: 5 }], overhang: 0.6 });
  });
});
