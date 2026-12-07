import type { PlanRect } from './model';

/*
 * Hip roofs over a right-angled footprint (a union of axis-aligned rectangles). Pure.
 *
 * With one pitch on every side, the height at a point is proportional to the side of the largest
 * axis-aligned square centred there that still fits inside the footprint. That is the same as the
 * highest of the simple hip roofs over each maximal rectangle of the footprint, so the faces are
 * exact: each rectangle's four faces, minus wherever another rectangle's roof is higher.
 */

const EPS = 1e-6;

export type Pt2 = { x: number; y: number };
/** a*x + b*y + c >= 0 */
type HalfPlane = { a: number; b: number; c: number };

export const rectValid = (r: PlanRect, min = 1e-3) => r.x1 - r.x0 > min && r.y1 - r.y0 > min;

const sortedUnique = (vals: number[]) => {
  const s = [...vals].sort((a, b) => a - b);
  return s.filter((v, i) => i === 0 || v - s[i - 1] > 1e-4);
};

/** Every maximal rectangle contained in the union of `rects`. */
export function maximalRects(rects: PlanRect[]): PlanRect[] {
  const src = rects.filter((r) => rectValid(r));
  if (!src.length) return [];
  const xs = sortedUnique(src.flatMap((r) => [r.x0, r.x1]));
  const ys = sortedUnique(src.flatMap((r) => [r.y0, r.y1]));
  const nx = xs.length - 1, ny = ys.length - 1;
  // filled[i][j] = cell between xs[i..i+1] and ys[j..j+1] is covered
  const filled = Array.from({ length: nx }, (_, i) =>
    Array.from({ length: ny }, (_, j) => {
      const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
      return src.some((r) => cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1);
    }),
  );
  const col = (i: number, j0: number, j1: number) => {
    if (i < 0 || i >= nx) return false;
    for (let j = j0; j <= j1; j++) if (!filled[i][j]) return false;
    return true;
  };
  const out: PlanRect[] = [];
  for (let j0 = 0; j0 < ny; j0++) {
    for (let j1 = j0; j1 < ny; j1++) {
      // runs of columns filled over rows j0..j1; keep those that cannot grow up or down
      let i = 0;
      while (i < nx) {
        if (!col(i, j0, j1)) { i++; continue; }
        let k = i;
        while (col(k + 1, j0, j1)) k++;
        const rowFull = (j: number) => {
          if (j < 0 || j >= ny) return false;
          for (let c = i; c <= k; c++) if (!filled[c][j]) return false;
          return true;
        };
        if (!rowFull(j0 - 1) && !rowFull(j1 + 1)) out.push({ x0: xs[i], x1: xs[k + 1], y0: ys[j0], y1: ys[j1 + 1] });
        i = k + 1;
      }
    }
  }
  return out;
}

/** The footprint shrunk by `d` on every outer edge (for a right-angled footprint: wall line from eave line). */
export function erodeRects(rects: PlanRect[], d: number): PlanRect[] {
  return maximalRects(rects)
    .map((r) => ({ x0: r.x0 + d, y0: r.y0 + d, x1: r.x1 - d, y1: r.y1 - d }))
    .filter((r) => rectValid(r));
}

export function polyArea(p: Pt2[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Part of a convex polygon where h >= 0. */
function clip(poly: Pt2[], h: HalfPlane): Pt2[] {
  const out: Pt2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const dp = h.a * p.x + h.b * p.y + h.c, dq = h.a * q.x + h.b * q.y + h.c;
    if (dp >= -EPS) out.push(p);
    if ((dp > EPS && dq < -EPS) || (dp < -EPS && dq > EPS)) {
      const t = dp / (dp - dq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

/** Drop repeated and in-line corners: they would make zero-area triangles, which shade black. */
function simplify(poly: Pt2[]): Pt2[] {
  const out = poly.filter((p, i) => {
    const q = poly[(i + 1) % poly.length];
    return Math.hypot(q.x - p.x, q.y - p.y) > 1e-5;
  });
  for (let i = 0; i < out.length && out.length > 3; ) {
    const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length];
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(cross) <= 1e-6 * Math.hypot(c.x - a.x, c.y - a.y)) {
      out.splice(i, 1);
      i = Math.max(0, i - 1);
    } else i++;
  }
  return out;
}

const keep = (p: Pt2[]) => p.length >= 3 && polyArea(p) > 1e-5;

/** Convex pieces minus the convex region bounded by `hole` (an intersection of half-planes). */
function subtract(pieces: Pt2[][], hole: HalfPlane[]): Pt2[][] {
  const out: Pt2[][] = [];
  for (const piece of pieces) {
    let rest = piece;
    const outside: Pt2[][] = [];
    for (const h of hole) {
      const o = clip(rest, { a: -h.a, b: -h.b, c: -h.c });
      if (keep(o)) outside.push(o);
      rest = clip(rest, h);
      if (!keep(rest)) break;
    }
    if (keep(rest)) out.push(...outside);
    else out.push(piece); // no overlap: leave the piece whole
  }
  return out;
}

/** Distances from a point to the four sides of r, as linear functions of the point. */
const sideDistances = (r: PlanRect): HalfPlane[] => [
  { a: 1, b: 0, c: -r.x0 },
  { a: -1, b: 0, c: r.x1 },
  { a: 0, b: 1, c: -r.y0 },
  { a: 0, b: -1, c: r.y1 },
];
/** Plan direction pointing out through each side, matching sideDistances. */
const SIDE_OUT: Pt2[] = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }];

const diff = (p: HalfPlane, q: HalfPlane): HalfPlane => ({ a: p.a - q.a, b: p.b - q.b, c: p.c - q.c });

export interface HipFace {
  /** convex polygon in plan coordinates */
  points: Pt2[];
  /** height above the eave line at each point */
  rise: number[];
  /** plan direction the face falls towards */
  out: Pt2;
}

/**
 * Faces of a hip roof over the union of `footprint`, with `tan` rise per metre.
 * Areas inside `cut` (e.g. an upper storey's walls) are left out.
 */
export function hipFaces(footprint: PlanRect[], tan: number, cut: PlanRect[] = []): HipFace[] {
  const rects = maximalRects(footprint);
  const holes = cut.filter((r) => rectValid(r)).map((r) => sideDistances(r));
  const faces: HipFace[] = [];
  rects.forEach((r, i) => {
    const d = sideDistances(r);
    for (let s = 0; s < 4; s++) {
      let face: Pt2[] = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];
      for (let k = 0; k < 4 && face.length; k++) if (k !== s) face = clip(face, diff(d[k], d[s]));
      if (!keep(face)) continue;
      let pieces = [face];
      rects.forEach((other, j) => {
        if (j === i || !pieces.length) return;
        // region where `other` is at least as high as this face; on exact ties the lower index wins
        const region: HalfPlane[] = [];
        for (const dk of sideDistances(other)) {
          const g = diff(dk, d[s]);
          if (Math.abs(g.a) < EPS && Math.abs(g.b) < EPS && Math.abs(g.c) < 1e-5) {
            if (j > i) return; // coplanar and this face has priority
            continue;
          }
          region.push(g);
        }
        pieces = subtract(pieces, region);
      });
      for (const hole of holes) pieces = subtract(pieces, hole);
      for (const piece of pieces) {
        const p = simplify(piece);
        if (!keep(p)) continue;
        faces.push({ points: p, rise: p.map((v) => Math.max(0, (d[s].a * v.x + d[s].b * v.y + d[s].c) * tan)), out: SIDE_OUT[s] });
      }
    }
  });
  return faces;
}
