import type { Level, Opening, PlanRect, Project, RoofOutline, Vec2, Wall } from './model';
import { hipFaces, type HipFace } from './hip';

export const EPS = 1e-6;
/** Endpoints closer than this (m) are considered joined. */
export const JOIN_TOLERANCE = 0.01;

/* ------------------------------------------------------------------ */
/* Basic math                                                          */
/* ------------------------------------------------------------------ */

export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function wallLength(w: Pick<Wall, 'start' | 'end'>): number {
  return dist(w.start, w.end);
}
/** Unit vector start→end ({1,0} for zero-length walls). */
export function wallDirection(w: Pick<Wall, 'start' | 'end'>): Vec2 {
  const len = wallLength(w);
  if (len < EPS) return { x: 1, y: 0 };
  return { x: (w.end.x - w.start.x) / len, y: (w.end.y - w.start.y) / len };
}
/** Left-hand unit normal of the wall direction (rotate dir by +90°: (-dy, dx)). */
export function wallNormal(w: Pick<Wall, 'start' | 'end'>): Vec2 {
  const d = wallDirection(w);
  return { x: -d.y, y: d.x };
}
export function wallMidpoint(w: Pick<Wall, 'start' | 'end'>): Vec2 {
  return lerp(w.start, w.end, 0.5);
}

export interface SegmentProjection {
  point: Vec2;
  /** parameter along the segment, clamped to 0..1 */
  t: number;
  distance: number;
}
export function projectPointOnSegment(p: Vec2, a: Vec2, b: Vec2): SegmentProjection {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const t = len2 < EPS ? 0 : clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / len2, 0, 1);
  const point = { x: a.x + abx * t, y: a.y + aby * t };
  return { point, t, distance: dist(p, point) };
}
export function distancePointToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  return projectPointOnSegment(p, a, b).distance;
}
/** Project a point on a wall: offset in metres from wall.start (clamped to 0..length) + distance to the wall line. */
export function projectPointOnWall(p: Vec2, w: Pick<Wall, 'start' | 'end'>): { offset: number; point: Vec2; distance: number } {
  const r = projectPointOnSegment(p, w.start, w.end);
  return { offset: r.t * wallLength(w), point: r.point, distance: r.distance };
}

/** Signed area (positive = counter-clockwise in a y-up plan). */
export function signedArea(poly: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}
export function polygonArea(poly: Vec2[]): number {
  return Math.abs(signedArea(poly));
}
export function polygonCentroid(poly: Vec2[]): Vec2 {
  if (poly.length === 0) return { x: 0, y: 0 };
  const a = signedArea(poly);
  if (Math.abs(a) < EPS) {
    const s = poly.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: s.x / poly.length, y: s.y / poly.length };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const f = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}
export function isCCW(poly: Vec2[]): boolean {
  return signedArea(poly) > 0;
}
/** Returns a counter-clockwise copy of the polygon. */
export function ensureCCW(poly: Vec2[]): Vec2[] {
  const copy = poly.map((p) => ({ x: p.x, y: p.y }));
  return signedArea(copy) < 0 ? copy.reverse() : copy;
}
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Convex hull (Andrew monotone chain), counter-clockwise, no repeated first point. */
export function convexHull(points: Vec2[]): Vec2[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const uniq = pts.filter((p, i) => i === 0 || p.x !== pts[i - 1].x || p.y !== pts[i - 1].y);
  if (uniq.length < 3) return uniq;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec2[] = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/* ------------------------------------------------------------------ */
/* Bounding boxes                                                      */
/* ------------------------------------------------------------------ */

export interface BBox { min: Vec2; max: Vec2 }
export function bboxSize(b: BBox): Vec2 {
  return { x: b.max.x - b.min.x, y: b.max.y - b.min.y };
}
/** 2D bbox of a level's walls (each inflated by half its thickness) and room polygons. Null if empty. */
export function bboxOfLevel(level: Level): BBox | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const w of level.walls) {
    const h = w.thickness / 2;
    minX = Math.min(minX, w.start.x - h, w.end.x - h);
    minY = Math.min(minY, w.start.y - h, w.end.y - h);
    maxX = Math.max(maxX, w.start.x + h, w.end.x + h);
    maxY = Math.max(maxY, w.start.y + h, w.end.y + h);
  }
  for (const r of level.rooms) {
    for (const p of r.polygon) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
  }
  if (!isFinite(minX)) return null;
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
}
export function bboxOfProject(project: Project): BBox | null {
  let out: BBox | null = null;
  for (const l of project.levels) {
    const b = bboxOfLevel(l);
    if (!b) continue;
    out = out
      ? { min: { x: Math.min(out.min.x, b.min.x), y: Math.min(out.min.y, b.min.y) }, max: { x: Math.max(out.max.x, b.max.x), y: Math.max(out.max.y, b.max.y) } }
      : b;
  }
  return out;
}
/** Top Y (m) of a level's walls: elevation + max wall height (or level.height when no walls). */
export function levelTopY(level: Level): number {
  const h = level.walls.length ? Math.max(...level.walls.map((w) => w.height)) : level.height;
  return level.elevation + h;
}
/** Highest point of the walls of the whole project (excludes roof). */
export function projectTopY(project: Project): number {
  return project.levels.reduce((m, l) => Math.max(m, levelTopY(l)), 0);
}

