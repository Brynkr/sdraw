import type { BoundaryPoint, FenceSpec, FenceType, Project, SiteSettings, Vec2 } from './model';
import { MeshBuilder, bboxOfLevel, boundsOfRects, type BBox } from './geometry';

/* Land boundary and fences. Pure. */

export const FENCE_TYPES: { type: FenceType; label: string; height: number }[] = [
  { type: 'none', label: 'No fence', height: 1.8 },
  { type: 'paling', label: 'Timber paling', height: 1.8 },
  { type: 'picket', label: 'Picket', height: 1.0 },
  { type: 'postRail', label: 'Post and rail', height: 1.2 },
  { type: 'postWire', label: 'Post and wire', height: 1.1 },
  { type: 'metal', label: 'Steel panel', height: 1.8 },
  { type: 'glass', label: 'Glass pool fence', height: 1.2 },
  { type: 'block', label: 'Block wall', height: 1.5 },
  { type: 'hedge', label: 'Hedge', height: 1.5 },
];
export const FENCE_HEIGHT_MIN = 0.3;
export const FENCE_HEIGHT_MAX = 4;
export const DEFAULT_FENCE: FenceSpec = { type: 'paling', height: 1.8 };
export const DEFAULT_BOUNDARY_MARGIN = 5;

export const isFenceType = (v: unknown): v is FenceType => FENCE_TYPES.some((f) => f.type === v);
export const fenceDefaultHeight = (t: FenceType) => FENCE_TYPES.find((f) => f.type === t)!.height;

/** A rectangle `margin` metres outside everything built (walls and roof outlines); 20 x 20 m for an empty plan. */
export function boundaryAround(project: Project, margin = DEFAULT_BOUNDARY_MARGIN): BoundaryPoint[] {
  const boxes: BBox[] = [];
  for (const l of project.levels) {
    const b = bboxOfLevel(l);
    if (b) boxes.push(b);
    if (l.roofOutline?.rects.length) boxes.push(boundsOfRects(l.roofOutline.rects));
  }
  const r = (v: number) => Math.round(v * 10) / 10;
  const x0 = boxes.length ? r(Math.min(...boxes.map((b) => b.min.x)) - margin) : -10;
  const y0 = boxes.length ? r(Math.min(...boxes.map((b) => b.min.y)) - margin) : -10;
  const x1 = boxes.length ? r(Math.max(...boxes.map((b) => b.max.x)) + margin) : 10;
  const y1 = boxes.length ? r(Math.max(...boxes.map((b) => b.max.y)) + margin) : 10;
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
}

