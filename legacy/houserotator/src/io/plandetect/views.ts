import type { Rect, TextItem } from './types';
import { VIEW_TITLE_RE } from './classify';
import { DSU, inflate, rectsGap, unionRect } from './util';
import { wallLen, type DetWall } from './walls';

export interface RawView {
  walls: DetWall[];
  /** page-space bounding box of the walls (outer faces) */
  rect: Rect;
  title: string | null;
  titleItem: TextItem | null;
}

export interface ViewOptions {
  mpp: number;
  /** walls closer than this belong to the same plan, m */
  joinDistance?: number;
  minTotalLength?: number; // m
  minWalls?: number;
  minSize?: number; // m, smaller bbox side
}

function wallRect(w: DetWall): Rect {
  const L = wallLen(w) || 1;
  const dx = (w.b.x - w.a.x) / L, dy = (w.b.y - w.a.y) / L;
  const nx = -dy * w.t / 2, ny = dx * w.t / 2;
  const xs = [w.a.x + nx, w.a.x - nx, w.b.x + nx, w.b.x - nx], ys = [w.a.y + ny, w.a.y - ny, w.b.y + ny, w.b.y - ny];
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

/** Cluster walls into separate plan views and discard clusters too small to be a house (legends, keys, swatches, symbols). */
export function clusterViews(walls: DetWall[], opts: ViewOptions): { walls: DetWall[]; rect: Rect }[] {
  const m2p = 1 / opts.mpp;
  const join = (opts.joinDistance ?? 1.0) * m2p;
  const rects = walls.map(wallRect);
  const dsu = new DSU(walls.length);
  for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) if (rectsGap(rects[i], rects[j]) <= join) dsu.union(i, j);
  const groups = new Map<number, number[]>();
  walls.forEach((_, i) => { const r = dsu.find(i); const g = groups.get(r); if (g) g.push(i); else groups.set(r, [i]); });
  const out: { walls: DetWall[]; rect: Rect }[] = [];
  for (const idx of groups.values()) {
    const ws = idx.map((i) => walls[i]);
    const rect = idx.map((i) => rects[i]).reduce(unionRect);
    const total = ws.reduce((s, w) => s + wallLen(w), 0) * opts.mpp;
    const wM = (rect.x1 - rect.x0) * opts.mpp, hM = (rect.y1 - rect.y0) * opts.mpp;
    if (ws.length < (opts.minWalls ?? 5)) continue;
    if (total < (opts.minTotalLength ?? 10)) continue;
    if (Math.min(wM, hM) < (opts.minSize ?? 2.5) || Math.max(wM, hM) < 3.5) continue;
    out.push({ walls: ws, rect });
  }
  return out;
}

/** Distance from a text box to a rectangle, with a mild penalty for titles that sit beside rather than above/below. */
function titleDistance(t: TextItem, r: Rect): number {
  const cx = (t.x0 + t.x1) / 2, cy = (t.y0 + t.y1) / 2;
  const dx = Math.max(r.x0 - cx, 0, cx - r.x1), dy = Math.max(r.y0 - cy, 0, cy - r.y1);
  return Math.hypot(dx * 1.6, dy);
}

const PLAN_TITLE_WORDS = /^(?:plan|floor\s*plan|ground\s*floor\s*plan|first\s*floor\s*plan)$/i;

/** Name each cluster from the nearest plan-view title text (e.g. "GROUND FLOOR"). Each title is used once. */
export function nameViews(clusters: { walls: DetWall[]; rect: Rect }[], texts: TextItem[], mpp: number): RawView[] {
  const m2p = 1 / mpp;
  const cands = texts.filter((t) => t.size >= 7 && Math.abs(t.angle) < 5 && VIEW_TITLE_RE.test(t.str));
  const pairs: { ci: number; ti: number; d: number }[] = [];
  clusters.forEach((c, ci) => cands.forEach((t, ti) => {
    const d = titleDistance(t, c.rect);
    if (d <= 9 * m2p) pairs.push({ ci, ti, d });
  }));
  pairs.sort((a, b) => a.d - b.d);
  const usedC = new Set<number>(), usedT = new Set<number>();
  const assign = new Map<number, TextItem>();
  for (const p of pairs) {
    if (usedC.has(p.ci) || usedT.has(p.ti)) continue;
    usedC.add(p.ci); usedT.add(p.ti);
    assign.set(p.ci, cands[p.ti]);
  }
  return clusters.map((c, ci) => {
    const item = assign.get(ci) ?? null;
    void PLAN_TITLE_WORDS; void inflate;
    return { walls: c.walls, rect: c.rect, title: item ? item.str.trim().replace(/\s+/g, ' ') : null, titleItem: item };
  });
}