/* ------------------------------------------------------------------ */
/* Snapping                                                            */
/* ------------------------------------------------------------------ */

export function snapToGrid(p: Vec2, step = 0.1): Vec2 {
  return { x: Math.round(p.x / step) * step, y: Math.round(p.y / step) * step };
}
/** Snap the direction origin→p to a multiple of stepDeg, keeping the distance. */
export function snapAngle(origin: Vec2, p: Vec2, stepDeg = 15): Vec2 {
  const d = dist(origin, p);
  if (d < EPS) return { ...p };
  const step = (stepDeg * Math.PI) / 180;
  const ang = Math.round(Math.atan2(p.y - origin.y, p.x - origin.x) / step) * step;
  return { x: origin.x + Math.cos(ang) * d, y: origin.y + Math.sin(ang) * d };
}
export interface EndpointHit { point: Vec2; wallId: string; which: 'start' | 'end'; distance: number }
export function findNearestEndpoint(p: Vec2, walls: Wall[], radius: number, excludeWallId?: string): EndpointHit | null {
  let best: EndpointHit | null = null;
  for (const w of walls) {
    if (w.id === excludeWallId) continue;
    for (const which of ['start', 'end'] as const) {
      const pt = w[which];
      const d = dist(p, pt);
      if (d <= radius && (!best || d < best.distance)) best = { point: { ...pt }, wallId: w.id, which, distance: d };
    }
  }
  return best;
}
export interface WallLineHit { point: Vec2; wallId: string; offset: number; distance: number }
/** Nearest point on any wall's centre line within radius (for "snap to wall midline"). */
export function findNearestWallPoint(p: Vec2, walls: Wall[], radius: number, excludeWallId?: string): WallLineHit | null {
  let best: WallLineHit | null = null;
  for (const w of walls) {
    if (w.id === excludeWallId) continue;
    const r = projectPointOnWall(p, w);
    if (r.distance <= radius && (!best || r.distance < best.distance)) best = { point: r.point, wallId: w.id, offset: r.offset, distance: r.distance };
  }
  return best;
}
/** Constrain p relative to origin to the nearest of horizontal/vertical (Shift behaviour). */
export function snapOrtho(origin: Vec2, p: Vec2): Vec2 {
  return Math.abs(p.x - origin.x) >= Math.abs(p.y - origin.y) ? { x: p.x, y: origin.y } : { x: origin.x, y: p.y };
}

/* ------------------------------------------------------------------ */
/* Wall joins                                                          */
/* ------------------------------------------------------------------ */

export interface JoinExtension { start: number; end: number }

/**
 * For each wall, how far (m) to extend its start/end so corners close:
 * half the thickness of the thickest other wall whose endpoint lies within 1 cm.
 */
