import type { ID, Level, Opening, Vec2, Wall } from '../core/model';
import { distancePointToSegment, pointInPolygon, projectPointOnWall, wallLength } from '../core/geometry';
import { openingDefaults } from '../core/defaults';

export type Hit = { kind: 'opening' | 'wall' | 'room'; id: ID } | null;

/** Is p within an opening's footprint (along its wall)? */
export function hitOpening(p: Vec2, wall: Wall, o: Opening, tol: number): boolean {
  const pr = projectPointOnWall(p, wall);
  return Math.abs(pr.offset - o.offset) <= o.width / 2 + tol * 0.5 && pr.distance <= Math.max(wall.thickness / 2, tol);
}

/** Priority opening > wall > room. tol in metres. */
export function hitTest(level: Level, p: Vec2, tol: number): Hit {
  const wallById = new Map(level.walls.map((w) => [w.id, w]));
  for (const o of level.openings) {
    const w = wallById.get(o.wallId);
    if (w && hitOpening(p, w, o, tol)) return { kind: 'opening', id: o.id };
  }
  let best: Wall | null = null;
  let bestD = Infinity;
  for (const w of level.walls) {
    const d = distancePointToSegment(p, w.start, w.end);
    if (d <= Math.max(w.thickness / 2, tol) && d < bestD) { best = w; bestD = d; }
  }
  if (best) return { kind: 'wall', id: best.id };
  for (let i = level.rooms.length - 1; i >= 0; i--) {
    const r = level.rooms[i];
    if (r.polygon.length >= 3 && pointInPolygon(p, r.polygon)) return { kind: 'room', id: r.id };
  }
  return null;
}

/** Which endpoint handle of the wall (if any) lies within tol metres of p. */
export function hitWallHandle(p: Vec2, w: Wall, tol: number): 'start' | 'end' | null {
  const ds = Math.hypot(p.x - w.start.x, p.y - w.start.y);
  const de = Math.hypot(p.x - w.end.x, p.y - w.end.y);
  if (ds > tol && de > tol) return null;
  return ds <= de ? 'start' : 'end';
}

export interface Placement { wallId: ID; offset: number; width: number; fits: boolean }

/** Clamp an opening centre offset so it fits on a wall of the given length. */
export function clampOffset(offset: number, width: number, length: number): number {
  if (width >= length) return length / 2;
  return Math.min(length - width / 2, Math.max(width / 2, offset));
}

/** Ghost placement for the door/window tools: nearest wall within tol (m), clamped offset, and whether it fits. */
export function placeOpening(level: Level, p: Vec2, kind: Opening['kind'], tol: number): Placement | null {
  let best: { w: Wall; pr: ReturnType<typeof projectPointOnWall> } | null = null;
  for (const w of level.walls) {
    const pr = projectPointOnWall(p, w);
    if (pr.distance <= Math.max(w.thickness / 2, tol) && (!best || pr.distance < best.pr.distance)) best = { w, pr };
  }
  if (!best) return null;
  const width = openingDefaults(kind).width;
  const len = wallLength(best.w);
  const offset = clampOffset(best.pr.offset, width, len);
  let fits = len >= width - 1e-9;
  if (fits) {
    for (const o of level.openings) {
      if (o.wallId === best.w.id && Math.abs(o.offset - offset) < (o.width + width) / 2 - 1e-6) { fits = false; break; }
    }
  }
  return { wallId: best.w.id, offset, width, fits };
}
