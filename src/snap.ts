// Snapping: key points, intersections, alignment, angles and grid.

import { Pt, add, sub, mul, dot, dist, angleDeg, dirFromDeg, distToSeg, segIntersect, closestOnSeg } from './geom';
import { keyPoints, segments, isVisible, layerShown, levelBelow, Seg, KeyPt, Shape, WallShape } from './model';
import { app, docRev } from './app';

export type SnapKind = 'end' | 'mid' | 'center' | 'corner' | 'quad' | 'origin' | 'intersection' | 'on' | 'angle' | 'align' | 'grid' | 'none';

export interface SnapResult {
  p: Pt;
  kind: SnapKind;
  /** Set when the point is a named point on a shape (lets dimensions attach to it). */
  ref?: { id: string; key: string };
  /** Guide lines to draw, in model coordinates. */
  guides: [Pt, Pt][];
  label?: string;
}

export interface SnapOpts {
  /** Previous point when drawing a segment (enables angle snapping). */
  anchor?: Pt;
  /** Shapes to ignore (e.g. the ones being dragged). */
  exclude?: Set<string>;
  /** Shift held: constrain to 45° steps. */
  constrain?: boolean;
  /** Alt held: no snapping at all. */
  free?: boolean;
  /** Don't snap onto wall centrelines (shapes and text, which sit against a wall's face instead). */
  noWall?: boolean;
}

const LABEL: Partial<Record<SnapKind, string>> = {
  end: 'Endpoint', mid: 'Midpoint', center: 'Center', corner: 'Corner', quad: 'Quadrant', origin: 'Origin',
  intersection: 'Intersection',
};

const SNAP_PX = 10;

/** Grid spacing (mm) actually shown/snapped at the current zoom, so lines never get too dense. */
export function effectiveGrid(z: number): number {
  const d = app.doc;
  let g = d.grid;
  const major = d.gridMajor > 1 ? d.gridMajor : 10;
  while (g * z < 8) g *= major;
  return g;
}

const roundTo = (v: number, g: number) => Math.round(v / g) * g;

interface Target { s: Shape; points: KeyPt[]; segs: Seg[] }
let targets: { shapes: Shape[]; n: number; rev: number; level: string; list: Target[] } | null = null;

/** Everything that can be snapped to, with its points and edges; kept until the drawing changes. */
function snapTargets(): Target[] {
  const { doc } = app;
  const t = targets;
  if (t && t.rev === docRev() && t.level === doc.activeLevel && t.shapes === doc.shapes && t.n === doc.shapes.length) return t.list;
  // Points on the storey below can be snapped to (to stack walls), but nothing attaches to them.
  const below = levelBelow(doc);
  const list = doc.shapes
    .filter((s) => s.type !== 'dim' && (isVisible(doc, s) || (!!below && s.level === below.id && layerShown(doc, s) && s.type !== 'text')))
    .map((s) => ({ s, points: keyPoints(s, doc), segs: segments(s) }));
  targets = { shapes: doc.shapes, n: doc.shapes.length, rev: docRev(), level: doc.activeLevel, list };
  return list;
}

/** Can the segment be within tol of p? (A quick test that rules most of them out.) */
const nearBox = (p: Pt, a: Pt, b: Pt, tol: number) =>
  p.x >= Math.min(a.x, b.x) - tol && p.x <= Math.max(a.x, b.x) + tol && p.y >= Math.min(a.y, b.y) - tol && p.y <= Math.max(a.y, b.y) + tol;

