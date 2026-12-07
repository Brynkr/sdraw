import type { LineSeg, PagePrims, Pt, Rect } from './types';
import { DSU, cleanRing, dist, luminance, rectOf } from './util';

/** A wall in page space (points). Direction a->b runs in the positive x (or positive y when vertical) sense. */
export interface DetWall {
  a: Pt;
  b: Pt;
  /** thickness in pt */
  t: number;
  /** solid spans along a->b as [start, end] offsets (pt); gaps between them are openings */
  spans: [number, number][];
  exterior: boolean;
  src: 'fill' | 'pair' | 'thick';
}

export interface WallOptions {
  /** metres per page point */
  mpp: number;
  minThickness?: number; // m
  maxThickness?: number; // m
  /** largest opening a wall may have between two solid spans, m */
  maxGap?: number;
}

interface Piece { a: Pt; b: Pt; t: number; src: DetWall['src'] }

const EPS_AXIS = 0.06; // pt

/* ------------------------- rectilinear decomposition ------------------------ */

/** Decompose even-odd rectilinear rings into axis-aligned rectangles. Null when the rings are not rectilinear. */
export function decomposeRectilinear(rings: Pt[][]): Rect[] | null {
  const polys = rings.map((r) => cleanRing(r, 0.02)).filter((r) => r.length >= 3);
  if (!polys.length) return [];
  const xsRaw: number[] = [], ysRaw: number[] = [];
  for (const r of polys) {
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      if (Math.abs(p.x - q.x) > EPS_AXIS && Math.abs(p.y - q.y) > EPS_AXIS) return null;
      xsRaw.push(p.x); ysRaw.push(p.y);
    }
  }
  const uniq = (v: number[]) => {
    const s = [...v].sort((a, b) => a - b);
    const out: number[] = [];
    for (const x of s) if (!out.length || x - out[out.length - 1] > EPS_AXIS) out.push(x);
    return out;
  };
  const xs = uniq(xsRaw), ys = uniq(ysRaw);
  if (xs.length * ys.length > 250000) return null;
  const snap = (arr: number[], v: number) => { let b = 0, bd = Infinity; for (let i = 0; i < arr.length; i++) { const d = Math.abs(arr[i] - v); if (d < bd) { bd = d; b = i; } } return b; };
  // vertical edges in index space
  const vEdges: { xi: number; j0: number; j1: number }[] = [];
  for (const r of polys) {
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      if (Math.abs(p.x - q.x) <= EPS_AXIS && Math.abs(p.y - q.y) > EPS_AXIS) {
        const j0 = snap(ys, p.y), j1 = snap(ys, q.y);
        vEdges.push({ xi: snap(xs, p.x), j0: Math.min(j0, j1), j1: Math.max(j0, j1) });
      }
    }
  }
  const W = xs.length - 1, H = ys.length - 1;
  if (W < 1 || H < 1) return [];
  const inside: boolean[][] = [];
  for (let j = 0; j < H; j++) {
    const row: boolean[] = new Array(W).fill(false);
    // parity from left to right across vertical edges that span row j
    const cross = vEdges.filter((e) => e.j0 <= j && e.j1 > j).map((e) => e.xi).sort((a, b) => a - b);
    for (let k = 0; k + 1 < cross.length; k += 2) for (let i = cross[k]; i < cross[k + 1]; i++) row[i] = true;
    inside.push(row);
  }
  // row runs, then merge identical x-extents vertically
  const open = new Map<string, Rect>();
  const out: Rect[] = [];
  for (let j = 0; j < H; j++) {
    const seen = new Set<string>();
    let i = 0;
    while (i < W) {
      if (!inside[j][i]) { i++; continue; }
      let i1 = i;
      while (i1 + 1 < W && inside[j][i1 + 1]) i1++;
      const key = `${i}-${i1}`;
      seen.add(key);
      const ex = open.get(key);
      if (ex) ex.y1 = ys[j + 1];
      else open.set(key, { x0: xs[i], x1: xs[i1 + 1], y0: ys[j], y1: ys[j + 1] });
      i = i1 + 1;
    }
    for (const [k, r] of [...open]) if (!seen.has(k)) { out.push(r); open.delete(k); }
  }
  out.push(...open.values());
  return out;
}

