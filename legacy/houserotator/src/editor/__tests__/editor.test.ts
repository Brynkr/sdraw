import { describe, expect, it } from 'vitest';
import { createLevel } from '../../core/defaults';
import type { Wall } from '../../core/model';
import { fitView, gridLevels, niceStep, toPlan, toScreen, zoomAt } from '../viewport';
import { resolveSnap } from '../snap';
import { wallOutline } from '../outline';
import { clampOffset, hitTest, hitWallHandle, placeOpening } from '../hit';
import { calibrateUnderlay, parseDistance } from '../calibration';

const wall = (id: string, sx: number, sy: number, ex: number, ey: number, t = 0.2): Wall => ({
  id, start: { x: sx, y: sy }, end: { x: ex, y: ey }, thickness: t, height: 2.7, materialId: 'mat-plaster',
});

describe('viewport', () => {
  it('round-trips', () => {
    const v = { ox: 3, oy: -2, k: 40 };
    const p = toPlan(v, 100, 50);
    const s = toScreen(v, p);
    expect(s.x).toBeCloseTo(100); expect(s.y).toBeCloseTo(50);
  });
  it('zoomAt keeps the cursor point fixed', () => {
    const v = { ox: 1, oy: 2, k: 30 };
    const before = toPlan(v, 200, 120);
    const z = zoomAt(v, 200, 120, 1.7);
    const after = toPlan(z, 200, 120);
    expect(after.x).toBeCloseTo(before.x); expect(after.y).toBeCloseTo(before.y);
    expect(z.k).toBeCloseTo(51);
  });
  it('fits bbox and handles degenerate', () => {
    const v = fitView({ min: { x: 0, y: 0 }, max: { x: 10, y: 5 } }, 500, 400, 0);
    expect(v.k).toBeCloseTo(50);
    expect(fitView({ min: { x: 1, y: 1 }, max: { x: 1, y: 1 } }, 500, 400).k).toBeGreaterThan(0);
    expect(fitView(null, 0, 0).k).toBe(50);
  });
  it('nice steps and grid levels', () => {
    expect(niceStep(0.8)).toBe(1); expect(niceStep(1.2)).toBe(2); expect(niceStep(3)).toBe(5); expect(niceStep(7)).toBe(10);
    expect(gridLevels(100)).toEqual({ major: 1, minor: 0.1 });
    expect(gridLevels(50).minor).toBeNull();
    expect(gridLevels(4).major).toBe(10);
  });
});

describe('snap', () => {
  const walls = [wall('a', 0, 0, 5, 0)];
  it('prefers endpoints, then wall, then grid', () => {
    expect(resolveSnap({ x: 5.05, y: 0.1 }, { walls, scale: 50, enabled: true })).toMatchObject({ kind: 'endpoint', point: { x: 5, y: 0 } });
    expect(resolveSnap({ x: 2.53, y: 0.1 }, { walls, scale: 50, enabled: true })).toMatchObject({ kind: 'wall' });
    const g = resolveSnap({ x: 2.53, y: 3.04 }, { walls, scale: 50, enabled: true });
    expect(g.kind).toBe('grid'); expect(g.point.x).toBeCloseTo(2.5); expect(g.point.y).toBeCloseTo(3);
  });
  it('disabled leaves raw point', () => {
    expect(resolveSnap({ x: 2.53, y: 3.04 }, { walls, scale: 50, enabled: false }).point).toEqual({ x: 2.53, y: 3.04 });
  });
  it('angle snaps and ortho', () => {
    const r = resolveSnap({ x: 10, y: 11 }, { walls: [], scale: 50, enabled: true, origin: { x: 0, y: 0 } });
    expect(r.kind).toBe('angle'); expect(Math.atan2(r.point.y, r.point.x) * 180 / Math.PI).toBeCloseTo(45);
    const o = resolveSnap({ x: 10, y: 1 }, { walls: [], scale: 50, enabled: true, origin: { x: 0, y: 0 }, ortho: true });
    expect(o.point.y).toBeCloseTo(0);
    const o2 = resolveSnap({ x: 10, y: 1 }, { walls: [], scale: 50, enabled: false, origin: { x: 0, y: 0 }, ortho: true });
    expect(o2.point).toEqual({ x: 10, y: 0 });
  });
});

