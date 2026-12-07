/** Pure camera / walk helpers for the 3D viewer (no three.js import, unit-tested). */
export type ViewPreset = 'top' | 'front' | 'back' | 'left' | 'right' | 'iso';

export type V3 = [number, number, number];

export interface SceneBounds {
  center: V3;
  /** radius of the bounding sphere of the house box */
  radius: number;
  /** half-extent of the ground footprint (for shadow camera, limits) */
  footprint: number;
}

export const DEFAULT_FOV = 45;
export const EMPTY_BOUNDS: SceneBounds = { center: [0, 1.2, 0], radius: 5, footprint: 5 };

/** Plan bbox (x,y) + top height -> 3D bounding sphere. Null/degenerate -> empty-scene defaults. */
export function boundsFromPlan(
  bbox: { min: { x: number; y: number }; max: { x: number; y: number } } | null,
  topY: number,
): SceneBounds {
  if (!bbox) return EMPTY_BOUNDS;
  const sx = Math.max(0, bbox.max.x - bbox.min.x);
  const sz = Math.max(0, bbox.max.y - bbox.min.y);
  const h = Math.max(0, topY);
  const radius = Math.max(1.5, 0.5 * Math.hypot(sx, sz, h));
  return {
    center: [(bbox.min.x + bbox.max.x) / 2, h / 2, (bbox.min.y + bbox.max.y) / 2],
    radius,
    footprint: Math.max(2, 0.5 * Math.hypot(sx, sz)),
  };
}

/** Distance at which a sphere of `radius` fits the view (vertical fov in degrees, aspect = w/h). */
export function fitDistance(radius: number, fovDeg = DEFAULT_FOV, aspect = 1, margin = 1.15): number {
  const vHalf = (fovDeg * Math.PI) / 360;
  const hHalf = Math.atan(Math.tan(vHalf) * Math.max(0.2, aspect));
  const half = Math.min(vHalf, hHalf);
  return (radius * margin) / Math.sin(half);
}

/** Unit direction from the target toward the camera for each preset (plan +y is "front"/south = +Z). */
export function presetDirection(p: ViewPreset): V3 {
  const n = (v: V3): V3 => {
    const l = Math.hypot(...v);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  switch (p) {
    case 'top': return n([0, 1, 0.0001]);
    case 'front': return n([0, 0.18, 1]);
    case 'back': return n([0, 0.18, -1]);
    case 'left': return n([-1, 0.18, 0]);
    case 'right': return n([1, 0.18, 0]);
    case 'iso':
    default: return n([1, 0.8, 1]);
  }
}

export function presetCamera(
  p: ViewPreset,
  b: SceneBounds,
  fovDeg = DEFAULT_FOV,
  aspect = 1,
): { position: V3; target: V3 } {
  const d = fitDistance(b.radius, fovDeg, aspect);
  const dir = presetDirection(p);
  return {
    target: [...b.center] as V3,
    position: [b.center[0] + dir[0] * d, b.center[1] + dir[1] * d, b.center[2] + dir[2] * d],
  };
}

export function orbitLimits(b: SceneBounds): { minDistance: number; maxDistance: number } {
  return { minDistance: Math.max(0.5, b.radius * 0.15), maxDistance: Math.max(60, b.radius * 12) };
}

export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export const lerp3 = (a: V3, b: V3, t: number): V3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/* ---------------- walk mode ---------------- */

/** Oriented box on the XZ plane (three.js rotation.y convention). */
export interface FootBox { cx: number; cz: number; halfLen: number; halfThick: number; rotY: number }

/** Push a circle (radius r) at (x,z) out of all boxes. Returns the corrected position. */
export function resolveCollisions(x: number, z: number, r: number, boxes: FootBox[]): [number, number] {
  let px = x;
  let pz = z;
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const b of boxes) {
      const c = Math.cos(b.rotY);
      const s = Math.sin(b.rotY);
      const dx = px - b.cx;
      const dz = pz - b.cz;
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      const qx = Math.max(-b.halfLen, Math.min(b.halfLen, lx));
      const qz = Math.max(-b.halfThick, Math.min(b.halfThick, lz));
      let ox = lx - qx;
      let oz = lz - qz;
      const d = Math.hypot(ox, oz);
      if (d >= r) continue;
      let nlx: number;
      let nlz: number;
      if (d > 1e-9) {
        nlx = qx + (ox / d) * r;
        nlz = qz + (oz / d) * r;
      } else {
        // centre inside the box: exit through the nearest face
        const penX = b.halfLen - Math.abs(lx);
        const penZ = b.halfThick - Math.abs(lz);
        if (penZ <= penX) {
          nlx = lx;
          nlz = (lz >= 0 ? 1 : -1) * (b.halfThick + r);
        } else {
          nlx = (lx >= 0 ? 1 : -1) * (b.halfLen + r);
          nlz = lz;
        }
        ox = 0; oz = 0;
      }
      px = b.cx + nlx * c + nlz * s;
      pz = b.cz - nlx * s + nlz * c;
      moved = true;
    }
    if (!moved) break;
  }
  return [px, pz];
}

/** Horizontal move vector from key state and camera yaw (yaw = camera Y rotation, forward = -Z at yaw 0). */
export function walkVector(
  yaw: number,
  forward: number,
  strafe: number,
  speed: number,
  dt: number,
): [number, number] {
  const len = Math.hypot(forward, strafe);
  if (len === 0) return [0, 0];
  const f = forward / len;
  const st = strafe / len;
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  return [(fx * f + rx * st) * speed * dt, (fz * f + rz * st) * speed * dt];
}

/** Distance from (x,z) to the nearest box edge (0 when inside). */
export function distanceToBoxes(x: number, z: number, boxes: FootBox[]): number {
  let best = Infinity;
  for (const b of boxes) {
    const c = Math.cos(b.rotY);
    const s = Math.sin(b.rotY);
    const dx = x - b.cx;
    const dz = z - b.cz;
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    const ox = Math.max(0, Math.abs(lx) - b.halfLen);
    const oz = Math.max(0, Math.abs(lz) - b.halfThick);
    best = Math.min(best, Math.hypot(ox, oz));
  }
  return best;
}

/** Free distance along a heading (yaw: forward = (-sin, -cos)) until a box is hit, capped at `max`. */
export function rayFreeDistance(x: number, z: number, yaw: number, boxes: FootBox[], max = 30, step = 0.1): number {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  for (let d = step; d <= max; d += step) {
    if (distanceToBoxes(x + fx * d, z + fz * d, boxes) < 0.01) return d;
  }
  return max;
}

/**
 * Pick a walk-mode start: among candidate points choose the most open one (>= `clearance` from walls),
 * then face the direction with the most open distance.
 */
export function chooseWalkStart(
  candidates: Array<[number, number]>,
  boxes: FootBox[],
  clearance = 0.5,
): { x: number; z: number; yaw: number } {
  let best: { x: number; z: number; score: number } | null = null;
  for (const [cx, cz] of candidates) {
    const [x, z] = resolveCollisions(cx, cz, clearance, boxes);
    const score = Math.min(distanceToBoxes(x, z, boxes), 3);
    if (!best || score > best.score + 1e-6) best = { x, z, score };
  }
  const { x, z } = best ?? { x: 0, z: 0 };
  let yaw = 0;
  let far = -1;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const d = rayFreeDistance(x, z, a, boxes);
    if (d > far + 1e-6) { far = d; yaw = a; }
  }
  return { x, z, yaw };
}