function rectToPiece(r: Rect, src: Piece['src']): Piece {
  const w = r.x1 - r.x0, h = r.y1 - r.y0;
  const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
  return w >= h
    ? { a: { x: r.x0, y: cy }, b: { x: r.x1, y: cy }, t: h, src }
    : { a: { x: cx, y: r.y0 }, b: { x: cx, y: r.y1 }, t: w, src };
}

/** Oriented rectangle from a 4-point ring, or null if it is not rectangular. */
function quadToPiece(ring: Pt[], src: Piece['src']): Piece | null {
  if (ring.length !== 4) return null;
  const e = [0, 1, 2, 3].map((i) => ({ x: ring[(i + 1) % 4].x - ring[i].x, y: ring[(i + 1) % 4].y - ring[i].y }));
  const dot = (u: Pt, v: Pt) => u.x * v.x + u.y * v.y;
  const len = e.map((v) => Math.hypot(v.x, v.y));
  if (len.some((l) => l < 1e-6)) return null;
  for (let i = 0; i < 4; i++) if (Math.abs(dot(e[i], e[(i + 1) % 4])) / (len[i] * len[(i + 1) % 4]) > 0.05) return null;
  if (Math.abs(len[0] - len[2]) > 0.05 * Math.max(len[0], len[2]) + 0.05 || Math.abs(len[1] - len[3]) > 0.05 * Math.max(len[1], len[3]) + 0.05) return null;
  // long axis
  const long = len[0] >= len[1] ? 0 : 1;
  const t = (len[1 - long] + len[(3 - long) % 4 === long ? 1 - long : 3 - long]) / 2;
  const L = (len[long] + len[long + 2]) / 2;
  void L;
  const c = ring.reduce((s, p) => ({ x: s.x + p.x / 4, y: s.y + p.y / 4 }), { x: 0, y: 0 });
  const d = { x: e[long].x / len[long], y: e[long].y / len[long] };
  const half = (len[long] + len[long + 2]) / 4;
  return { a: { x: c.x - d.x * half, y: c.y - d.y * half }, b: { x: c.x + d.x * half, y: c.y + d.y * half }, t, src };
}

/* ------------------------------ piece sources ------------------------------ */

function fillPieces(prims: PagePrims, mpp: number, tMin: number, tMax: number): Piece[] {
  const byPath = new Map<number, typeof prims.fills>();
  for (const f of prims.fills) {
    if (f.alpha < 0.5 || f.color === null) continue;
    const lum = luminance(f.color);
    if (lum > 0.93) continue; // white / paper-coloured occluders
    const g = byPath.get(f.pathId);
    if (g) g.push(f); else byPath.set(f.pathId, [f]);
  }
  const out: Piece[] = [];
  const accept = (p: Piece) => {
    const L = dist(p.a, p.b) * mpp, t = p.t * mpp;
    if (t < tMin || t > tMax) return;
    if (L < 0.25 || L < 1.3 * t) return;
    out.push(p);
  };
  for (const group of byPath.values()) {
    const rings = group.map((f) => f.pts);
    const rects = decomposeRectilinear(rings);
    if (rects) {
      for (const r of rects) accept(rectToPiece(r, 'fill'));
    } else if (group.length === 1) {
      const q = quadToPiece(cleanRing(group[0].pts, 0.02), 'fill');
      if (q) accept(q);
    }
  }
  return out;
}

const isDarkLine = (s: LineSeg) => luminance(s.color) < 0.6;

interface NSeg { d: Pt; n: Pt; ang: number; c: number; s0: number; s1: number; seg: LineSeg }

