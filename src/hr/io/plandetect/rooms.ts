import type { Pt, Rect, TextItem } from './types';
import { dist, polygonArea } from './util';
import { isRoomWord } from './classify';
import { wallLen, type DetWall } from './walls';

export interface DetRoom {
  name: string;
  /** page-space polygon (pt), counter-clockwise on screen is NOT guaranteed; callers normalise */
  polygon: Pt[];
  /** area in m² */
  area: number;
  /** area printed on the drawing, m² */
  labelArea?: number;
  named: boolean;
}

export interface RoomOptions {
  mpp: number;
  /** cell size in metres */
  cell?: number;
  /** extra unnamed enclosed spaces at least this large (m²) become rooms; 0 disables */
  minUnnamedArea?: number;
}

const AREA_RE = /^\s*(\d{1,3}(?:\.\d{1,2})?)\s*m\s*[²2]?\s*$/i;

export interface RoomLabel { name: string; at: Pt; area?: number }

/** Find room labels (a room word, optionally followed by an area such as "9.60 m²"). */
export function findRoomLabels(texts: TextItem[], rect: Rect, mpp: number): RoomLabel[] {
  const m2p = 1 / mpp;
  const inside = (t: TextItem) => (t.x0 + t.x1) / 2 >= rect.x0 && (t.x0 + t.x1) / 2 <= rect.x1 && (t.y0 + t.y1) / 2 >= rect.y0 && (t.y0 + t.y1) / 2 <= rect.y1;
  const items = texts.filter(inside);
  const areas = items.filter((t) => AREA_RE.test(t.str));
  const labels: RoomLabel[] = [];
  const usedAreas = new Set<TextItem>();
  for (const t of items) {
    const s = t.str.trim();
    if (!isRoomWord(s) || s.length > 30 || Math.abs(t.angle) > 5) continue;
    const cx = (t.x0 + t.x1) / 2, cy = (t.y0 + t.y1) / 2;
    let area: TextItem | undefined, bd = Infinity;
    for (const a of areas) {
      const ax = (a.x0 + a.x1) / 2, ay = (a.y0 + a.y1) / 2;
      const dy = ay - cy;
      if (dy < 0 || dy > 2.2 * Math.max(t.size, a.size) + 4 || Math.abs(ax - cx) > 1.0 * m2p + 10) continue;
      const d = Math.hypot(ax - cx, dy);
      if (d < bd) { bd = d; area = a; }
    }
    if (area) usedAreas.add(area);
    const lab: RoomLabel = { name: s, at: { x: cx, y: area ? (cy + (area.y0 + area.y1) / 2) / 2 : cy } };
    if (area) lab.area = parseFloat(AREA_RE.exec(area.str)![1]);
    labels.push(lab);
  }
  // an area with no room word above but a plain text label there: use the label (e.g. "Study")
  for (const a of areas) {
    if (usedAreas.has(a)) continue;
    const ax = (a.x0 + a.x1) / 2, ay = (a.y0 + a.y1) / 2;
    let best: TextItem | undefined, bd = Infinity;
    for (const t of items) {
      if (t === a || AREA_RE.test(t.str) || /^[\d.,\s]+$/.test(t.str) || Math.abs(t.angle) > 5) continue;
      if (!/[A-Za-z]{3}/.test(t.str) || t.str.length > 28) continue;
      const cy = (t.y0 + t.y1) / 2, cx = (t.x0 + t.x1) / 2;
      const dy = ay - cy;
      if (dy < 0 || dy > 2.2 * t.size + 4 || Math.abs(ax - cx) > 0.9 * m2p + 10) continue;
      const d = Math.hypot(ax - cx, dy);
      if (d < bd) { bd = d; best = t; }
    }
    if (best && !labels.some((l) => l.name === best!.str.trim() && dist(l.at, { x: (best!.x0 + best!.x1) / 2, y: (best!.y0 + best!.y1) / 2 }) < 5)) {
      labels.push({ name: best.str.trim(), at: { x: (best.x0 + best.x1) / 2, y: (ay + (best.y0 + best.y1) / 2) / 2 }, area: parseFloat(AREA_RE.exec(a.str)![1]) });
    }
  }
  return labels;
}

export interface Grid {
  x0: number; y0: number; cellPt: number; w: number; h: number;
  wall: Uint8Array;
  /** 1 = outside the building (connected to the grid border) */
  outside: Uint8Array;
  /** component id of each enclosed free cell (0 = none) */
  comp: Int32Array;
  compCount: number;
}

