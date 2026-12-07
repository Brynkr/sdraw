/**
 * Roof evidence from the drawings.
 *
 * - Eave outline: floor plans exported from CAD draw the roof edge around the walls as three thin
 *   lines of one weight: a close pair (fascia) and a third a little further in (gutter / soffit).
 * - Roof type and pitch: "hip" labels and a "22.5° pitch" note, usually on the roof plan or elevations.
 */
import { maximalRects } from '../../core/hip';
import type { PlanRect } from '../../core/model';
import type { PagePrims, Rect, TextItem } from './types';

/* all distances in metres */
const MIN_EDGE = 0.6;
const PAIR_GAP: [number, number] = [0.004, 0.018];
const THIRD_GAP: [number, number] = [0.08, 0.18];
const OVERHANG: [number, number] = [0.15, 1.3];
const MAX_NOTCH = 1.6;
const SNAP = 0.04;

interface Line { c: number; lo: number; hi: number; lw: number }
export interface EaveEdge {
  /** horizontal on the page */
  h: boolean;
  /** position of the outer line, and its extent */
  c: number;
  lo: number;
  hi: number;
  /** +1 when the inside of the roof is towards larger coordinates */
  inward: 1 | -1;
}

const overlap = (a: Line, b: Line) => Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);

/** The triple-line eave edges on a page, in page points. */
export function findEaveEdges(prims: PagePrims, mpp: number): EaveEdge[] {
  const pt = (m: number) => m / mpp;
  const out: EaveEdge[] = [];
  for (const h of [true, false]) {
    const lines: Line[] = [];
    for (const s of prims.segs) {
      const du = h ? s.b.x - s.a.x : s.b.y - s.a.y, dv = h ? s.b.y - s.a.y : s.b.x - s.a.x;
      if (s.dashed || Math.abs(dv) > 0.05 || Math.abs(du) < pt(MIN_EDGE)) continue;
      const u0 = h ? s.a.x : s.a.y;
      lines.push({ c: h ? s.a.y : s.a.x, lo: Math.min(u0, u0 + du), hi: Math.max(u0, u0 + du), lw: s.lw });
    }
    lines.sort((a, b) => a.c - b.c);
    for (let i = 0; i < lines.length; i++) {
      const p = lines[i];
      for (let j = i + 1; j < lines.length && lines[j].c - p.c <= pt(PAIR_GAP[1]); j++) {
        const q = lines[j];
        const len = Math.max(p.hi - p.lo, q.hi - q.lo);
        if (q.c - p.c < pt(PAIR_GAP[0]) || Math.abs(p.lw - q.lw) > 0.05 || overlap(p, q) < 0.9 * len) continue;
        const mid = (p.c + q.c) / 2;
        for (const t of lines) {
          const gap = Math.abs(t.c - mid);
          if (gap < pt(THIRD_GAP[0]) || gap > pt(THIRD_GAP[1]) || Math.abs(t.lw - p.lw) > 0.05) continue;
          // the inner line is shortened (or lengthened) by about its offset at each mitred corner
          if (overlap(p, t) < 0.7 * len || Math.abs(t.hi - t.lo - len) > pt(0.45)) continue;
          const inward = t.c > mid ? 1 : -1;
          const outer = inward === 1 ? p : q;
          if (!out.some((e) => e.h === h && e.inward === inward && Math.abs(e.c - outer.c) < 1 && Math.abs(e.lo - outer.lo) < 1 && Math.abs(e.hi - outer.hi) < 1)) {
            out.push({ h, c: outer.c, lo: outer.lo, hi: outer.hi, inward });
          }
        }
      }
    }
  }
  return out;
}

export interface DetectedRoofOutline {
  /** plan metres, origin = top-left of the view's wall rectangle */
  rects: PlanRect[];
  overhang: number;
}

/**
 * Area under the roof of one plan view: the walls' bounding box, extended out to each eave edge
 * beyond it and notched where an eave edge steps inside it. Null unless eaves show on 3+ sides.
 */