function normSeg(seg: LineSeg, ref?: { ang: number }): NSeg {
  let { a, b } = seg;
  let dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  let ang = Math.atan2(dy, dx);
  // fold into [-pi/2, pi/2)
  if (ang >= Math.PI / 2 - 1e-9) ang -= Math.PI;
  if (ang < -Math.PI / 2 - 1e-9) ang += Math.PI;
  if (ref) ang = ref.ang;
  const d = { x: Math.cos(ang), y: Math.sin(ang) };
  void len; void dx; void dy;
  const n = { x: -d.y, y: d.x };
  const s0v = a.x * d.x + a.y * d.y, s1v = b.x * d.x + b.y * d.y;
  const c = (a.x * n.x + a.y * n.y + b.x * n.x + b.y * n.y) / 2;
  return { d, n, ang, c, s0: Math.min(s0v, s1v), s1: Math.max(s0v, s1v), seg };
}

/** Cluster straight segments by direction (±0.7°). */
function directionClusters(segs: LineSeg[], minLenPt: number): NSeg[][] {
  const ns = segs.filter((s) => dist(s.a, s.b) >= minLenPt).map((s) => normSeg(s)).sort((p, q) => p.ang - q.ang);
  const out: NSeg[][] = [];
  let cur: NSeg[] = [];
  let start = 0;
  for (const s of ns) {
    if (!cur.length) { cur = [s]; start = s.ang; continue; }
    if (s.ang - start <= 0.012) cur.push(s);
    else { out.push(cur); cur = [s]; start = s.ang; }
  }
  if (cur.length) out.push(cur);
  // wrap-around between -pi/2 and +pi/2 (vertical lines)
  if (out.length > 1) {
    const first = out[0], last = out[out.length - 1];
    if (first[0].ang + Math.PI - last[last.length - 1].ang <= 0.012 + 1e-9) {
      const m = first.concat(last.map((q) => q));
      out.splice(out.length - 1, 1);
      out[0] = m;
    }
  }
  // renormalise each cluster on its mean direction
  return out.map((cl) => {
    let sx = 0, sy = 0;
    for (const q of cl) { const w = dist(q.seg.a, q.seg.b); sx += Math.cos(2 * q.ang) * w; sy += Math.sin(2 * q.ang) * w; }
    let ang = Math.atan2(sy, sx) / 2;
    if (ang >= Math.PI / 2 - 1e-9) ang -= Math.PI;
    return cl.map((q) => normSeg(q.seg, { ang }));
  });
}

function pairPieces(prims: PagePrims, mpp: number, tMin: number, tMax: number): Piece[] {
  const m2p = 1 / mpp;
  const lines = prims.segs.filter((s) => !s.dashed && isDarkLine(s) && s.lw * mpp <= 0.06);
  const out: Piece[] = [];
  const minOverlap = 0.3 * m2p;
  for (const cl0 of directionClusters(lines, 0.3 * m2p)) {
    // guard against pathological pages (hatching, maps): keep the longest lines only
    const cl = cl0.length > 3000 ? cl0.slice().sort((p, q) => (q.s1 - q.s0) - (p.s1 - p.s0)).slice(0, 3000) : cl0;
    cl.sort((p, q) => p.c - q.c);
    const n = cl.length;
    // distinct offsets, for ladder rejection
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const th = cl[j].c - cl[i].c;
        if (th * mpp > tMax) break;
        if (th * mpp < tMin) continue;
        const s0 = Math.max(cl[i].s0, cl[j].s0), s1 = Math.min(cl[i].s1, cl[j].s1);
        if (s1 - s0 < minOverlap) continue;
        // ladder test: regularly spaced parallel lines (stair treads, floor boards, hatching) are not walls
        const offs: number[] = [];
        for (let k = 0; k < n; k++) {
          if (cl[k].c < cl[i].c - 0.7 * m2p || cl[k].c > cl[j].c + 0.7 * m2p) continue;
          const ov = Math.min(s1, cl[k].s1) - Math.max(s0, cl[k].s0);
          if (ov < 0.6 * (s1 - s0)) continue;
          if (!offs.some((o) => Math.abs(o - cl[k].c) < 0.05 * m2p)) offs.push(cl[k].c);
        }
        offs.sort((p, q) => p - q);
        let regular = 0;
        for (let k = 1; k < offs.length; k++) { const g = (offs[k] - offs[k - 1]) * mpp; if (g >= 0.12 && g <= 0.45) regular++; }
        if (regular >= 3) continue;
        const ref = cl[i];
        const cMid = (cl[i].c + cl[j].c) / 2;
        const A = { x: ref.d.x * s0 + ref.n.x * cMid, y: ref.d.y * s0 + ref.n.y * cMid };
        const B = { x: ref.d.x * s1 + ref.n.x * cMid, y: ref.d.y * s1 + ref.n.y * cMid };
        out.push({ a: A, b: B, t: th, src: 'pair' });
      }
    }
  }
  return out;
}

