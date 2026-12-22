// Finding the rooms that walls enclose, so the Room tool can make a room from one click
// inside. Wall centrelines form a planar graph (split where walls cross or meet in a T);
// each bounded face of that graph is a candidate room outline.

import { Pt, dist, distToSeg, sub, dot, pointInPoly, boxOf, boxIntersects } from './geom';

type Seg = { a: Pt; b: Pt };

/** Points closer than this (mm) are the same corner. */
const TOL = 1;

/** Outlines of all areas fully enclosed by the given wall centrelines (polygons, corners only). */
export function enclosedAreas(walls: Seg[]): Pt[][] {
  const segs = walls.filter((s) => dist(s.a, s.b) > TOL);
  // 1. Where each segment is split: its ends, crossings and T-junctions.
  const cuts: number[][] = segs.map(() => [0, 1]);
  const boxes = segs.map((s) => boxOf([s.a, s.b]));
  for (let i = 0; i < segs.length; i++) {
    const bi = boxes[i];
    const reach = { x0: bi.x0 - TOL, y0: bi.y0 - TOL, x1: bi.x1 + TOL, y1: bi.y1 + TOL };
    for (let j = i + 1; j < segs.length; j++) {
      if (!boxIntersects(reach, boxes[j])) continue; // too far apart to meet
      const x = crossing(segs[i], segs[j]);
      if (x) { cuts[i].push(x[0]); cuts[j].push(x[1]); }
      // A T: an end of one lying on the other (also catches nearly-touching ends).
      for (const [p, q, k] of [[i, j, j], [j, i, i]] as const) {
        for (const e of [segs[p].a, segs[p].b]) {
          if (distToSeg(e, segs[q].a, segs[q].b) < TOL) cuts[k].push(param(e, segs[q]));
        }
      }
    }
  }
  // 2. Vertices (merged within TOL) and edges between consecutive cuts.
  const verts: Pt[] = [];
  const cells = new Map<string, number[]>(); // vertices by TOL-sized square
  const vid = (p: Pt) => {
    const cx = Math.floor(p.x / TOL), cy = Math.floor(p.y / TOL);
    let i = Infinity;
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) {
      for (const k of cells.get(`${x},${y}`) ?? []) if (k < i && dist(verts[k], p) < TOL) i = k;
    }
    if (i < Infinity) return i;
    i = verts.length;
    verts.push(p);
    const key = `${cx},${cy}`, cell = cells.get(key);
    if (cell) cell.push(i); else cells.set(key, [i]);
    return i;
  };
  const adj = new Map<number, Set<number>>();
  const link = (u: number, v: number) => {
    if (u === v) return;
    if (!adj.has(u)) adj.set(u, new Set());
    if (!adj.has(v)) adj.set(v, new Set());
    adj.get(u)!.add(v);
    adj.get(v)!.add(u);
  };
  segs.forEach((s, i) => {
    const ts = [...new Set(cuts[i].map((t) => Math.min(1, Math.max(0, t))))].sort((x, y) => x - y);
    let prev = -1;
    for (const t of ts) {
      const id = vid({ x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t });
      if (prev >= 0) link(prev, id);
      prev = id;
    }
  });
  // 3. Drop dead ends (a wall stub doesn't change which area a point is in).
  let pruned = true;
  while (pruned) {
    pruned = false;
    for (const [v, ns] of adj) {
      if (ns.size > 1) continue;
      for (const n of ns) adj.get(n)?.delete(v);
      adj.delete(v);
      pruned = true;
    }
  }
  // 4. Trace faces: from each directed edge, keep taking the sharpest left turn.
  const order = new Map<number, number[]>();
  for (const [v, ns] of adj) {
    const p = verts[v];
    order.set(v, [...ns].sort((m, n) => Math.atan2(verts[m].y - p.y, verts[m].x - p.x) - Math.atan2(verts[n].y - p.y, verts[n].x - p.x)));
  }
  const used = new Set<string>();
  const faces: Pt[][] = [];
  for (const [u0, ns] of order) {
    for (const v0 of ns) {
      if (used.has(`${u0},${v0}`)) continue;
      const loop: number[] = [];
      let u = u0, v = v0;
      for (let guard = 0; guard < 10000 && !used.has(`${u},${v}`); guard++) {
        used.add(`${u},${v}`);
        loop.push(u);
        const around = order.get(v)!;
        const i = around.indexOf(u);
        const w = around[(i - 1 + around.length) % around.length];
        u = v; v = w;
      }
      const poly = simplify(loop.map((i) => verts[i]));
      // Bounded faces wind one way (positive area); the outside of each wall group the other.
      if (poly.length >= 3 && signedArea(poly) > 1) faces.push(poly);
    }
  }
  return faces;
}

/** The smallest enclosed area containing p, if any. */
export function areaAt(faces: Pt[][], p: Pt): Pt[] | null {
  let best: Pt[] | null = null, bestA = Infinity;
  for (const f of faces) {
    if (!pointInPoly(p, f)) continue;
    const a = signedArea(f);
    if (a < bestA) { bestA = a; best = f; }
  }
  return best;
}

/** Shoelace area; positive when the corners run counter-clockwise in these coordinates. */
export function signedArea(pts: Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function param(p: Pt, s: Seg): number {
  const ab = sub(s.b, s.a);
  return dot(sub(p, s.a), ab) / dot(ab, ab);
}

/** Proper crossing of two segments (not at either one's ends), as parameters along each. */
function crossing(s: Seg, t: Seg): [number, number] | null {
  const r = sub(s.b, s.a), q = sub(t.b, t.a);
  const den = r.x * q.y - r.y * q.x;
  if (Math.abs(den) < 1e-9) return null;
  const d = sub(t.a, s.a);
  const u = (d.x * q.y - d.y * q.x) / den;
  const v = (d.x * r.y - d.y * r.x) / den;
  const eu = TOL / Math.hypot(r.x, r.y), ev = TOL / Math.hypot(q.x, q.y);
  return u > eu && u < 1 - eu && v > ev && v < 1 - ev ? [u, v] : null;
}

/** Drop corners where the outline runs straight on (wall joints along a straight run). */
function simplify(pts: Pt[]): Pt[] {
  const out = pts.slice();
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length], b = out[i], c = out[(i + 1) % out.length];
      const ab = sub(b, a), bc = sub(c, b);
      const cross = ab.x * bc.y - ab.y * bc.x;
      if (Math.abs(cross) <= 1e-6 * Math.hypot(ab.x, ab.y) * Math.hypot(bc.x, bc.y) && dot(ab, bc) > 0) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}