export function computeJoinExtensions(walls: Wall[]): Record<string, JoinExtension> {
  // Wall ends by square, so each end is only compared with those near it.
  const cells = new Map<string, { w: Wall; p: Vec2 }[]>();
  const cell = (v: number) => Math.floor(v / JOIN_TOLERANCE / 2);
  for (const w of walls) {
    for (const p of [w.start, w.end]) {
      const key = `${cell(p.x)},${cell(p.y)}`;
      const list = cells.get(key);
      if (list) list.push({ w, p }); else cells.set(key, [{ w, p }]);
    }
  }
  const at = (w: Wall, p: Vec2) => {
    let ext = 0;
    const cx = cell(p.x), cy = cell(p.y);
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) {
      for (const o of cells.get(`${x},${y}`) ?? []) {
        if (o.w.id !== w.id && dist(p, o.p) <= JOIN_TOLERANCE) ext = Math.max(ext, o.w.thickness / 2);
      }
    }
    return ext;
  };
  const out: Record<string, JoinExtension> = {};
  for (const w of walls) out[w.id] = { start: at(w, w.start), end: at(w, w.end) };
  return out;
}

/* ------------------------------------------------------------------ */
/* Wall pieces                                                         */
/* ------------------------------------------------------------------ */

/** An opening's extent along the wall (m from wall.start) and vertically (m above level floor), clamped to the wall. */
export interface ClampedOpening {
  opening: Opening;
  from: number;
  to: number;
  bottom: number;
  top: number;
  /** true if the stored values had to be changed to fit */
  clamped: boolean;
}

export function clampOpening(opening: Opening, wall: Pick<Wall, 'start' | 'end' | 'height'>): ClampedOpening | null {
  const len = wallLength(wall);
  if (len < EPS) return null;
  const width = clamp(opening.width, 0, len);
  const from = clamp(opening.offset - width / 2, 0, len - width);
  const to = from + width;
  const bottom = clamp(opening.sillHeight, 0, wall.height);
  const top = clamp(opening.sillHeight + opening.height, bottom, wall.height);
  const clamped =
    Math.abs(width - opening.width) > EPS ||
    Math.abs((from + to) / 2 - opening.offset) > EPS ||
    Math.abs(bottom - opening.sillHeight) > EPS ||
    Math.abs(top - bottom - opening.height) > EPS;
  if (width < 0.01 || top - bottom < 0.01) return null;
  return { opening, from, to, bottom, top, clamped };
}

/** Clamped openings of one wall, sorted along the wall; overlaps are trimmed (later one yields). */
export function resolveWallOpenings(wall: Wall, openings: Opening[]): ClampedOpening[] {
  const list: ClampedOpening[] = [];
  for (const o of openings) {
    if (o.wallId !== wall.id) continue;
    const c = clampOpening(o, wall);
    if (c) list.push(c);
  }
  list.sort((a, b) => a.from - b.from);
  const out: ClampedOpening[] = [];
  let cursor = 0;
  for (const c of list) {
    const from = Math.max(c.from, cursor);
    if (c.to - from < 0.01) continue;
    out.push(from !== c.from ? { ...c, from, clamped: true } : c);
    cursor = c.to;
  }
  return out;
}

export interface WallBox {
  /** 'solid' = full height run; 'below' = under an opening; 'above' = over an opening */
  kind: 'solid' | 'below' | 'above';
  openingId?: string;
  /** extent along the wall measured from wall.start (can be negative / beyond length when joins extend it) */
  from: number;
  to: number;
  /** Vertical extent in world Y (includes level elevation) */
  bottom: number;
  top: number;
  /** World-space centre [X, Y, Z] (plan x → X, height → Y, plan y → Z) */
  center: [number, number, number];
  /** [length along wall, height, thickness] — i.e. BoxGeometry(sx, sy, sz) */
  size: [number, number, number];
  /** Rotation about Y (radians) mapping local +X onto the wall direction: -atan2(dy, dx). */
  rotationY: number;
}

/**
 * Split a wall into solid boxes around its openings. No CSG.
 * @param elevation level elevation added to Y.
 */