function thickPieces(prims: PagePrims, mpp: number, tMax: number): Piece[] {
  const out: Piece[] = [];
  for (const s of prims.segs) {
    if (s.dashed || !isDarkLine(s)) continue;
    const t = s.lw * mpp;
    if (t < 0.07 || t > tMax) continue;
    if (dist(s.a, s.b) * mpp < 0.8) continue;
    out.push({ a: s.a, b: s.b, t: s.lw, src: 'thick' });
  }
  return out;
}

/* ---------------------------------- merge ---------------------------------- */

interface MW { d: Pt; n: Pt; ang: number; c: number; t: number; wsum: number; spans: [number, number][]; src: DetWall['src']; fillLen: number }

function pieceFrame(p: Piece) {
  let ang = Math.atan2(p.b.y - p.a.y, p.b.x - p.a.x);
  if (ang >= Math.PI / 2 - 1e-9) ang -= Math.PI;
  if (ang < -Math.PI / 2 - 1e-9) ang += Math.PI;
  return ang;
}

function mergePieces(pieces: Piece[], mpp: number, gapMerge: number): MW[] {
  const m2p = 1 / mpp;
  type P2 = { ang: number; c: number; s0: number; s1: number; t: number; src: Piece['src']; piece: Piece };
  const raw = pieces.map((p) => ({ ang: pieceFrame(p), piece: p })).sort((p, q) => p.ang - q.ang);
  const groups: typeof raw[] = [];
  for (const p of raw) {
    const g = groups[groups.length - 1];
    if (g && p.ang - g[0].ang <= 0.014) g.push(p); else groups.push([p]);
  }
  if (groups.length > 1) {
    const f = groups[0], l = groups[groups.length - 1];
    if (f[0].ang + Math.PI - l[l.length - 1].ang <= 0.014) { groups[0] = f.concat(l); groups.pop(); }
  }
  const out: MW[] = [];
  for (const gr of groups) {
    let sx = 0, sy = 0;
    for (const { ang, piece } of gr) { const w = dist(piece.a, piece.b); sx += Math.cos(2 * ang) * w; sy += Math.sin(2 * ang) * w; }
    let ang = Math.atan2(sy, sx) / 2;
    if (ang >= Math.PI / 2 - 1e-9) ang -= Math.PI;
    const d = { x: Math.cos(ang), y: Math.sin(ang) }, n = { x: -d.y, y: d.x };
    const g: P2[] = gr.map(({ piece: p }) => {
      const u = p.a.x * d.x + p.a.y * d.y, v = p.b.x * d.x + p.b.y * d.y;
      return { ang, c: ((p.a.x + p.b.x) / 2) * n.x + ((p.a.y + p.b.y) / 2) * n.y, s0: Math.min(u, v), s1: Math.max(u, v), t: p.t, src: p.src, piece: p };
    });
    g.sort((p, q) => p.c - q.c);
    const used = new Array(g.length).fill(false);
    for (let i = 0; i < g.length; i++) {
      if (used[i]) continue;
      const lane = [g[i]];
      used[i] = true;
      for (let j = i + 1; j < g.length; j++) {
        if (used[j]) continue;
        const tolC = Math.max(0.35 * Math.max(g[i].t, g[j].t), 0.04 * m2p);
        if (g[j].c - g[i].c > tolC) break;
        const tr = Math.abs(g[j].t - g[i].t) / Math.max(g[j].t, g[i].t);
        if (tr > 0.4) continue;
        lane.push(g[j]); used[j] = true;
      }
      const fills = lane.filter((p) => p.src === 'fill');
      const base = fills.length ? fills : lane;
      let wsum = 0, cSum = 0, tSum = 0;
      for (const p of base) { const w = p.s1 - p.s0; wsum += w; cSum += p.c * w; tSum += p.t * w; }
      const spans = lane.map((p) => [p.s0, p.s1] as [number, number]).sort((p, q) => p[0] - q[0]);
      const merged: [number, number][] = [];
      for (const s of spans) {
        const last = merged[merged.length - 1];
        if (last && s[0] - last[1] <= gapMerge * m2p) last[1] = Math.max(last[1], s[1]);
        else merged.push([s[0], s[1]]);
      }
      out.push({ d, n, ang, c: cSum / wsum, t: tSum / wsum, wsum, spans: merged, src: fills.length ? 'fill' : lane[0].src, fillLen: 0 });
    }
  }
  return out;
}

