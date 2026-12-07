/** Hit testing and drawing helpers for the land boundary in the 2D plan. Pure. */
import type { Vec2 } from '../core/model';
import { dist, projectPointOnSegment } from '../core/geometry';

/** Index of the closest corner within `tol` metres, or null. */
export function hitBoundaryPoint(pts: Vec2[], p: Vec2, tol: number): number | null {
  let best: number | null = null, bd = tol;
  pts.forEach((q, i) => { const d = dist(p, q); if (d <= bd) { bd = d; best = i; } });
  return best;
}

/** Index of the closest side (from corner i to the next) within `tol` metres, or null. */
export function hitBoundarySide(pts: Vec2[], p: Vec2, tol: number): number | null {
  let best: number | null = null, bd = tol;
  pts.forEach((q, i) => {
    const d = projectPointOnSegment(p, q, pts[(i + 1) % pts.length]).distance;
    if (d <= bd) { bd = d; best = i; }
  });
  return best;
}

/** `to` moved level with `from` along whichever axis is closer to straight. */
export function orthoPoint(from: Vec2, to: Vec2): Vec2 {
  return Math.abs(to.x - from.x) >= Math.abs(to.y - from.y) ? { x: to.x, y: from.y } : { x: from.x, y: to.y };
}