export function wallPieces(
  wall: Wall,
  openings: Opening[],
  joinExtensions?: JoinExtension,
  elevation = 0,
): WallBox[] {
  const len = wallLength(wall);
  if (len < EPS) return [];
  const dir = wallDirection(wall);
  const ext = joinExtensions ?? { start: 0, end: 0 };
  const rotationY = Math.atan2(dir.y, dir.x) === 0 ? 0 : -Math.atan2(dir.y, dir.x);
  const H = wall.height;
  const res = resolveWallOpenings(wall, openings);

  const boxes: WallBox[] = [];
  const push = (kind: WallBox['kind'], from: number, to: number, b: number, t: number, openingId?: string) => {
    if (to - from < 1e-4 || t - b < 1e-4) return;
    const mid = (from + to) / 2;
    boxes.push({
      kind,
      openingId,
      from,
      to,
      bottom: elevation + b,
      top: elevation + t,
      center: [wall.start.x + dir.x * mid, elevation + (b + t) / 2, wall.start.y + dir.y * mid],
      size: [to - from, t - b, wall.thickness],
      rotationY,
    });
  };

  let cursor = -ext.start;
  for (const c of res) {
    push('solid', cursor, c.from, 0, H);
    push('below', c.from, c.to, 0, c.bottom, c.opening.id);
    push('above', c.from, c.to, c.top, H, c.opening.id);
    cursor = c.to;
  }
  push('solid', cursor, len + ext.end, 0, H);
  return boxes;
}

/** Pieces of every wall of a level, with joins applied. Keyed by wall id. */
export function levelWallPieces(level: Level): Record<string, WallBox[]> {
  const joins = computeJoinExtensions(level.walls);
  const byWall = new Map<string, Opening[]>();
  for (const o of level.openings) {
    const list = byWall.get(o.wallId);
    if (list) list.push(o); else byWall.set(o.wallId, [o]);
  }
  const out: Record<string, WallBox[]> = {};
  for (const w of level.walls) out[w.id] = wallPieces(w, byWall.get(w.id) ?? [], joins[w.id], level.elevation);
  return out;
}

/** Glass/door-leaf panel info for an opening (for viewers that want to draw glass). */
export function openingPanel(
  wall: Wall,
  opening: Opening,
  elevation = 0,
): { center: [number, number, number]; size: [number, number, number]; rotationY: number } | null {
  const c = clampOpening(opening, wall);
  if (!c) return null;
  const dir = wallDirection(wall);
  const mid = (c.from + c.to) / 2;
  return {
    center: [wall.start.x + dir.x * mid, elevation + (c.bottom + c.top) / 2, wall.start.y + dir.y * mid],
    size: [c.to - c.from, c.top - c.bottom, Math.min(0.04, wall.thickness)],
    rotationY: -Math.atan2(dir.y, dir.x),
  };
}

/* ------------------------------------------------------------------ */
/* Slabs                                                               */
/* ------------------------------------------------------------------ */

export interface Slab {
  roomId?: string;
  /** CCW polygon in plan coordinates */
  polygon: Vec2[];
  /** world Y of the top face (= level elevation) */
  top: number;
  /** world Y of the bottom face */
  bottom: number;
  materialId?: string;
}

/** One slab per room; if none, a single slab over the convex hull of wall endpoints. */
export function levelSlabs(level: Level): Slab[] {
  const top = level.elevation;
  const bottom = level.elevation - level.slabThickness;
  if (level.rooms.length > 0) {
    return level.rooms
      .filter((r) => r.polygon.length >= 3)
      .map((r) => ({ roomId: r.id, polygon: ensureCCW(r.polygon), top, bottom, materialId: r.floorMaterialId }));
  }
  const pts = level.walls.flatMap((w) => [w.start, w.end]);
  const hull = convexHull(pts);
  if (hull.length < 3 || polygonArea(hull) < EPS) return [];
  return [{ polygon: hull, top, bottom }];
}