function toDetWall(m: MW): DetWall {
  const s0 = m.spans[0][0], s1 = m.spans[m.spans.length - 1][1];
  const base = (s: number): Pt => ({ x: m.d.x * s + m.n.x * m.c, y: m.d.y * s + m.n.y * m.c });
  return {
    a: base(s0), b: base(s1), t: m.t,
    spans: m.spans.map(([p, q]) => [p - s0, q - s0] as [number, number]),
    exterior: false, src: m.src,
  };
}

/* ----------------------------- snapping/junctions ---------------------------- */

const wdir = (w: DetWall) => { const L = dist(w.a, w.b) || 1; return { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L }; };
export const wallLen = (w: DetWall) => dist(w.a, w.b);

function setEnd(w: DetWall, which: 'a' | 'b', X: Pt) {
  const d = wdir(w);
  if (which === 'a') {
    const shift = (X.x - w.a.x) * d.x + (X.y - w.a.y) * d.y; // positive = moved inward
    w.a = X;
    w.spans = w.spans.map(([p, q]) => [p - shift, q - shift] as [number, number]);
    // clip / extend first span
    w.spans[0][0] = 0;
    w.spans = w.spans.filter(([p, q]) => q > 1e-6 || p > 1e-6).map(([p, q]) => [Math.max(0, p), q] as [number, number]);
    if (!w.spans.length) w.spans = [[0, 0]];
  } else {
    const L = wallLen(w);
    const shift = (X.x - w.b.x) * d.x + (X.y - w.b.y) * d.y; // positive = extended
    w.b = X;
    const newL = L + shift;
    w.spans[w.spans.length - 1][1] = newL;
    w.spans = w.spans.filter(([p]) => p < newL - 1e-6 || newL <= 1e-6).map(([p, q]) => [p, Math.min(q, newL)] as [number, number]);
    if (!w.spans.length) w.spans = [[0, newL]];
  }
}

/** Extend/trim wall ends so they meet the centre-lines of walls they abut (L, T and X junctions). */
export function snapJunctions(walls: DetWall[], mpp: number) {
  const m2p = 1 / mpp;
  const tolS = 0.07 * m2p;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < walls.length; i++) {
      const W = walls[i];
      for (const which of ['a', 'b'] as const) {
        const E = which === 'a' ? W.a : W.b;
        const d = wdir(W);
        let best: { X: Pt; dd: number } | null = null;
        for (let j = 0; j < walls.length; j++) {
          if (j === i) continue;
          const T = walls[j];
          const e = wdir(T);
          const cross = d.x * e.y - d.y * e.x;
          if (Math.abs(cross) < 0.5) continue; // nearly parallel
          // intersection of lines E + s d and T.a + u e
          const rx = T.a.x - E.x, ry = T.a.y - E.y;
          const s = (rx * e.y - ry * e.x) / cross;
          const u = (rx * d.y - ry * d.x) / cross;
          const X = { x: E.x + d.x * s, y: E.y + d.y * s };
          const reach = (T.t / 2) / Math.abs(cross) + tolS;
          if (Math.abs(s) > reach) continue;
          const LT = wallLen(T);
          const margin = (W.t / 2) / Math.abs(cross) + 0.06 * m2p;
          if (u < -margin || u > LT + margin) continue;
          if (!best || Math.abs(s) < best.dd) best = { X, dd: Math.abs(s) };
        }
        if (best && best.dd > 1e-6) setEnd(W, which, best.X);
      }
    }
  }
}