function fillQuad(grid: Uint8Array, w: number, h: number, x0: number, y0: number, cell: number, q: Pt[]) {
  let minY = Infinity, maxY = -Infinity;
  for (const p of q) { minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const j0 = Math.max(0, Math.floor((minY - y0) / cell)), j1 = Math.min(h - 1, Math.ceil((maxY - y0) / cell));
  for (let j = j0; j <= j1; j++) {
    const yc = y0 + (j + 0.5) * cell;
    const xs: number[] = [];
    for (let i = 0; i < q.length; i++) {
      const p = q[i], r = q[(i + 1) % q.length];
      if ((p.y <= yc && r.y > yc) || (r.y <= yc && p.y > yc)) xs.push(p.x + ((yc - p.y) / (r.y - p.y)) * (r.x - p.x));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.round((xs[k] - x0) / cell - 0.5)), i1 = Math.min(w - 1, Math.round((xs[k + 1] - x0) / cell - 0.5));
      for (let i = i0; i <= i1; i++) grid[j * w + i] = 1;
    }
  }
}

/** Rasterise walls (full length, openings closed) and label enclosed regions. */
export function buildGrid(walls: DetWall[], rect: Rect, opts: RoomOptions, closeGaps = true): Grid {
  const m2p = 1 / opts.mpp;
  const cellPt = (opts.cell ?? 0.05) * m2p;
  const margin = 0.6 * m2p;
  const x0 = rect.x0 - margin, y0 = rect.y0 - margin;
  const w = Math.max(2, Math.ceil((rect.x1 - rect.x0 + 2 * margin) / cellPt)), h = Math.max(2, Math.ceil((rect.y1 - rect.y0 + 2 * margin) / cellPt));
  const wall = new Uint8Array(w * h);
  const grow = 0.5 * cellPt; // thicken by about one cell in total to close hairline leaks
  for (const wl of walls) {
    const L = wallLen(wl) || 1;
    const dx = (wl.b.x - wl.a.x) / L, dy = (wl.b.y - wl.a.y) / L;
    const nx = -dy, ny = dx;
    const hw = wl.t / 2 + grow;
    const ranges: [number, number][] = closeGaps ? [[0, L]] : wl.spans;
    for (const [s0, s1] of ranges) {
      const a = s0 - grow, b = s1 + grow;
      fillQuad(wall, w, h, x0, y0, cellPt, [
        { x: wl.a.x + dx * a + nx * hw, y: wl.a.y + dy * a + ny * hw },
        { x: wl.a.x + dx * b + nx * hw, y: wl.a.y + dy * b + ny * hw },
        { x: wl.a.x + dx * b - nx * hw, y: wl.a.y + dy * b - ny * hw },
        { x: wl.a.x + dx * a - nx * hw, y: wl.a.y + dy * a - ny * hw },
      ]);
    }
  }
  // outside flood from the border
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (i: number, j: number) => { const k = j * w + i; if (!wall[k] && !outside[k]) { outside[k] = 1; stack.push(k); } };
  for (let i = 0; i < w; i++) { push(i, 0); push(i, h - 1); }
  for (let j = 0; j < h; j++) { push(0, j); push(w - 1, j); }
  while (stack.length) {
    const k = stack.pop()!;
    const i = k % w, j = (k / w) | 0;
    if (i > 0) push(i - 1, j);
    if (i < w - 1) push(i + 1, j);
    if (j > 0) push(i, j - 1);
    if (j < h - 1) push(i, j + 1);
  }
  // enclosed components
  const comp = new Int32Array(w * h);
  let compCount = 0;
  for (let k0 = 0; k0 < w * h; k0++) {
    if (wall[k0] || outside[k0] || comp[k0]) continue;
    compCount++;
    comp[k0] = compCount;
    stack.push(k0);
    while (stack.length) {
      const k = stack.pop()!;
      const i = k % w, j = (k / w) | 0;
      const tryPush = (ii: number, jj: number) => { const kk = jj * w + ii; if (!wall[kk] && !outside[kk] && !comp[kk]) { comp[kk] = compCount; stack.push(kk); } };
      if (i > 0) tryPush(i - 1, j);
      if (i < w - 1) tryPush(i + 1, j);
      if (j > 0) tryPush(i, j - 1);
      if (j < h - 1) tryPush(i, j + 1);
    }
  }
  return { x0, y0, cellPt, w, h, wall, outside, comp, compCount };
}

