import type { Pt } from './types';

/** Minimal wall footprint in metres used for alignment. */
export interface FootWall { a: Pt; b: Pt; t: number; exterior: boolean }
export interface Footprint { walls: FootWall[] }

export interface OrderItem { rank: number | null; x: number; y: number }

/**
 * Order plan views bottom -> top. Views whose title names a floor are ranked by it (ground, first, second...);
 * if no title is usable (or ranks collide) fall back to reading order: left to right, then top to bottom.
 */
export function orderViews<T extends OrderItem>(items: T[]): T[] {
  const ranks = items.map((i) => i.rank);
  const allRanked = ranks.every((r) => r !== null);
  const distinct = new Set(ranks).size === ranks.length;
  const byReading = (a: T, b: T) => (Math.abs(a.x - b.x) > 40 ? a.x - b.x : a.y - b.y);
  if (allRanked && distinct) return [...items].sort((a, b) => (a.rank as number) - (b.rank as number));
  // mixed: ranked views keep their relative order, unranked ones are inserted by reading order after the ranked ones
  const ranked = items.filter((i) => i.rank !== null).sort((a, b) => (a.rank as number) - (b.rank as number) || byReading(a, b));
  const rest = items.filter((i) => i.rank === null).sort(byReading);
  return [...ranked, ...rest];
}

interface Raster { cells: Int32Array; w: number; h: number; x0: number; y0: number; step: number }

function rasterise(fp: Footprint, step: number, pad: number, bounds: { x0: number; y0: number; x1: number; y1: number }): Raster {
  const x0 = bounds.x0 - pad, y0 = bounds.y0 - pad;
  const w = Math.ceil((bounds.x1 - bounds.x0 + 2 * pad) / step) + 1, h = Math.ceil((bounds.y1 - bounds.y0 + 2 * pad) / step) + 1;
  const cells = new Int32Array(w * h);
  for (const wl of fp.walls) {
    const L = Math.hypot(wl.b.x - wl.a.x, wl.b.y - wl.a.y) || 1e-6;
    const n = Math.max(1, Math.ceil(L / (step * 0.5)));
    const dx = (wl.b.x - wl.a.x) / L, dy = (wl.b.y - wl.a.y) / L;
    const weight = wl.exterior ? 3 : 1;
    const rad = Math.max(0, Math.round(wl.t / 2 / step));
    for (let k = 0; k <= n; k++) {
      const px = wl.a.x + dx * (L * k) / n, py = wl.a.y + dy * (L * k) / n;
      const ci = Math.round((px - x0) / step), cj = Math.round((py - y0) / step);
      for (let j = -rad; j <= rad; j++) for (let i = -rad; i <= rad; i++) {
        const ii = ci + i, jj = cj + j;
        if (ii >= 0 && jj >= 0 && ii < w && jj < h) cells[jj * w + ii] = Math.max(cells[jj * w + ii], weight);
      }
    }
  }
  return { cells, w, h, x0, y0, step };
}

export function footprintBounds(fp: Footprint) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const w of fp.walls) for (const p of [w.a, w.b]) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0, y0, x1, y1 };
}

export interface Alignment { dx: number; dy: number; score: number }

/**
 * Find the translation of `above` that best lays its walls over the walls of `below`
 * (exterior walls count triple). Candidates: edge/centre alignments of the bounding boxes,
 * then a small hill-climb. Both footprints are in metres in their own local frames.
 */
export function alignFootprints(below: Footprint, above: Footprint): Alignment {
  const step = 0.05;
  const bb = footprintBounds(below), ub = footprintBounds(above);
  const range = { x0: Math.min(bb.x0, ub.x0 - 40), y0: Math.min(bb.y0, ub.y0 - 40), x1: Math.max(bb.x1, ub.x1 + 40), y1: Math.max(bb.y1, ub.y1 + 40) };
  void range;
  const ras = rasterise(below, step, 1.0, bb);
  // blur the lower raster by one cell so near-misses score
  const blurred = new Int32Array(ras.cells.length);
  for (let j = 0; j < ras.h; j++) for (let i = 0; i < ras.w; i++) {
    let m = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      if (ii >= 0 && jj >= 0 && ii < ras.w && jj < ras.h) m = Math.max(m, ras.cells[jj * ras.w + ii]);
    }
    blurred[j * ras.w + i] = m;
  }
  // sample points of the upper walls (every half step) with weights
  const samples: { x: number; y: number; w: number }[] = [];
  for (const wl of above.walls) {
    const L = Math.hypot(wl.b.x - wl.a.x, wl.b.y - wl.a.y) || 1e-6;
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k <= n; k++) samples.push({ x: wl.a.x + ((wl.b.x - wl.a.x) * k) / n, y: wl.a.y + ((wl.b.y - wl.a.y) * k) / n, w: wl.exterior ? 3 : 1 });
  }
  const total = samples.reduce((s, p) => s + p.w, 0) || 1;
  const score = (dx: number, dy: number) => {
    let s = 0;
    for (const p of samples) {
      const i = Math.round((p.x + dx - ras.x0) / step), j = Math.round((p.y + dy - ras.y0) / step);
      if (i < 0 || j < 0 || i >= ras.w || j >= ras.h) continue;
      const v = blurred[j * ras.w + i];
      if (v) s += Math.min(v, p.w) ;
    }
    // mild preference for staying inside the lower footprint's bounding box
    const ux0 = ub.x0 + dx, uy0 = ub.y0 + dy, ux1 = ub.x1 + dx, uy1 = ub.y1 + dy;
    const ox = Math.max(0, Math.min(bb.x1, ux1) - Math.max(bb.x0, ux0)), oy = Math.max(0, Math.min(bb.y1, uy1) - Math.max(bb.y0, uy0));
    const inside = (ox * oy) / Math.max(1e-6, (ux1 - ux0) * (uy1 - uy0));
    return s / total + 0.05 * inside;
  };
  const xs = [bb.x0 - ub.x0, bb.x1 - ub.x1, (bb.x0 + bb.x1) / 2 - (ub.x0 + ub.x1) / 2];
  const ys = [bb.y0 - ub.y0, bb.y1 - ub.y1, (bb.y0 + bb.y1) / 2 - (ub.y0 + ub.y1) / 2];
  let best = { dx: xs[0], dy: ys[0], score: -1 };
  for (const dx of xs) for (const dy of ys) {
    const s = score(dx, dy);
    if (s > best.score + 1e-9) best = { dx, dy, score: s };
  }
  // hill climb on the 5 cm grid
  let improved = true, guard = 0;
  while (improved && guard++ < 200) {
    improved = false;
    for (const [sx, sy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const dx = best.dx + sx * step, dy = best.dy + sy * step;
      const s = score(dx, dy);
      if (s > best.score + 1e-9) { best = { dx, dy, score: s }; improved = true; }
    }
  }
  return { dx: Math.round(best.dx / step) * step, dy: Math.round(best.dy / step) * step, score: best.score };
}