/** Merge walls that became collinear/touching after snapping (e.g. a wall interrupted by a crossing wall). */
function remergeCollinear(walls: DetWall[], mpp: number): DetWall[] {
  const m2p = 1 / mpp;
  const used = new Array(walls.length).fill(false);
  const out: DetWall[] = [];
  for (let i = 0; i < walls.length; i++) {
    if (used[i]) continue;
    let w = walls[i];
    used[i] = true;
    let changed = true;
    while (changed) {
      changed = false;
      for (let j = 0; j < walls.length; j++) {
        if (used[j]) continue;
        const o = walls[j];
        const d = wdir(w), e = wdir(o);
        if (Math.abs(d.x * e.y - d.y * e.x) > 0.02) continue;
        const nx = -d.y, ny = d.x;
        const off = (o.a.x - w.a.x) * nx + (o.a.y - w.a.y) * ny;
        if (Math.abs(off) > Math.max(0.35 * Math.max(w.t, o.t), 0.04 * m2p)) continue;
        if (Math.abs(w.t - o.t) / Math.max(w.t, o.t) > 0.4) continue;
        const oa = (o.a.x - w.a.x) * d.x + (o.a.y - w.a.y) * d.y, ob = (o.b.x - w.a.x) * d.x + (o.b.y - w.a.y) * d.y;
        const lo = Math.min(oa, ob), hi = Math.max(oa, ob);
        const L = wallLen(w);
        if (lo > L + 0.06 * m2p || hi < -0.06 * m2p) continue; // not touching
        // merge: spans in w's frame
        const spans: [number, number][] = [...w.spans, ...o.spans.map(([p, q]) => (oa <= ob ? [oa + p, oa + q] : [oa - q, oa - p]) as [number, number])];
        const s0 = Math.min(0, lo), s1 = Math.max(L, hi);
        const origin = { x: w.a.x + d.x * s0, y: w.a.y + d.y * s0 };
        const end = { x: w.a.x + d.x * s1, y: w.a.y + d.y * s1 };
        const sp = spans.map(([p, q]) => [p - s0, q - s0] as [number, number]).sort((p, q) => p[0] - q[0]);
        const merged: [number, number][] = [];
        for (const s of sp) { const l = merged[merged.length - 1]; if (l && s[0] - l[1] <= 0.35 * m2p) l[1] = Math.max(l[1], s[1]); else merged.push([s[0], s[1]]); }
        const wl = wallLen(w), ol = wallLen(o);
        w = { a: origin, b: end, t: (w.t * wl + o.t * ol) / (wl + ol), spans: merged, exterior: false, src: w.src === 'fill' || o.src === 'fill' ? 'fill' : w.src };
        used[j] = true;
        changed = true;
      }
    }
    out.push(w);
  }
  return out;
}

/* ---------------------------- cladding expansion ---------------------------- */

/**
 * Exterior walls are often drawn as a filled band plus one or two thin cladding lines just outside it.
 * Include those lines in the wall thickness so the 3D wall matches the drawn outer face.
 */