describe('outline & hit', () => {
  it('outline of horizontal wall', () => {
    const o = wallOutline(wall('a', 0, 0, 2, 0, 0.2));
    expect(o).toHaveLength(4);
    expect(Math.max(...o.map((p) => p.y))).toBeCloseTo(0.1);
    expect(Math.max(...o.map((p) => p.x))).toBeCloseTo(2);
  });
  it('zero-length wall does not NaN', () => {
    expect(wallOutline(wall('z', 1, 1, 1, 1)).every((p) => isFinite(p.x) && isFinite(p.y))).toBe(true);
  });
  const level = createLevel();
  level.walls.push(wall('a', 0, 0, 4, 0));
  level.openings.push({ id: 'o1', wallId: 'a', kind: 'door', offset: 2, width: 0.9, height: 2.1, sillHeight: 0 });
  level.rooms.push({ id: 'r', name: 'R', floorMaterialId: 'x', polygon: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }] });
  it('hit priority', () => {
    expect(hitTest(level, { x: 2, y: 0.02 }, 0.1)).toEqual({ kind: 'opening', id: 'o1' });
    expect(hitTest(level, { x: 3.2, y: 0.02 }, 0.1)).toEqual({ kind: 'wall', id: 'a' });
    expect(hitTest(level, { x: 2, y: 1.5 }, 0.1)).toEqual({ kind: 'room', id: 'r' });
    expect(hitTest(level, { x: 9, y: 9 }, 0.1)).toBeNull();
  });
  it('handles', () => {
    expect(hitWallHandle({ x: 3.95, y: 0 }, level.walls[0], 0.2)).toBe('end');
    expect(hitWallHandle({ x: 2, y: 0 }, level.walls[0], 0.2)).toBeNull();
  });
  it('placement fit', () => {
    const p = placeOpening(level, { x: 0.1, y: 0.05 }, 'window', 0.1)!;
    expect(p.fits).toBe(true); expect(p.offset).toBeCloseTo(0.6);
    expect(placeOpening(level, { x: 2.2, y: 0 }, 'door', 0.1)!.fits).toBe(false);
    expect(placeOpening(level, { x: 2, y: 5 }, 'door', 0.1)).toBeNull();
    expect(clampOffset(0, 0.9, 0.5)).toBeCloseTo(0.25);
  });
});

describe('calibration', () => {
  it('scales about p1', () => {
    const r = calibrateUnderlay({ metersPerPixel: 0.01, position: { x: 0, y: 0 } }, { x: 1, y: 1 }, { x: 3, y: 1 }, 4)!;
    expect(r.metersPerPixel).toBeCloseTo(0.02);
    expect(r.position.x).toBeCloseTo(-1); expect(r.position.y).toBeCloseTo(-1);
  });
  it('rejects bad input', () => {
    const u = { metersPerPixel: 0.01, position: { x: 0, y: 0 } };
    expect(calibrateUnderlay(u, { x: 1, y: 1 }, { x: 1, y: 1 }, 4)).toBeNull();
    expect(calibrateUnderlay(u, { x: 0, y: 1 }, { x: 1, y: 1 }, 0)).toBeNull();
  });
  it('parses distances', () => {
    expect(parseDistance('3.2')).toBeCloseTo(3.2);
    expect(parseDistance('3200 mm')).toBeCloseTo(3.2);
    expect(parseDistance('12,5m')).toBeCloseTo(12.5);
    expect(parseDistance('10ft')).toBeCloseTo(3.048);
    expect(parseDistance('abc')).toBeNull();
    expect(parseDistance('-2')).toBeNull();
  });
});