/** Triangulate a simple polygon (ear clipping). Returns index triples into `poly` (CCW polygon expected). */
export function triangulatePolygon(poly: Vec2[]): [number, number, number][] {
  const n = poly.length;
  if (n < 3) return [];
  const idx = Array.from({ length: n }, (_, i) => i);
  if (signedArea(poly) < 0) idx.reverse();
  const tris: [number, number, number][] = [];
  const cross = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const inTri = (p: Vec2, a: Vec2, b: Vec2, c: Vec2) =>
    cross(a, b, p) >= -EPS && cross(b, c, p) >= -EPS && cross(c, a, p) >= -EPS;
  let guard = n * n;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length];
      const ib = idx[i];
      const ic = idx[(i + 1) % idx.length];
      const a = poly[ia], b = poly[ib], c = poly[ic];
      if (cross(a, b, c) <= EPS) continue;
      let ear = true;
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue;
        if (inTri(poly[j], a, b, c)) { ear = false; break; }
      }
      if (!ear) continue;
      tris.push([ia, ib, ic]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

/* ------------------------------------------------------------------ */
/* Roof                                                                */
/* ------------------------------------------------------------------ */

export interface RoofGeometry {
  type: 'flat' | 'gable' | 'hip';
  /** flat xyz triples in world space (X, Y up, Z). Faces do not share vertices, so computeVertexNormals() gives flat shading. */
  positions: number[];
  /** triangle indices into positions/3 */
  indices: number[];
  /** Y of the wall tops the roof sits on */
  baseY: number;
  /** gable: Y of the ridge; hip: highest point */
  ridgeY?: number;
  ridgeAxis?: 'x' | 'y';
  /** gable only: first index (into `indices`) of the gable-end triangles; indices before it are roof planes. The viewer renders the end triangles with the wall material. */
  gableEndStart?: number;
  /** footprint of walls and of the roof (grown by overhang) */
  wallBox: BBox;
  roofBox: BBox;
  /** Use side: DoubleSide in the viewer (roof planes are single sheets). */
}

const FLAT_ROOF_THICKNESS = 0.15;

export class MeshBuilder {
  positions: number[] = [];
  indices: number[] = [];
  /** Add a convex planar polygon; winding is fixed so the face normal points toward `outward`. */
  face(pts: [number, number, number][], outward: [number, number, number]) {
    // Newell's method: stays correct when some neighbouring points are collinear
    const n = [0, 0, 0];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      n[0] += (p[1] - q[1]) * (p[2] + q[2]);
      n[1] += (p[2] - q[2]) * (p[0] + q[0]);
      n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    }
    const flip = n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2] < 0;
    const ordered = flip ? [...pts].reverse() : pts;
    const base = this.positions.length / 3;
    for (const p of ordered) this.positions.push(p[0], p[1], p[2]);
    for (let i = 1; i < ordered.length - 1; i++) this.indices.push(base, base + i, base + i + 1);
  }
}

/** Area under a level's roof: the outline from the drawings, else the walls' bounding box grown by `overhang`. */
export function roofFootprint(level: Level, overhang: number): RoofOutline | null {
  if (level.roofOutline?.rects.length) return level.roofOutline;
  const b = bboxOfLevel(level);
  if (!b) return null;
  return { rects: [{ x0: b.min.x - overhang, y0: b.min.y - overhang, x1: b.max.x + overhang, y1: b.max.y + overhang }], overhang };
}

export function boundsOfRects(rects: PlanRect[]): BBox {
  return {
    min: { x: Math.min(...rects.map((r) => r.x0)), y: Math.min(...rects.map((r) => r.y0)) },
    max: { x: Math.max(...rects.map((r) => r.x1)), y: Math.max(...rects.map((r) => r.y1)) },
  };
}

/** Adds hip roof faces to a mesh with the eaves at `eaveY`; returns the highest Y added. */
export function addHipFaces(mb: MeshBuilder, faces: HipFace[], eaveY: number): number {
  let top = eaveY;
  for (const f of faces) {
    mb.face(
      f.points.map((p, i): [number, number, number] => {
        top = Math.max(top, eaveY + f.rise[i]);
        return [p.x, eaveY + f.rise[i], p.y];
      }),
      [f.out.x * 0.3, 1, f.out.y * 0.3],
    );
  }
  return top;
}