export function expandCladding(walls: DetWall[], prims: PagePrims, mpp: number) {
  const m2p = 1 / mpp;
  const maxStep = 0.03 * m2p, maxTotal = 0.07 * m2p, minOff = 0.004 * m2p;
  const lines = prims.segs.filter((s) => !s.dashed && luminance(s.color) < 0.6 && s.lw >= 0.2 && dist(s.a, s.b) > 6);
  for (const w of walls) {
    const L = wallLen(w);
    const d = wdir(w), n = { x: -d.y, y: d.x };
    const side: Record<'p' | 'm', { off: number; u0: number; u1: number }[]> = { p: [], m: [] };
    for (const s of lines) {
      const sx = s.b.x - s.a.x, sy = s.b.y - s.a.y, sl = Math.hypot(sx, sy);
      if (Math.abs((sx * d.y - sy * d.x) / sl) > 0.02) continue;
      const off = (s.a.x - w.a.x) * n.x + (s.a.y - w.a.y) * n.y;
      const u0 = (s.a.x - w.a.x) * d.x + (s.a.y - w.a.y) * d.y, u1 = (s.b.x - w.a.x) * d.x + (s.b.y - w.a.y) * d.y;
      const lo = Math.min(u0, u1), hi = Math.max(u0, u1);
      if (hi < 0 || lo > L) continue;
      const m = Math.abs(off) - w.t / 2;
      if (m < minOff || m > maxTotal) continue;
      side[off > 0 ? 'p' : 'm'].push({ off: m, u0: Math.max(lo, 0), u1: Math.min(hi, L) });
    }
    const grow = (arr: { off: number; u0: number; u1: number }[]) => {
      // cluster by offset (±0.01 m); a lane counts when it covers >= 40% of the wall
      arr.sort((p, q) => p.off - q.off);
      const lanes: { off: number; cov: number }[] = [];
      let cur: typeof arr = [];
      const flush = () => {
        if (!cur.length) return;
        const iv = cur.map((c) => [c.u0, c.u1] as [number, number]).sort((p, q) => p[0] - q[0]);
        let cov = 0, e = -Infinity;
        for (const [a, b] of iv) { const s0 = Math.max(a, e); if (b > s0) cov += b - s0; e = Math.max(e, b); }
        lanes.push({ off: Math.max(...cur.map((c) => c.off)), cov });
        cur = [];
      };
      for (const a of arr) { if (cur.length && a.off - cur[cur.length - 1].off > 0.01 * m2p) flush(); cur.push(a); }
      flush();
      let reach = 0;
      for (const l of lanes) {
        if (l.cov < 0.4 * L) continue;
        if (l.off - reach > maxStep) break;
        reach = l.off;
      }
      return reach;
    };
    const gp = grow(side.p), gm = grow(side.m);
    if (gp > 0 || gm > 0) {
      const shift = (gp - gm) / 2;
      w.a = { x: w.a.x + n.x * shift, y: w.a.y + n.y * shift };
      w.b = { x: w.b.x + n.x * shift, y: w.b.y + n.y * shift };
      w.t += gp + gm;
    }
  }
}

/* ------------------------------ connectivity ------------------------------- */

function segSegDist(a: Pt, b: Pt, c: Pt, d: Pt): number {
  const ptSeg = (p: Pt, q: Pt, r: Pt) => {
    const dx = r.x - q.x, dy = r.y - q.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - q.x) * dx + (p.y - q.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - (q.x + dx * t), p.y - (q.y + dy * t));
  };
  // proper intersection
  const o = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return 0;
  return Math.min(ptSeg(a, c, d), ptSeg(b, c, d), ptSeg(c, a, b), ptSeg(d, a, b));
}

export function wallsTouch(a: DetWall, b: DetWall, slack: number): boolean {
  return segSegDist(a.a, a.b, b.a, b.b) <= (a.t + b.t) / 2 + slack;
}

/** Group walls into connected components (touching within `slack` pt). */
export function wallComponents(walls: DetWall[], slack: number): number[][] {
  const dsu = new DSU(walls.length);
  for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) if (wallsTouch(walls[i], walls[j], slack)) dsu.union(i, j);
  const map = new Map<number, number[]>();
  walls.forEach((_, i) => { const r = dsu.find(i); const g = map.get(r); if (g) g.push(i); else map.set(r, [i]); });
  return [...map.values()];
}

/* ---------------------------------- main ----------------------------------- */

export interface WallDetection { walls: DetWall[]; usedFills: boolean }

/**
 * Detect walls on a page. Runs on the whole page; callers cluster the result into plan views.
 * Fills (grey/black bands) are primary evidence, parallel line pairs and heavy single lines are fallbacks
 * for CAD exports that draw walls as outlines only.
 */