export const sideCount = (site: SiteSettings) => site.boundary.length;
export function sideEnds(site: SiteSettings, i: number): [Vec2, Vec2] {
  return [site.boundary[i], site.boundary[(i + 1) % site.boundary.length]];
}
export function sideFence(site: SiteSettings, i: number): FenceSpec {
  return site.boundary[i]?.fence ?? site.fence;
}
export function sideLength(site: SiteSettings, i: number): number {
  const [a, b] = sideEnds(site, i);
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Where the side faces on the 2D plan ("Top", "Left" ...), judged from the middle of the section. */
export function sideName(site: SiteSettings, i: number): string {
  const pts = site.boundary;
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const [a, b] = sideEnds(site, i);
  let nx = b.y - a.y, ny = a.x - b.x;
  if (nx * ((a.x + b.x) / 2 - cx) + ny * ((a.y + b.y) / 2 - cy) < 0) { nx = -nx; ny = -ny; }
  return Math.abs(nx) > Math.abs(ny) ? (nx > 0 ? 'Right' : 'Left') : ny > 0 ? 'Bottom' : 'Top';
}

/* ---------------------------------- fences --------------------------------- */

export type FenceFinish = 'timber' | 'paint' | 'wire' | 'steel' | 'glass' | 'block' | 'cap' | 'hedge';

/**
 * A box along a side: `from`..`to` metres from the side's start, `bottom`..`top` above ground,
 * `thick` across, centred `shift` metres off the boundary line.
 */
export interface FenceBox { from: number; to: number; bottom: number; top: number; thick: number; shift: number; finish: FenceFinish }

/** Evenly spaced positions from 0 to `len`, no further apart than `max`. */
function spaced(len: number, max: number): number[] {
  const n = Math.max(1, Math.ceil(len / max - 1e-9));
  return Array.from({ length: n + 1 }, (_, i) => (len * i) / n);
}

export function fenceBoxes(len: number, spec: FenceSpec): FenceBox[] {
  const out: FenceBox[] = [];
  const h = spec.height;
  if (spec.type === 'none' || len < 0.05) return out;
  const box = (from: number, to: number, bottom: number, top: number, thick: number, finish: FenceFinish, shift = 0) =>
    out.push({ from: Math.max(0, from), to: Math.min(len, to), bottom, top, thick, shift, finish });
  const posts = (at: number[], size: number, top: number, finish: FenceFinish) => {
    for (const s of at) {
      const c = Math.min(len - size / 2, Math.max(size / 2, s));
      box(c - size / 2, c + size / 2, 0, top, size, finish);
    }
  };
  /** repeated uprights filling the length, `width` wide with `gap` between */
  const uprights = (width: number, gap: number, each: (from: number, to: number, i: number) => void) => {
    const n = Math.max(1, Math.round((len + gap) / (width + gap)));
    const step = (len + gap) / n;
    for (let i = 0; i < n; i++) each(i * step, i * step + step - gap, i);
  };

  switch (spec.type) {
    case 'paling':
      posts(spaced(len, 2.4), 0.1, h - 0.05, 'timber');
      uprights(0.15, 0.008, (a, b, i) => box(a, b, 0.05, h, 0.02, 'timber', i % 2 ? 0.065 : 0.058));
      break;
    case 'picket':
      posts(spaced(len, 2.4), 0.09, h * 0.95, 'paint');
      for (const y of [0.2, h * 0.72]) box(0, len, y, y + 0.07, 0.035, 'paint');
      uprights(0.07, 0.07, (a, b) => box(a, b, 0.08, h, 0.018, 'paint', 0.03));
      break;
    case 'postRail': {
      posts(spaced(len, 2.4), 0.12, h, 'timber');
      const rails = h < 0.9 ? 2 : 3;
      for (let i = 1; i <= rails; i++) {
        const y = (h * i) / rails - 0.1;
        box(0, len, y - 0.05, y + 0.04, 0.045, 'timber', 0.07);
      }
      break;
    }
    case 'postWire': {
      posts(spaced(len, 3), 0.1, h, 'timber');
      const wires = Math.max(3, Math.round(h / 0.22));
      for (let i = 1; i <= wires; i++) {
        const y = (h * 0.95 * i) / wires;
        box(0, len, y - 0.006, y + 0.006, 0.012, 'wire');
      }
      break;
    }
    case 'metal': {
      posts(spaced(len, 2.4), 0.08, h + 0.02, 'steel');
      box(0, len, 0.08, h - 0.04, 0.012, 'steel');
      for (const y of [0.05, h - 0.06]) box(0, len, y, y + 0.06, 0.05, 'steel');
      uprights(0.04, 0.16, (a, b) => box(a, b, 0.11, h - 0.06, 0.035, 'steel'));
      break;
    }
    case 'glass': {
      const at = spaced(len, 1.5);
      for (let i = 0; i + 1 < at.length; i++) {
        const a = at[i] + 0.04, b = at[i + 1] - 0.04;
        box(a, b, 0.08, h, 0.014, 'glass');
        posts([a + 0.15, b - 0.15], 0.05, 0.22, 'wire');
      }
      break;
    }
    case 'block':
      box(0, len, 0, h - 0.06, 0.19, 'block');
      box(0, len, h - 0.06, h, 0.24, 'cap');
      break;
    case 'hedge': {
      // short clumps of slightly different size so it does not read as a wall
      const at = spaced(len, 0.7);
      for (let i = 0; i + 1 < at.length; i++) {
        const j = (i * 7) % 5;
        box(at[i], at[i + 1], 0, h - 0.025 * j, 0.5 + 0.03 * ((i * 3) % 4), 'hedge');
      }
      break;
    }
  }
  return out.filter((b) => b.to - b.from > 1e-4 && b.top - b.bottom > 1e-4);
}

/** Append a box lying along a→b to a mesh (plan (x, y) → world (X, Z), ground at Y = 0). */
export function addSideBox(mb: MeshBuilder, a: Vec2, b: Vec2, box: FenceBox) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const dx = (b.x - a.x) / len, dy = (b.y - a.y) / len;
  const nx = -dy, ny = dx;
  const P = (s: number, w: number, h: number): [number, number, number] =>
    [a.x + dx * s + nx * (box.shift + w), h, a.y + dy * s + ny * (box.shift + w)];
  const { from: s0, to: s1, bottom: y0, top: y1 } = box;
  const t = box.thick / 2;
  mb.face([P(s0, -t, y1), P(s1, -t, y1), P(s1, t, y1), P(s0, t, y1)], [0, 1, 0]);
  mb.face([P(s0, -t, y0), P(s1, -t, y0), P(s1, t, y0), P(s0, t, y0)], [0, -1, 0]);
  mb.face([P(s0, -t, y0), P(s1, -t, y0), P(s1, -t, y1), P(s0, -t, y1)], [-nx, 0, -ny]);
  mb.face([P(s0, t, y0), P(s1, t, y0), P(s1, t, y1), P(s0, t, y1)], [nx, 0, ny]);
  mb.face([P(s0, -t, y0), P(s0, t, y0), P(s0, t, y1), P(s0, -t, y1)], [-dx, 0, -dy]);
  mb.face([P(s1, -t, y0), P(s1, t, y0), P(s1, t, y1), P(s1, -t, y1)], [dx, 0, dy]);
}

/** Dashes of the boundary line along one side (long dash, short dash), as flat boxes on the ground. */
export function boundaryDashes(len: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  const pattern = [1.2, 0.25, 0.3, 0.25];
  // stretch the pattern so every side starts and ends on a long dash, marking the corners
  const period = pattern.reduce((s, v) => s + v, 0);
  const n = Math.max(0, Math.round((len - pattern[0]) / period));
  const k = len / (n * period + pattern[0]);
  for (let i = 0; i <= n; i++) {
    const at = i * period * k;
    out.push({ from: at, to: Math.min(len, at + pattern[0] * k) });
    if (i < n) out.push({ from: at + (pattern[0] + pattern[1]) * k, to: at + (pattern[0] + pattern[1] + pattern[2]) * k });
  }
  return out;
}