export function detectRoofOutline(edges: EaveEdge[], wallRect: Rect, mpp: number): DetectedRoofOutline | null {
  const W = (wallRect.x1 - wallRect.x0) * mpp, H = (wallRect.y1 - wallRect.y0) * mpp;
  const strips: PlanRect[] = [], notches: PlanRect[] = [];
  const depths: number[] = [];
  const sides = new Set<string>();
  for (const e of edges) {
    const c = (e.c - (e.h ? wallRect.y0 : wallRect.x0)) * mpp;
    const lo = (e.lo - (e.h ? wallRect.x0 : wallRect.y0)) * mpp, hi = (e.hi - (e.h ? wallRect.x0 : wallRect.y0)) * mpp;
    const along = e.h ? W : H, across = e.h ? H : W;
    // must belong to this plan, not a neighbouring one
    if (lo < -OVERHANG[1] - 0.2 || hi > along + OVERHANG[1] + 0.2 || Math.min(hi, along) - Math.max(lo, 0) < -OVERHANG[1]) continue;
    const side = e.inward === 1 ? 0 : across;
    const beyond = (side - c) * e.inward; // > 0 outside the walls, < 0 inside
    const rect = (v0: number, v1: number): PlanRect => (e.h ? { x0: lo, x1: hi, y0: v0, y1: v1 } : { x0: v0, x1: v1, y0: lo, y1: hi });
    if (beyond >= OVERHANG[0] && beyond <= OVERHANG[1]) {
      strips.push(rect(Math.min(c, side), Math.max(c, side)));
      depths.push(beyond);
      sides.add(`${e.h}${e.inward}`);
    } else if (beyond < -0.05 && beyond >= -MAX_NOTCH) {
      notches.push(rect(Math.min(c, side), Math.max(c, side)));
    }
  }
  if (sides.size < 3) return null;
  depths.sort((a, b) => a - b);
  const overhang = depths[Math.floor(depths.length / 2)];

  const core: PlanRect = { x0: 0, y0: 0, x1: W, y1: H };
  const all = [core, ...strips, ...notches];
  const snapper = (vals: number[]) => {
    const s = [...vals].sort((a, b) => a - b);
    const keys: number[] = [];
    for (const v of s) if (!keys.length || v - keys[keys.length - 1] > SNAP) keys.push(v);
    return (v: number) => keys.reduce((best, k) => (Math.abs(k - v) < Math.abs(best - v) ? k : best), keys[0]);
  };
  const sx = snapper(all.flatMap((r) => [r.x0, r.x1])), sy = snapper(all.flatMap((r) => [r.y0, r.y1]));
  for (const r of all) { r.x0 = sx(r.x0); r.x1 = sx(r.x1); r.y0 = sy(r.y0); r.y1 = sy(r.y1); }

  const uniq = (v: number[]) => [...new Set(v)].sort((a, b) => a - b);
  const xs = uniq(all.flatMap((r) => [r.x0, r.x1])), ys = uniq(all.flatMap((r) => [r.y0, r.y1]));
  const inside = (r: PlanRect, x: number, y: number) => x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1;
  const cells: PlanRect[] = [];
  for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < ys.length; j++) {
    const x = (xs[i] + xs[i + 1]) / 2, y = (ys[j] + ys[j + 1]) / 2;
    if (strips.some((r) => inside(r, x, y)) || (inside(core, x, y) && !notches.some((r) => inside(r, x, y)))) {
      cells.push({ x0: xs[i], x1: xs[i + 1], y0: ys[j], y1: ys[j + 1] });
    }
  }
  const rects = maximalRects(cells);
  return rects.length ? { rects, overhang } : null;
}

export interface RoofNotes {
  /** number of "hip" labels in the set */
  hipLabels: number;
  /** pitch quoted on the drawings, degrees */
  pitches: number[];
}

export function readRoofNotes(texts: TextItem[]): RoofNotes {
  const hipLabels = texts.filter((t) => /^hips?$/i.test(t.str.trim())).length;
  const all = texts.map((t) => t.str).join(' ');
  const re = /(\d{1,2}(?:\.\d{1,2})?)\s*(?:°|deg(?:rees?)?)\s*(?:roof\s*)?pitch|roof\s*pitch\s*[:=]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*(?:°|deg)/gi;
  const pitches: number[] = [];
  for (const m of all.matchAll(re)) {
    const v = Number(m[1] ?? m[2]);
    if (v >= 5 && v <= 60) pitches.push(v);
  }
  return { hipLabels, pitches };
}

/** Roof type and pitch for the whole set: hip when it is labelled, pitch = the most quoted value. */
export function summariseRoof(notes: RoofNotes[]): { hip: boolean; pitchDeg: number | null } {
  const counts = new Map<number, number>();
  for (const n of notes) for (const p of n.pitches) counts.set(p, (counts.get(p) ?? 0) + 1);
  const pitchDeg = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { hip: notes.reduce((s, n) => s + n.hipLabels, 0) >= 2, pitchDeg };
}
