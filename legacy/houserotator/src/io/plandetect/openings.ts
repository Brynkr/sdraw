import type { CurvePath, LineSeg, PagePrims, Pt, TextItem } from './types';
import { dist } from './util';
import { wallLen, type DetWall } from './walls';

export interface DetOpening {
  wall: number;       // index into the wall list
  kind: 'door' | 'window';
  /** centre, pt along wall a->b */
  s: number;
  /** pt */
  width: number;
  /** metres, null when unknown */
  height: number | null;
  sill: number | null;
  tag?: string;
  hasSwing: boolean;
}

export interface OpeningOptions { mpp: number; minGap?: number; maxGap?: number }

interface Gap { wall: number; s0: number; s1: number; arc: boolean; lines: number; used: boolean }

export const TAG_RE = /^\s*([WD])\s*[- ]?\s*(\d{1,3}[A-Za-z]?)\s*$/;
export const SIZE_RE = /^\s*(\d{1,2},?\d{2,3})\s*[xX×]\s*(\d{1,2},?\d{2,3})\b/;
const WIDTH_LABEL_RE = /^\s*(\d{3,4})\s*$/;

const wdir = (w: DetWall) => { const L = wallLen(w) || 1; return { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L }; };
const num = (s: string) => parseInt(s.replace(/,/g, ''), 10);
const mid = (t: TextItem): Pt => ({ x: (t.x0 + t.x1) / 2, y: (t.y0 + t.y1) / 2 });

/** Fit a circle to the arc's endpoints and midpoint; returns centre, radius and sweep (deg), or null if it is not an arc. */
export function fitArc(c: CurvePath): { centre: Pt; r: number; sweep: number; start: Pt; end: Pt } | null {
  const pts = c.pts;
  if (pts.length < 4) return null;
  const A = pts[0], C = pts[pts.length - 1], B = pts[Math.floor(pts.length / 2)];
  const d = 2 * (A.x * (B.y - C.y) + B.x * (C.y - A.y) + C.x * (A.y - B.y));
  if (Math.abs(d) < 1e-6) return null;
  const a2 = A.x * A.x + A.y * A.y, b2 = B.x * B.x + B.y * B.y, c2 = C.x * C.x + C.y * C.y;
  const centre = { x: (a2 * (B.y - C.y) + b2 * (C.y - A.y) + c2 * (A.y - B.y)) / d, y: (a2 * (C.x - B.x) + b2 * (A.x - C.x) + c2 * (B.x - A.x)) / d };
  const r = dist(centre, A);
  if (r < 1) return null;
  for (const p of pts) if (Math.abs(dist(centre, p) - r) > 0.08 * r) return null;
  let sweep = 0;
  for (let i = 1; i < pts.length; i++) {
    let da = Math.atan2(pts[i].y - centre.y, pts[i].x - centre.x) - Math.atan2(pts[i - 1].y - centre.y, pts[i - 1].x - centre.x);
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    sweep += da;
  }
  return { centre, r, sweep: Math.abs((sweep * 180) / Math.PI), start: A, end: C };
}

export function parseSizeMm(s: string): [number, number] | null {
  const m = SIZE_RE.exec(s);
  if (!m) return null;
  return [num(m[1]), num(m[2])];
}

