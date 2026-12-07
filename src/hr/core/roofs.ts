import type { Level, LowerRoofSettings, RoofSettings } from './model';
import { MeshBuilder, addHipFaces, bboxOfLevel, clamp, roofFootprint, type BBox } from './geometry';
import { erodeRects, hipFaces } from './hip';

/* Roofs over the parts of lower storeys that have no storey above them. Pure. */

/** Pieces narrower than this (either axis) are dropped. */
export const MIN_LOWER_ROOF_PIECE = 0.8;
const FLAT_THICKNESS = 0.15;
const SEAM_OVERLAP = 0.05;
const WALL_TOP_CLEARANCE = 0.3;
const DEFAULT_SKILLION_PITCH = 15;
const EPS = 1e-4;

export type Side = 'minX' | 'maxX' | 'minY' | 'maxY';
export type LowerRoofShape = 'flat' | 'gable' | 'hip' | 'skillion';

export interface LowerRoofPiece {
  rect: BBox;
  shape: LowerRoofShape;
  /** sides of `rect` that sit against the upper storey */
  againstUpper: Side[];
  /** skillion: the high edge */
  highSide?: Side;
  /** gable: ridge direction */
  ridgeAxis?: 'x' | 'y';
  /** skillion: Y of the high edge; gable: Y of the ridge */
  topY?: number;
  pitchDeg?: number;
}

export interface LowerRoofGeometry {
  positions: number[];
  indices: number[];
  /** first index of the wall-material faces (gable ends / skillion side triangles); undefined when there are none */
  gableEndStart?: number;
  baseY: number;
  materialId: string;
  pieces: LowerRoofPiece[];
}

const area = (r: BBox) => (r.max.x - r.min.x) * (r.max.y - r.min.y);
const rect = (x0: number, y0: number, x1: number, y1: number): BBox => ({ min: { x: x0, y: y0 }, max: { x: x1, y: y1 } });
const nonEmpty = (r: BBox) => r.max.x - r.min.x > EPS && r.max.y - r.min.y > EPS;
const isBigEnough = (r: BBox) =>
  r.max.x - r.min.x >= MIN_LOWER_ROOF_PIECE - 1e-9 && r.max.y - r.min.y >= MIN_LOWER_ROOF_PIECE - 1e-9;

/** a minus b as at most 4 axis-aligned rectangles: fewest pieces (after dropping slivers), then the largest piece. */
export function rectDifference(a: BBox, b: BBox): BBox[] {
  const ix0 = Math.max(a.min.x, b.min.x), ix1 = Math.min(a.max.x, b.max.x);
  const iy0 = Math.max(a.min.y, b.min.y), iy1 = Math.min(a.max.y, b.max.y);
  if (ix1 - ix0 <= EPS || iy1 - iy0 <= EPS) return nonEmpty(a) ? [a] : [];
  const { min, max } = a;
  // A: full-width strips below/above the overlap, side pieces in the band
  const A = [rect(min.x, min.y, max.x, iy0), rect(min.x, iy1, max.x, max.y), rect(min.x, iy0, ix0, iy1), rect(ix1, iy0, max.x, iy1)];
  // B: full-height strips left/right of the overlap, end pieces in the band
  const B = [rect(min.x, min.y, ix0, max.y), rect(ix1, min.y, max.x, max.y), rect(ix0, min.y, ix1, iy0), rect(ix0, iy1, ix1, max.y)];
  const score = (set: BBox[]) => {
    const kept = set.filter(nonEmpty);
    const usable = kept.filter(isBigEnough);
    return { kept, count: usable.length, main: Math.max(0, ...usable.map(area)), raw: kept.length };
  };
  const sa = score(A), sb = score(B);
  const pickB =
    sb.count < sa.count ||
    (sb.count === sa.count && (sb.main > sa.main + 1e-9 || (Math.abs(sb.main - sa.main) <= 1e-9 && sb.raw < sa.raw)));
  return (pickB ? sb : sa).kept;
}