/** Component id at a page point, nudging out of walls (<= 0.5 m). 0 = none, -1 = outside / leak. */
export function componentAt(g: Grid, p: Pt, searchPt: number): number {
  const ci = Math.floor((p.x - g.x0) / g.cellPt), cj = Math.floor((p.y - g.y0) / g.cellPt);
  const R = Math.ceil(searchPt / g.cellPt);
  let best: { d: number; v: number } | null = null;
  for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
    const i = ci + di, j = cj + dj;
    if (i < 0 || j < 0 || i >= g.w || j >= g.h) continue;
    const k = j * g.w + i;
    if (g.wall[k]) continue;
    const d = di * di + dj * dj;
    if (best && d >= best.d) continue;
    best = { d, v: g.outside[k] ? -1 : g.comp[k] };
  }
  return best ? best.v : 0;
}

/** Trace the outer boundary of one component to a polygon in page space. */
export function traceComponent(g: Grid, id: number): Pt[] {
  // directed boundary edges around cells (clockwise in screen space), keyed by start vertex
  const next = new Map<number, number[]>();
  const V = g.w + 1;
  const vid = (i: number, j: number) => j * V + i;
  const add = (a: number, b: number) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
  const has = (i: number, j: number) => i >= 0 && j >= 0 && i < g.w && j < g.h && g.comp[j * g.w + i] === id;
  for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) {
    if (!has(i, j)) continue;
    if (!has(i, j - 1)) add(vid(i, j), vid(i + 1, j));         // top edge, left->right
    if (!has(i + 1, j)) add(vid(i + 1, j), vid(i + 1, j + 1)); // right edge, down
    if (!has(i, j + 1)) add(vid(i + 1, j + 1), vid(i, j + 1)); // bottom edge, right->left
    if (!has(i - 1, j)) add(vid(i, j + 1), vid(i, j));         // left edge, up
  }
  const loops: number[][] = [];
  while (next.size) {
    const start = next.keys().next().value as number;
    const loop = [start];
    let cur = start;
    for (;;) {
      const outs = next.get(cur);
      if (!outs || !outs.length) break;
      // at pinch vertices prefer turning right (keeps loops simple)
      let pick = outs[0];
      if (outs.length > 1 && loop.length > 1) {
        const prev = loop[loop.length - 2];
        const dxPrev = (cur % V) - (prev % V), dyPrev = ((cur / V) | 0) - ((prev / V) | 0);
        let bestScore = -Infinity;
        for (const o of outs) {
          const dx = (o % V) - (cur % V), dy = ((o / V) | 0) - ((cur / V) | 0);
          const cross = dxPrev * dy - dyPrev * dx; // positive = turn right on screen (y down)
          if (cross > bestScore) { bestScore = cross; pick = o; }
        }
      }
      outs.splice(outs.indexOf(pick), 1);
      if (!outs.length) next.delete(cur);
      cur = pick;
      if (cur === start) break;
      loop.push(cur);
    }
    if (loop.length >= 4) loops.push(loop);
  }
  let bestLoop: Pt[] = [], bestArea = 0;
  for (const l of loops) {
    const pts = l.map((v) => ({ x: g.x0 + (v % V) * g.cellPt, y: g.y0 + ((v / V) | 0) * g.cellPt }));
    const a = Math.abs(polygonArea(pts));
    if (a > bestArea) { bestArea = a; bestLoop = pts; }
  }
  return bestLoop;
}

export function simplifyRing(pts: Pt[], tol: number): Pt[] {
  // drop collinear points first
  const clean: Pt[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[(i + n - 1) % n], c = pts[i], q = pts[(i + 1) % n];
    if (Math.abs((c.x - p.x) * (q.y - c.y) - (c.y - p.y) * (q.x - c.x)) > 1e-9) clean.push(c);
  }
  if (clean.length < 4) return clean;
  const dp = (a: number, b: number, arr: Pt[]): Pt[] => {
    let maxD = 0, idx = -1;
    const A = arr[a], B = arr[b];
    const dx = B.x - A.x, dy = B.y - A.y, l = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((arr[i].x - A.x) * dy - (arr[i].y - A.y) * dx) / l;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol && idx >= 0) return [...dp(a, idx, arr).slice(0, -1), ...dp(idx, b, arr)];
    return [A, B];
  };
  // split ring at the two farthest-apart vertices so DP is stable
  let ia = 0, ib = 0, md = -1;
  for (let i = 0; i < clean.length; i += Math.max(1, Math.floor(clean.length / 40))) for (let j = i + 1; j < clean.length; j++) {
    const d = dist(clean[i], clean[j]);
    if (d > md) { md = d; ia = i; ib = j; }
  }
  const rot = [...clean.slice(ia), ...clean.slice(0, ia)];
  const k = (ib - ia + clean.length) % clean.length;
  const first = dp(0, k, rot);
  const second = dp(k, rot.length, [...rot, rot[0]]);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