export function detectOpenings(walls: DetWall[], prims: PagePrims, opts: OpeningOptions): DetOpening[] {
  const mpp = opts.mpp, m2p = 1 / mpp;
  const minGap = (opts.minGap ?? 0.45) * m2p, maxGap = (opts.maxGap ?? 3.5) * m2p;
  const texts = prims.texts;

  /* 1. gaps between solid spans */
  const gaps: Gap[] = [];
  walls.forEach((w, wi) => {
    for (let i = 0; i + 1 < w.spans.length; i++) {
      const s0 = w.spans[i][1], s1 = w.spans[i + 1][0];
      if (s1 - s0 >= minGap && s1 - s0 <= maxGap) gaps.push({ wall: wi, s0, s1, arc: false, lines: 0, used: false });
    }
  });

  /* 2. door swing arcs */
  interface Swing { wall: number; s0: number; s1: number; r: number; centre: Pt }
  const swings: Swing[] = [];
  for (const c of prims.curves) {
    if (c.dashed) continue;
    const arc = fitArc(c);
    if (!arc) continue;
    const rm = arc.r * mpp;
    if (rm < 0.45 || rm > 1.35 || arc.sweep < 55 || arc.sweep > 125) continue;
    let best: Swing | null = null, bestD = Infinity;
    walls.forEach((w, wi) => {
      const d = wdir(w), n = { x: -d.y, y: d.x };
      const L = wallLen(w);
      const off = (arc.centre.x - w.a.x) * n.x + (arc.centre.y - w.a.y) * n.y;
      const sc = (arc.centre.x - w.a.x) * d.x + (arc.centre.y - w.a.y) * d.y;
      if (Math.abs(off) > w.t / 2 + 0.16 * m2p) return;
      if (sc < -0.1 * m2p || sc > L + 0.1 * m2p) return;
      // the closed-leaf end of the arc lies on the wall line, distance r from the hinge
      let se: number | null = null;
      for (const e of [arc.start, arc.end]) {
        const oe = (e.x - w.a.x) * n.x + (e.y - w.a.y) * n.y;
        if (Math.abs(oe) <= w.t / 2 + 0.16 * m2p) se = (e.x - w.a.x) * d.x + (e.y - w.a.y) * d.y;
      }
      if (se === null) return;
      const dd = Math.abs(off);
      if (dd < bestD) { bestD = dd; best = { wall: wi, s0: Math.min(sc, se), s1: Math.max(sc, se), r: arc.r, centre: arc.centre }; }
    });
    if (best) swings.push(best);
  }

  /* 3. thin lines inside gaps (window glazing / slider symbols) */
  const wallLines = (gap: Gap) => {
    const w = walls[gap.wall];
    const d = wdir(w), n = { x: -d.y, y: d.x };
    let count = 0;
    for (const s of prims.segs as LineSeg[]) {
      if (s.dashed) continue;
      const sx = s.b.x - s.a.x, sy = s.b.y - s.a.y, sl = Math.hypot(sx, sy);
      if (sl < 3) continue;
      if (Math.abs((sx * d.y - sy * d.x) / sl) > 0.03) continue;
      const off = (s.a.x - w.a.x) * n.x + (s.a.y - w.a.y) * n.y;
      if (Math.abs(off) > w.t / 2 + 0.03 * m2p) continue;
      const u0 = (s.a.x - w.a.x) * d.x + (s.a.y - w.a.y) * d.y, u1 = (s.b.x - w.a.x) * d.x + (s.b.y - w.a.y) * d.y;
      const ov = Math.min(Math.max(u0, u1), gap.s1) - Math.max(Math.min(u0, u1), gap.s0);
      if (ov >= 0.6 * (gap.s1 - gap.s0)) count++;
    }
    return count;
  };

  const result: DetOpening[] = [];
  const tagItems = texts.filter((t) => TAG_RE.test(t.str));
  const sizeItems = texts.filter((t) => SIZE_RE.test(t.str));
  const usedTag = new Set<TextItem>(), usedSize = new Set<TextItem>();

  /* swings -> doors (matched to gaps when overlapping) */
  const doorEntries: { wall: number; s0: number; s1: number; hasSwing: boolean; gap?: Gap; centre: Pt }[] = [];
  for (const sw of swings) {
    let match: Gap | undefined;
    for (const g of gaps) {
      if (g.wall !== sw.wall || g.used) continue;
      const ov = Math.min(g.s1, sw.s1) - Math.max(g.s0, sw.s0);
      if (ov >= 0.5 * Math.min(g.s1 - g.s0, sw.s1 - sw.s0)) { match = g; break; }
    }
    if (match) {
      match.used = true; match.arc = true;
      doorEntries.push({ wall: sw.wall, s0: match.s0, s1: match.s1, hasSwing: true, gap: match, centre: sw.centre });
    } else {
      // no break in the drawn wall: place the door where the leaf sweeps
      if (!doorEntries.some((e) => e.wall === sw.wall && Math.min(e.s1, sw.s1) - Math.max(e.s0, sw.s0) > 0.5 * (sw.s1 - sw.s0))) {
        doorEntries.push({ wall: sw.wall, s0: sw.s0, s1: sw.s1, hasSwing: true, centre: sw.centre });
      }
    }
  }
  const windowEntries: { wall: number; s0: number; s1: number; gap: Gap; asDoor: boolean }[] = [];
  const centreOf = (wi: number, s0: number, s1: number): Pt => {
    const w = walls[wi], d = wdir(w), s = (s0 + s1) / 2;
    return { x: w.a.x + d.x * s, y: w.a.y + d.y * s };
  };
  for (const g of gaps) {
    if (g.used) continue;
    g.lines = wallLines(g);
    windowEntries.push({ wall: g.wall, s0: g.s0, s1: g.s1, gap: g, asDoor: false });
  }

  /* 4. tag + size matching (global greedy by distance) */
  interface Cand { kind: 'door' | 'window'; wall: number; s0: number; s1: number; hasSwing: boolean; lines: number; centre: Pt; tag?: TextItem; size?: TextItem; wallRef: number }
  const cands: Cand[] = [];
  for (const e of doorEntries) cands.push({ kind: 'door', wall: e.wall, s0: e.s0, s1: e.s1, hasSwing: true, lines: 0, centre: centreOf(e.wall, e.s0, e.s1), wallRef: e.wall });
  for (const e of windowEntries) cands.push({ kind: 'window', wall: e.wall, s0: e.s0, s1: e.s1, hasSwing: false, lines: e.gap.lines, centre: centreOf(e.wall, e.s0, e.s1), wallRef: e.wall });

  const tagPairs: { ci: number; ti: number; d: number }[] = [];
  cands.forEach((c, ci) => tagItems.forEach((t, ti) => {
    const d = dist(c.centre, mid(t));
    if (d <= 3 * m2p) tagPairs.push({ ci, ti, d });
  }));
  tagPairs.sort((a, b) => a.d - b.d);
  const tagged = new Set<number>();
  for (const p of tagPairs) {
    if (tagged.has(p.ci) || usedTag.has(tagItems[p.ti])) continue;
    tagged.add(p.ci); usedTag.add(tagItems[p.ti]); cands[p.ci].tag = tagItems[p.ti];
  }
  // sizes: nearest to the tag, else to the centre
  const sizePairs: { ci: number; si: number; d: number }[] = [];
  cands.forEach((c, ci) => sizeItems.forEach((s, si) => {
    const ref = c.tag ? mid(c.tag) : c.centre;
    const d = dist(ref, mid(s));
    if (d <= (c.tag ? 0.9 : 2.2) * m2p) sizePairs.push({ ci, si, d });
  }));
  sizePairs.sort((a, b) => a.d - b.d);
  const sized = new Set<number>();
  for (const p of sizePairs) {
    if (sized.has(p.ci) || usedSize.has(sizeItems[p.si])) continue;
    sized.add(p.ci); usedSize.add(sizeItems[p.si]); cands[p.ci].size = sizeItems[p.si];
  }

  const widthLabels = texts.filter((t) => WIDTH_LABEL_RE.test(t.str) && num(t.str) >= 500 && num(t.str) <= 1200);

  for (const c of cands) {
    let kind = c.kind;
    const tagKind = c.tag ? (TAG_RE.exec(c.tag.str)![1].toUpperCase() === 'W' ? 'window' : 'door') : null;
    if (tagKind) kind = tagKind;
    else if (kind === 'window' && c.lines === 0) kind = 'door'; // plain gap: cased doorway
    const gapW = (c.s1 - c.s0) * mpp;
    let width = gapW;
    let height: number | null = null;
    if (c.size) {
      const sz = parseSizeMm(c.size.str)!;
      const a = sz[0] / 1000, b = sz[1] / 1000;
      // CAD notes may read "height x width" (NZ) or "width x height": pick the reading that matches the drawn gap
      const [, h1] = Math.abs(a - gapW) <= Math.abs(b - gapW) ? [a, b] : [b, a];
      height = h1;
    }
    if (kind === 'door' && c.hasSwing && !c.size) {
      // a nearby leaf-width label such as "760"
      let best: { v: number; d: number } | null = null;
      for (const t of widthLabels) {
        const d = dist(c.centre, mid(t));
        if (d <= 1.4 * m2p && (!best || d < best.d)) best = { v: num(t.str) / 1000, d };
      }
      if (best && Math.abs(best.v - gapW) <= 0.2 && gapW < 0.3 + best.v) width = Math.max(gapW, best.v);
    }
    let sill: number | null = null;
    if (kind === 'window') {
      const h = height ?? 1.2;
      height = h;
      sill = Math.max(0, Math.min(1.6, 2.1 - h));
    } else {
      height = height !== null ? Math.min(Math.max(height, 1.8), 2.7) : 2.1;
      sill = 0;
    }
    result.push({
      wall: c.wall,
      kind,
      s: (c.s0 + c.s1) / 2,
      width: width * m2p,
      height,
      sill,
      tag: c.tag?.str.trim(),
      hasSwing: c.hasSwing,
    });
  }
  return result;
}