/** Uncovered parts of `level` (bbox minus the upper storey's bbox), slivers dropped. */
export function uncoveredRegions(level: Level, upper: Level): BBox[] {
  const a = bboxOfLevel(level);
  if (!a) return [];
  const b = bboxOfLevel(upper);
  return (b ? rectDifference(a, b) : [a]).filter(isBigEnough);
}

/** The first level above index `i` that has walls/rooms, or null. */
export function upperLevelOf(levels: Level[], i: number): Level | null {
  for (let j = i + 1; j < levels.length; j++) if (bboxOfLevel(levels[j])) return levels[j];
  return null;
}

/** True when a level has an upper storey and a non-empty uncovered area (the UI lists these). */
export function hasUncovered(levels: Level[], i: number): boolean {
  const up = upperLevelOf(levels, i);
  return !!up && uncoveredRegions(levels[i], up).length > 0;
}

export function resolveLowerRoof(
  level: Level,
  roof: RoofSettings,
): { type: LowerRoofSettings['type']; pitchDeg?: number; materialId: string } {
  const lr = level.lowerRoof;
  let type = lr?.type ?? 'auto';
  if (type === 'auto' && roof.type === 'none') type = 'none';
  if (type === 'auto' && roof.type === 'hip') type = 'hip';
  return { type, pitchDeg: lr?.pitchDeg, materialId: lr?.materialId ?? roof.materialId };
}

const edgeCoord = (r: BBox, s: Side) => (s === 'minX' ? r.min.x : s === 'maxX' ? r.max.x : s === 'minY' ? r.min.y : r.max.y);
const overlap1 = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);

/** Sides of r lying on an edge of the upper bbox it faces, with the shared length. */
function sidesAgainst(r: BBox, up: BBox): { side: Side; len: number }[] {
  const out: { side: Side; len: number }[] = [];
  const ly = overlap1(r.min.y, r.max.y, up.min.y, up.max.y);
  const lx = overlap1(r.min.x, r.max.x, up.min.x, up.max.x);
  if (Math.abs(r.max.x - up.min.x) < EPS && ly > 0.1) out.push({ side: 'maxX', len: ly });
  if (Math.abs(r.min.x - up.max.x) < EPS && ly > 0.1) out.push({ side: 'minX', len: ly });
  if (Math.abs(r.max.y - up.min.y) < EPS && lx > 0.1) out.push({ side: 'maxY', len: lx });
  if (Math.abs(r.min.y - up.max.y) < EPS && lx > 0.1) out.push({ side: 'minY', len: lx });
  return out;
}

const OPP: Record<Side, Side> = { minX: 'maxX', maxX: 'minX', minY: 'maxY', maxY: 'minY' };

/**
 * Lower roof geometry for `level` (which has `upper` above it), or null when the type is none or nothing is uncovered.
 * Overhang comes from `roof.overhang` and is applied on sides at the level's outer edge only; sides against the
 * upper storey extend 0.05 m into it.
 */
