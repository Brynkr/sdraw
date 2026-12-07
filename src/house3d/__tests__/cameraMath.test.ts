import { describe, it, expect } from 'vitest';
import {
  boundsFromPlan, fitDistance, presetCamera, presetDirection, resolveCollisions, walkVector,
  easeInOutCubic, EMPTY_BOUNDS, orbitLimits,
} from '../cameraMath';

describe('bounds', () => {
  it('null bbox gives defaults', () => {
    expect(boundsFromPlan(null, 3)).toEqual(EMPTY_BOUNDS);
  });
  it('centre and radius from a 10x6x3 house', () => {
    const b = boundsFromPlan({ min: { x: 0, y: 0 }, max: { x: 10, y: 6 } }, 3);
    expect(b.center).toEqual([5, 1.5, 3]);
    expect(b.radius).toBeCloseTo(0.5 * Math.hypot(10, 6, 3));
  });
});

describe('camera presets', () => {
  const b = boundsFromPlan({ min: { x: 0, y: 0 }, max: { x: 10, y: 6 } }, 3);
  it('fit distance grows with radius and shrinks with wider aspect', () => {
    expect(fitDistance(10)).toBeGreaterThan(fitDistance(5));
    expect(fitDistance(5, 45, 0.5)).toBeGreaterThan(fitDistance(5, 45, 2));
  });
  it('directions are unit', () => {
    for (const p of ['top', 'front', 'back', 'left', 'right', 'iso'] as const) {
      expect(Math.hypot(...presetDirection(p))).toBeCloseTo(1);
    }
  });
  it('top is above, front is +Z, back is -Z, targets the centre', () => {
    const top = presetCamera('top', b);
    expect(top.position[1]).toBeGreaterThan(b.center[1] + b.radius);
    expect(top.target).toEqual(b.center);
    expect(presetCamera('front', b).position[2]).toBeGreaterThan(b.center[2]);
    expect(presetCamera('back', b).position[2]).toBeLessThan(b.center[2]);
    expect(presetCamera('left', b).position[0]).toBeLessThan(b.center[0]);
    expect(presetCamera('right', b).position[0]).toBeGreaterThan(b.center[0]);
  });
  it('limits and easing', () => {
    const l = orbitLimits(b);
    expect(l.minDistance).toBeLessThan(l.maxDistance);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
  });
});

describe('walk', () => {
  it('forward at yaw 0 moves -Z', () => {
    const [x, z] = walkVector(0, 1, 0, 2.5, 1);
    expect(x).toBeCloseTo(0);
    expect(z).toBeCloseTo(-2.5);
  });
  it('diagonal is normalised', () => {
    const [x, z] = walkVector(0, 1, 1, 2, 1);
    expect(Math.hypot(x, z)).toBeCloseTo(2);
  });
  const wall = { cx: 0, cz: 0, halfLen: 2, halfThick: 0.1, rotY: 0 };
  it('pushes out of a wall', () => {
    const [x, z] = resolveCollisions(0.5, 0.15, 0.25, [wall]);
    expect(x).toBeCloseTo(0.5);
    expect(z).toBeCloseTo(0.35);
  });
  it('leaves free positions alone and handles centre inside', () => {
    expect(resolveCollisions(0, 2, 0.25, [wall])).toEqual([0, 2]);
    const [, z] = resolveCollisions(0, 0.05, 0.25, [wall]);
    expect(Math.abs(z)).toBeCloseTo(0.35);
  });
  it('respects rotation', () => {
    const w = { ...wall, rotY: Math.PI / 2 }; // runs along Z
    const [x] = resolveCollisions(0.2, 0.5, 0.25, [w]);
    expect(Math.abs(x)).toBeCloseTo(0.35);
  });
});