/** Mark exterior walls: a face looks onto the outside region. */
export function markExterior(walls: DetWall[], g: Grid, mpp: number) {
  const m2p = 1 / mpp;
  for (const w of walls) {
    const L = wallLen(w);
    if (L <= 0) continue;
    const dx = (w.b.x - w.a.x) / L, dy = (w.b.y - w.a.y) / L;
    const nx = -dy, ny = dx;
    const step = 0.3 * m2p;
    const n = Math.max(2, Math.floor(L / step));
    let outP = 0, outM = 0, total = 0;
    const off = w.t / 2 + 0.12 * m2p;
    const at = (x: number, y: number) => {
      const i = Math.floor((x - g.x0) / g.cellPt), j = Math.floor((y - g.y0) / g.cellPt);
      if (i < 0 || j < 0 || i >= g.w || j >= g.h) return 1;
      const k = j * g.w + i;
      return g.wall[k] ? -1 : g.outside[k];
    };
    for (let s = 1; s < n; s++) {
      const u = (L * s) / n;
      const px = w.a.x + dx * u, py = w.a.y + dy * u;
      const a = at(px + nx * off, py + ny * off), b = at(px - nx * off, py - ny * off);
      if (a === -1 && b === -1) continue;
      total++;
      if (a === 1) outP++;
      if (b === 1) outM++;
    }
    w.exterior = total > 0 && Math.max(outP, outM) / total >= 0.4;
  }
}

export interface RoomResult { rooms: DetRoom[]; grid: Grid; leaked: string[] }

export function detectRooms(walls: DetWall[], rect: Rect, texts: TextItem[], opts: RoomOptions): RoomResult {
  const mpp = opts.mpp, m2p = 1 / mpp;
  const g = buildGrid(walls, rect, opts);
  markExterior(walls, g, mpp);
  const labels = findRoomLabels(texts, rect, mpp);
  const byComp = new Map<number, RoomLabel[]>();
  const leaked: string[] = [];
  for (const l of labels) {
    const c = componentAt(g, l.at, 0.5 * m2p);
    if (c <= 0) { leaked.push(l.name); continue; }
    const arr = byComp.get(c);
    if (arr) arr.push(l); else byComp.set(c, [l]);
  }
  const rooms: DetRoom[] = [];
  const cellM2 = (g.cellPt * mpp) ** 2;
  const areaOf = new Map<number, number>();
  for (let k = 0; k < g.comp.length; k++) if (g.comp[k]) areaOf.set(g.comp[k], (areaOf.get(g.comp[k]) ?? 0) + cellM2);
  const minUn = opts.minUnnamedArea ?? 1.0;
  for (let c = 1; c <= g.compCount; c++) {
    const a = areaOf.get(c) ?? 0;
    const ls = byComp.get(c);
    if (!ls && (minUn <= 0 || a < minUn)) continue;
    if (a < 0.5) continue;
    let ring = simplifyRing(traceComponent(g, c), 0.04 * m2p);
    if (ring.length < 3) continue;
    // reject slivers
    const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y);
    const bw = (Math.max(...xs) - Math.min(...xs)) * mpp, bh = (Math.max(...ys) - Math.min(...ys)) * mpp;
    if (!ls && Math.min(bw, bh) < 0.7) continue;
    ring = ring.map((p) => ({ x: p.x, y: p.y }));
    const names: string[] = [];
    for (const l of ls ?? []) if (!names.includes(l.name)) names.push(l.name);
    const lab = (ls ?? []).find((l) => l.area !== undefined);
    rooms.push({
      name: names.length ? names.slice(0, 3).join(' / ') : 'Room',
      polygon: ring,
      area: Math.abs(polygonArea(ring)) * mpp * mpp,
      labelArea: lab?.area,
      named: names.length > 0,
    });
  }
  return { rooms, grid: g, leaked };
}