export function computeLowerRoof(level: Level, upper: Level, roof: RoofSettings): LowerRoofGeometry | null {
  const cfg = resolveLowerRoof(level, roof);
  if (cfg.type === 'none') return null;
  const levelBox = bboxOfLevel(level);
  const upBox = bboxOfLevel(upper);
  if (!levelBox || !upBox) return null;
  const regions = uncoveredRegions(level, upper);
  if (regions.length === 0) return null;

  const baseY = level.elevation + level.height;
  const upperTop = upper.elevation + upper.height;
  const maxRise = upperTop - WALL_TOP_CLEARANCE - baseY;
  const ov = Math.max(0, roof.overhang);
  const rb = new MeshBuilder(); // roof faces
  const wb = new MeshBuilder(); // wall-material faces
  const pieces: LowerRoofPiece[] = [];
  const P = (x: number, y: number, h: number): [number, number, number] => [x, h, y];

  if (cfg.type === 'hip') {
    // one hip roof over the whole level, passing into the upper storey's walls
    const foot = roofFootprint(level, ov)!;
    const pitch = clamp(cfg.pitchDeg ?? roof.pitchDeg, 1, 80);
    const tan = Math.tan((pitch * Math.PI) / 180);
    const outline = upper.roofOutline;
    const cut = outline?.rects.length
      ? erodeRects(outline.rects, outline.overhang)
      : [{ x0: upBox.min.x, y0: upBox.min.y, x1: upBox.max.x, y1: upBox.max.y }];
    const eaveY = baseY - foot.overhang * tan;
    const faces = hipFaces(foot.rects, tan, cut);
    if (!faces.length) return null;
    const topY = addHipFaces(rb, faces, eaveY);
    for (const r of regions) {
      pieces.push({ rect: r, shape: 'hip', againstUpper: sidesAgainst(r, upBox).map((a) => a.side), topY, pitchDeg: pitch });
    }
    return { positions: rb.positions, indices: rb.indices, baseY, materialId: cfg.materialId, pieces };
  }

  for (const r of regions) {
    const against = sidesAgainst(r, upBox);
    const againstSides = against.map((a) => a.side);
    const outer = (s: Side) => Math.abs(edgeCoord(r, s) - edgeCoord(levelBox, s)) < EPS;
    const expand = (s: Side) => (againstSides.includes(s) ? SEAM_OVERLAP : outer(s) ? ov : 0);

    let shape: LowerRoofShape = cfg.type === 'auto' ? (against.length > 0 ? 'skillion' : 'gable') : cfg.type;
    if (shape !== 'flat' && maxRise < 0.05) shape = 'flat';

    if (shape === 'flat') {
      const x0 = r.min.x - expand('minX'), x1 = r.max.x + expand('maxX');
      const y0 = r.min.y - expand('minY'), y1 = r.max.y + expand('maxY');
      const h0 = baseY, h1 = baseY + FLAT_THICKNESS;
      rb.face([P(x0, y0, h1), P(x1, y0, h1), P(x1, y1, h1), P(x0, y1, h1)], [0, 1, 0]);
      rb.face([P(x0, y0, h0), P(x1, y0, h0), P(x1, y1, h0), P(x0, y1, h0)], [0, -1, 0]);
      rb.face([P(x0, y0, h0), P(x1, y0, h0), P(x1, y0, h1), P(x0, y0, h1)], [0, 0, -1]);
      rb.face([P(x0, y1, h0), P(x1, y1, h0), P(x1, y1, h1), P(x0, y1, h1)], [0, 0, 1]);
      rb.face([P(x0, y0, h0), P(x0, y1, h0), P(x0, y1, h1), P(x0, y0, h1)], [-1, 0, 0]);
      rb.face([P(x1, y0, h0), P(x1, y1, h0), P(x1, y1, h1), P(x1, y0, h1)], [1, 0, 0]);
      pieces.push({ rect: r, shape, againstUpper: againstSides });
      continue;
    }

    const pitch = clamp(
      cfg.pitchDeg ?? (shape === 'gable' && !level.lowerRoof ? roof.pitchDeg : DEFAULT_SKILLION_PITCH),
      1,
      80,
    );
    const tan = Math.tan((pitch * Math.PI) / 180);

    if (shape === 'gable') {
      const sx = r.max.x - r.min.x, sy = r.max.y - r.min.y;
      const axis: 'x' | 'y' = sx >= sy ? 'x' : 'y';
      // u along the ridge, v across it
      const [uLo, uHi, vLo, vHi]: Side[] = axis === 'x' ? ['minX', 'maxX', 'minY', 'maxY'] : ['minY', 'maxY', 'minX', 'maxX'];
      const u0 = edgeCoord(r, uLo), u1 = edgeCoord(r, uHi), v0 = edgeCoord(r, vLo), v1 = edgeCoord(r, vHi);
      const half = (v1 - v0) / 2;
      const effTan = Math.min(tan, maxRise / half);
      const vm = (v0 + v1) / 2;
      const ridgeY = baseY + half * effTan;
      const U0 = u0 - expand(uLo), U1 = u1 + expand(uHi), V0 = v0 - expand(vLo), V1 = v1 + expand(vHi);
      const W = (u: number, v: number, h: number): [number, number, number] => (axis === 'x' ? [u, h, v] : [v, h, u]);
      const dirV = (s: number): [number, number, number] => (axis === 'x' ? [0, 0.3, s] : [s, 0.3, 0]);
      const endDir = (s: number): [number, number, number] => (axis === 'x' ? [s, 0, 0] : [0, 0, s]);
      const e0 = baseY - (v0 - V0) * effTan;
      const e1 = baseY - (V1 - v1) * effTan;
      rb.face([W(U0, V0, e0), W(U1, V0, e0), W(U1, vm, ridgeY), W(U0, vm, ridgeY)], dirV(-1));
      rb.face([W(U0, V1, e1), W(U1, V1, e1), W(U1, vm, ridgeY), W(U0, vm, ridgeY)], dirV(1));
      wb.face([W(u0, v0, baseY), W(u0, v1, baseY), W(u0, vm, ridgeY)], endDir(-1));
      wb.face([W(u1, v0, baseY), W(u1, v1, baseY), W(u1, vm, ridgeY)], endDir(1));
      pieces.push({
        rect: r, shape, againstUpper: againstSides, ridgeAxis: axis, topY: ridgeY,
        pitchDeg: (Math.atan(effTan) * 180) / Math.PI,
      });
      continue;
    }

    // skillion: high edge against the upper storey (or the side facing it)
    let high: Side;
    if (against.length > 0) high = against.reduce((a, b) => (b.len > a.len ? b : a)).side;
    else {
      const cx = (upBox.min.x + upBox.max.x) / 2 - (r.min.x + r.max.x) / 2;
      const cy = (upBox.min.y + upBox.max.y) / 2 - (r.min.y + r.max.y) / 2;
      high = Math.abs(cx) >= Math.abs(cy) ? (cx >= 0 ? 'maxX' : 'minX') : cy >= 0 ? 'maxY' : 'minY';
    }
    const low = OPP[high];
    const horizontal = high === 'minX' || high === 'maxX'; // high edge is the line x = const; v runs along x
    const sign = high === 'minX' || high === 'minY' ? 1 : -1;
    const [uLo, uHi]: Side[] = horizontal ? ['minY', 'maxY'] : ['minX', 'maxX'];
    const hiCoord = edgeCoord(r, high);
    const d = Math.abs(edgeCoord(r, low) - hiCoord);
    const hiExt = expand(high), loExt = expand(low);
    const riseTot = Math.min((d + hiExt) * tan, maxRise);
    const slope = riseTot / (d + hiExt);
    const u0 = edgeCoord(r, uLo), u1 = edgeCoord(r, uHi);
    const U0 = u0 - expand(uLo), U1 = u1 + expand(uHi);
    // v is measured from the high edge, positive away from it
    const W = (u: number, v: number, h: number): [number, number, number] =>
      horizontal ? [hiCoord + sign * v, h, u] : [u, h, hiCoord + sign * v];
    const away: [number, number, number] = horizontal ? [sign * 0.3, 1, 0] : [0, 1, sign * 0.3];
    const hAt = (v: number) => baseY + slope * (d - v);
    rb.face(
      [W(U0, -hiExt, hAt(-hiExt)), W(U1, -hiExt, hAt(-hiExt)), W(U1, d + loExt, hAt(d + loExt)), W(U0, d + loExt, hAt(d + loExt))],
      away,
    );
    const uDir = (s: number): [number, number, number] => (horizontal ? [0, 0, s] : [s, 0, 0]);
    wb.face([W(u0, -hiExt, baseY), W(u0, d, baseY), W(u0, -hiExt, baseY + riseTot)], uDir(-1));
    wb.face([W(u1, -hiExt, baseY), W(u1, d, baseY), W(u1, -hiExt, baseY + riseTot)], uDir(1));
    pieces.push({
      rect: r, shape, againstUpper: againstSides, highSide: high, topY: baseY + riseTot,
      pitchDeg: (Math.atan(slope) * 180) / Math.PI,
    });
  }

  if (pieces.length === 0) return null;
  const nRoofVerts = rb.positions.length / 3;
  const positions = rb.positions.concat(wb.positions);
  const indices = rb.indices.concat(wb.indices.map((i) => i + nRoofVerts));
  return { positions, indices, gableEndStart: wb.indices.length ? rb.indices.length : undefined, baseY, materialId: cfg.materialId, pieces };
}