export function detectWalls(prims: PagePrims, opts: WallOptions): WallDetection {
  const mpp = opts.mpp;
  const tMin = opts.minThickness ?? 0.06;
  const tMax = opts.maxThickness ?? 0.45;
  const gapMerge = 0.35;
  const m2p = 1 / mpp;

  const fp = fillPieces(prims, mpp, tMin, tMax);
  let pieces = fp.slice();
  const fillLen = fp.reduce((s, p) => s + dist(p.a, p.b), 0) * mpp;
  const enoughFill = fp.length >= 8 && fillLen >= 15;
  if (!enoughFill) {
    pieces = pieces.concat(pairPieces(prims, mpp, tMin, tMax));
    pieces = pieces.concat(thickPieces(prims, mpp, tMax));
  }
  const mws = mergePieces(pieces, mpp, gapMerge);
  let walls = mws.map(toDetWall);
  expandCladding(walls, prims, mpp);
  // split walls that have implausibly large gaps (> maxGap) into separate walls
  walls = splitHugeGaps(walls, (opts.maxGap ?? 3.5) * m2p);
  snapJunctions(walls, mpp);
  walls = remergeCollinear(walls, mpp);
  snapJunctions(walls, mpp);
  walls = walls.filter((w) => wallLen(w) * mpp >= Math.max(0.25, 1.4 * w.t * mpp));
  return { walls, usedFills: enoughFill };
}

/** Currently unused by detectWalls; kept for tuning fill coverage. */
export function coveredBy(p: Piece, fills: Piece[], mpp: number): boolean {
  const L = dist(p.a, p.b);
  let covered = 0;
  const N = Math.max(4, Math.round(L / 4));
  for (let k = 0; k <= N; k++) {
    const q = { x: p.a.x + ((p.b.x - p.a.x) * k) / N, y: p.a.y + ((p.b.y - p.a.y) * k) / N };
    for (const f of fills) {
      if (pointNearPiece(q, f, 0.03 / mpp)) { covered++; break; }
    }
  }
  return covered / (N + 1) >= 0.5;
}

function pointNearPiece(q: Pt, f: Piece, slack: number): boolean {
  const dx = f.b.x - f.a.x, dy = f.b.y - f.a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? ((q.x - f.a.x) * dx + (q.y - f.a.y) * dy) / l2 : 0;
  if (t < 0 || t > 1) return false;
  const px = f.a.x + dx * t, py = f.a.y + dy * t;
  return Math.hypot(q.x - px, q.y - py) <= f.t / 2 + slack;
}

function splitHugeGaps(walls: DetWall[], maxGapPt: number): DetWall[] {
  const out: DetWall[] = [];
  for (const w of walls) {
    const groups: [number, number][][] = [[]];
    for (let i = 0; i < w.spans.length; i++) {
      if (i > 0 && w.spans[i][0] - w.spans[i - 1][1] > maxGapPt) groups.push([]);
      groups[groups.length - 1].push(w.spans[i]);
    }
    if (groups.length === 1) { out.push(w); continue; }
    const d = wdir(w);
    for (const g of groups) {
      const s0 = g[0][0];
      out.push({
        ...w,
        a: { x: w.a.x + d.x * s0, y: w.a.y + d.y * s0 },
        b: { x: w.a.x + d.x * g[g.length - 1][1], y: w.a.y + d.y * g[g.length - 1][1] },
        spans: g.map(([p, q]) => [p - s0, q - s0] as [number, number]),
      });
    }
  }
  return out;
}

export function wallsRect(ws: DetWall[]): Rect {
  const pts: Pt[] = [];
  for (const w of ws) {
    const d = wdir(w), nx = -d.y * w.t / 2, ny = d.x * w.t / 2;
    pts.push({ x: w.a.x + nx, y: w.a.y + ny }, { x: w.a.x - nx, y: w.a.y - ny }, { x: w.b.x + nx, y: w.b.y + ny }, { x: w.b.x - nx, y: w.b.y - ny });
  }
  return rectOf(pts);
}
