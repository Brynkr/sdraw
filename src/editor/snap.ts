import type { Vec2, Wall } from '../core/model';
import { dist, findNearestEndpoint, findNearestWallPoint, snapAngle, snapOrtho, snapToGrid } from '../core/geometry';

export type SnapKind = 'endpoint' | 'wall' | 'angle' | 'grid' | 'none';
export interface SnapResult { point: Vec2; kind: SnapKind; wallId?: string }

export interface SnapOptions {
  walls: Wall[];
  /** pixels per metre */
  scale: number;
  enabled: boolean;
  /** previous point of a chain: enables angle snapping relative to it */
  origin?: Vec2 | null;
  /** Shift held: force 0/90 degrees relative to origin */
  ortho?: boolean;
  /** additional points that act like wall endpoints (e.g. room vertices) */
  extraPoints?: Vec2[];
  excludeWallId?: string;
  tolPx?: number;
  gridStep?: number;
  angleStep?: number;
  /** snap length from origin to this step when angle-snapping */
  lengthStep?: number;
}

/** Resolve the final plan point for a raw pointer position. Priority: endpoints > wall midline > angle/grid. */
export function resolveSnap(raw: Vec2, o: SnapOptions): SnapResult {
  const tol = (o.tolPx ?? 12) / Math.max(o.scale, 1e-9);
  const grid = o.gridStep ?? 0.1;
  let p = raw;
  if (o.origin && o.ortho) p = snapOrtho(o.origin, p);
  if (!o.enabled) return { point: p, kind: 'none' };

  let best: SnapResult | null = null;
  let bestD = Infinity;
  const ep = findNearestEndpoint(raw, o.walls, tol, o.excludeWallId);
  if (ep) { best = { point: ep.point, kind: 'endpoint', wallId: ep.wallId }; bestD = ep.distance; }
  for (const q of o.extraPoints ?? []) {
    const d = dist(raw, q);
    if (d <= tol && d < bestD) { best = { point: { ...q }, kind: 'endpoint' }; bestD = d; }
  }
  if (best) return best;

  if (!o.ortho) {
    const wp = findNearestWallPoint(raw, o.walls, tol, o.excludeWallId);
    if (wp) return { point: wp.point, kind: 'wall', wallId: wp.wallId };
  }

  if (o.origin && dist(o.origin, p) > 1e-9) {
    let q = o.ortho ? p : snapAngle(o.origin, p, o.angleStep ?? 15);
    const len = dist(o.origin, q);
    const ls = o.lengthStep ?? 0.05;
    if (ls > 0 && len > 1e-9) {
      const nl = Math.max(ls, Math.round(len / ls) * ls);
      q = { x: o.origin.x + ((q.x - o.origin.x) / len) * nl, y: o.origin.y + ((q.y - o.origin.y) / len) * nl };
    }
    return { point: q, kind: o.ortho ? 'grid' : 'angle' };
  }
  return { point: snapToGrid(p, grid), kind: 'grid' };
}