/** Roof geometry for the top level, or null when type is 'none' / the house has no walls. */
export function computeRoofGeometry(project: Project): RoofGeometry | null {
  const roof = project.roof;
  if (roof.type === 'none') return null;
  // top-most level that has walls
  let top: Level | undefined;
  for (let i = project.levels.length - 1; i >= 0; i--) {
    if (project.levels[i].walls.length > 0) { top = project.levels[i]; break; }
  }
  if (!top) return null;
  const wallBox = bboxOfLevel(top)!;
  const ov = Math.max(0, roof.overhang);
  const roofBox: BBox = {
    min: { x: wallBox.min.x - ov, y: wallBox.min.y - ov },
    max: { x: wallBox.max.x + ov, y: wallBox.max.y + ov },
  };
  const baseY = levelTopY(top);
  const mb = new MeshBuilder();

  if (roof.type === 'flat') {
    const { min, max } = roofBox;
    const y0 = baseY;
    const y1 = baseY + FLAT_ROOF_THICKNESS;
    const P = (x: number, y: number, h: number): [number, number, number] => [x, h, y];
    mb.face([P(min.x, min.y, y1), P(max.x, min.y, y1), P(max.x, max.y, y1), P(min.x, max.y, y1)], [0, 1, 0]);
    mb.face([P(min.x, min.y, y0), P(max.x, min.y, y0), P(max.x, max.y, y0), P(min.x, max.y, y0)], [0, -1, 0]);
    mb.face([P(min.x, min.y, y0), P(max.x, min.y, y0), P(max.x, min.y, y1), P(min.x, min.y, y1)], [0, 0, -1]);
    mb.face([P(min.x, max.y, y0), P(max.x, max.y, y0), P(max.x, max.y, y1), P(min.x, max.y, y1)], [0, 0, 1]);
    mb.face([P(min.x, min.y, y0), P(min.x, max.y, y0), P(min.x, max.y, y1), P(min.x, min.y, y1)], [-1, 0, 0]);
    mb.face([P(max.x, min.y, y0), P(max.x, max.y, y0), P(max.x, max.y, y1), P(max.x, min.y, y1)], [1, 0, 0]);
    return { type: 'flat', positions: mb.positions, indices: mb.indices, baseY, wallBox, roofBox };
  }

  if (roof.type === 'hip') {
    const { rects, overhang } = roofFootprint(top, ov)!;
    const tan = Math.tan((clamp(roof.pitchDeg, 1, 80) * Math.PI) / 180);
    const eaveY = baseY - overhang * tan;
    const ridgeY = addHipFaces(mb, hipFaces(rects, tan), eaveY);
    return { type: 'hip', positions: mb.positions, indices: mb.indices, baseY, ridgeY, wallBox, roofBox: boundsOfRects(rects) };
  }

  // gable
  const sx = wallBox.max.x - wallBox.min.x;
  const sy = wallBox.max.y - wallBox.min.y;
  const axis: 'x' | 'y' = roof.ridgeAxis === 'auto' ? (sx >= sy ? 'x' : 'y') : roof.ridgeAxis;
  const tan = Math.tan((clamp(roof.pitchDeg, 1, 80) * Math.PI) / 180);
  // u = along the ridge, v = across it (plan coords mapped back through toWorld)
  const u0 = axis === 'x' ? wallBox.min.x : wallBox.min.y;
  const u1 = axis === 'x' ? wallBox.max.x : wallBox.max.y;
  const v0 = axis === 'x' ? wallBox.min.y : wallBox.min.x;
  const v1 = axis === 'x' ? wallBox.max.y : wallBox.max.x;
  const vm = (v0 + v1) / 2;
  const ridgeY = baseY + ((v1 - v0) / 2) * tan;
  const eaveY = baseY - ov * tan;
  const U0 = u0 - ov, U1 = u1 + ov, V0 = v0 - ov, V1 = v1 + ov;
  const W = (u: number, v: number, h: number): [number, number, number] =>
    axis === 'x' ? [u, h, v] : [v, h, u];
  const dirV = (s: number): [number, number, number] => (axis === 'x' ? [0, 0.3, s] : [s, 0.3, 0]);
  // two pitched planes (normal points up and outward)
  mb.face([W(U0, V0, eaveY), W(U1, V0, eaveY), W(U1, vm, ridgeY), W(U0, vm, ridgeY)], dirV(-1));
  mb.face([W(U0, V1, eaveY), W(U1, V1, eaveY), W(U1, vm, ridgeY), W(U0, vm, ridgeY)], dirV(1));
  // gable-end triangles in the plane of the end walls
  const gableEndStart = mb.indices.length;
  const endDir = (s: number): [number, number, number] => (axis === 'x' ? [s, 0, 0] : [0, 0, s]);
  mb.face([W(u0, v0, baseY), W(u0, v1, baseY), W(u0, vm, ridgeY)], endDir(-1));
  mb.face([W(u1, v0, baseY), W(u1, v1, baseY), W(u1, vm, ridgeY)], endDir(1));
  return { type: 'gable', positions: mb.positions, indices: mb.indices, baseY, ridgeY, ridgeAxis: axis, gableEndStart, wallBox, roofBox };
}