export function snap(raw: Pt, o: SnapOpts = {}): SnapResult {
  const { doc, view, snap: opts } = app;
  if (o.free) return { p: raw, kind: 'none', guides: [] };
  const tol = SNAP_PX / view.z;
  const all = snapTargets();
  const shapes = o.exclude?.size ? all.filter((t) => !o.exclude!.has(t.s.id)) : all;

  // 1. Named points and intersections win.
  if (opts.points) {
    let best: { kp: KeyPt; s: Shape } | null = null;
    let bd = tol;
    for (const { s, points } of shapes) {
      for (const kp of points) {
        if (Math.abs(raw.x - kp.p.x) >= bd || Math.abs(raw.y - kp.p.y) >= bd) continue;
        // Prefer real endpoints/corners slightly over midpoints when they're close together.
        const d = dist(raw, kp.p) * (kp.kind === 'mid' || kp.kind === 'center' ? 1.15 : 1);
        if (d < bd) { bd = d; best = { kp, s }; }
      }
    }
    if (best) {
      return {
        p: { ...best.kp.p }, kind: best.kp.kind, guides: [],
        ...(best.s.level === doc.activeLevel ? { ref: { id: best.s.id, key: best.kp.key } } : {}),
        label: LABEL[best.kp.kind],
      };
    }
    const near: Seg[] = [];
    for (const { segs } of shapes) for (const g of segs) if (nearBox(raw, g.a, g.b, tol) && distToSeg(raw, g.a, g.b) < tol) near.push(g);
    let ip: Pt | null = null;
    for (let i = 0; i < near.length; i++) {
      for (let j = i + 1; j < near.length; j++) {
        const x = segIntersect(near[i].a, near[i].b, near[j].a, near[j].b);
        if (x && dist(x, raw) < bd) { bd = dist(x, raw); ip = x; }
      }
    }
    if (ip) return { p: ip, kind: 'intersection', guides: [], label: LABEL.intersection };
  }

  const g = effectiveGrid(view.z);
  const guides: [Pt, Pt][] = [];
  // A wall centreline under the cursor: points can land on it (a wall starting or ending in the
  // middle of another makes a T, which stays joined and closes rooms).
  const wallUnder = opts.points && !o.noWall
    ? shapes.find(({ s }) => s.type === 'wall' && s.level === doc.activeLevel && nearBox(raw, s.a, s.b, tol) && distToSeg(raw, s.a, s.b) < tol)?.s as WallShape | undefined
    : undefined;

  // 2. Alignment with other points (horizontal/vertical inference).
  let ax = null as Pt | null, ay = null as Pt | null;
  if (opts.points) {
    let bx = tol, by = tol;
    const consider = (c: Pt) => {
      const dx = Math.abs(raw.x - c.x), dy = Math.abs(raw.y - c.y);
      if (dx < bx && dist(c, raw) > tol) { bx = dx; ax = c; }
      if (dy < by && dist(c, raw) > tol) { by = dy; ay = c; }
    };
    if (o.anchor) consider(o.anchor);
    for (const { points } of shapes) for (const kp of points) if (kp.kind !== 'mid') consider(kp.p);
  }

  // 3. Angle snapping along a ray from the anchor.
  if (o.anchor && dist(raw, o.anchor) > tol && (opts.angles || o.constrain)) {
    const ang = angleDeg(o.anchor, raw);
    const step = o.constrain ? 45 : 15;
    const snapped = Math.round(ang / step) * step;
    if (o.constrain || Math.abs(ang - snapped) < 3) {
      const d = dirFromDeg(snapped);
      let t = dot(sub(raw, o.anchor), d);
      let p = add(o.anchor, mul(d, t));
      let kind: SnapKind = 'angle';
      // Where the ray crosses an alignment line, prefer that.
      const viaX = ax && Math.abs(d.x) > 1e-6 ? add(o.anchor, mul(d, (ax.x - o.anchor.x) / d.x)) : null;
      const viaY = ay && Math.abs(d.y) > 1e-6 ? add(o.anchor, mul(d, (ay.y - o.anchor.y) / d.y)) : null;
      const pick = [viaX, viaY].filter((q): q is Pt => !!q && dist(q, raw) < tol).sort((a, b) => dist(a, raw) - dist(b, raw))[0];
      // Where the ray meets a wall's centreline, land on the wall.
      const onWall = wallUnder ? rayHitsLine(o.anchor, d, wallUnder.a, wallUnder.b) : null;
      if (onWall && dist(onWall, raw) < tol) {
        p = onWall;
        kind = 'on';
        t = dot(sub(p, o.anchor), d);
      } else if (pick) {
        p = pick;
        kind = 'align';
        const src = pick === viaX ? ax! : ay!;
        guides.push([src, p]);
      } else if (opts.grid) {
        t = roundTo(t, g);
        p = add(o.anchor, mul(d, t));
      }
      guides.push([o.anchor, add(o.anchor, mul(d, Math.max(t, 0) + 1e6 / view.z))]);
      return { p, kind, guides, label: kind === 'on' ? `${Math.round(snapped) % 360}° · On wall` : `${Math.round(snapped) % 360}°` };
    }
  }

  // 4. Alignment, else grid, independently on each axis.
  const p = { ...raw };
  let kind: SnapKind = 'none';
  if (ax) { p.x = ax.x; kind = 'align'; } else if (opts.grid) { p.x = roundTo(raw.x, g); kind = 'grid'; }
  if (ay) { p.y = ay.y; kind = 'align'; } else if (opts.grid) { p.y = roundTo(raw.y, g); if (kind === 'none') kind = 'grid'; }
  if (ax) guides.push([ax, p]);
  if (ay) guides.push([ay, p]);
  // 5. Onto a wall's centreline, keeping the grid or alignment along it where possible.
  if (wallUnder) {
    const q = closestOnSeg(p, wallUnder.a, wallUnder.b);
    const r = dist(q, raw) < tol ? q : closestOnSeg(raw, wallUnder.a, wallUnder.b);
    return { p: r, kind: 'on', guides: r === q ? guides : [], label: 'On wall' };
  }
  return { p, kind, guides };
}

/** Where a ray from `from` in direction d crosses the line through a and b (ahead of `from` only). */
function rayHitsLine(from: Pt, d: Pt, a: Pt, b: Pt): Pt | null {
  const ab = sub(b, a);
  const den = d.x * ab.y - d.y * ab.x;
  if (Math.abs(den) < 1e-9 * Math.hypot(ab.x, ab.y)) return null;
  const af = sub(a, from);
  const t = (af.x * ab.y - af.y * ab.x) / den;
  return t > 0 ? add(from, mul(d, t)) : null;
}
