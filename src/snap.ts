// Snapping: key points, intersections, alignment, angles and grid.

import { Pt, add, sub, mul, dot, dist, angleDeg, dirFromDeg, distToSeg, segIntersect } from './geom';
import { keyPoints, segments, isVisible, layerShown, levelBelow, Seg, KeyPt } from './model';
import { app } from './app';

export type SnapKind = 'end' | 'mid' | 'center' | 'corner' | 'quad' | 'origin' | 'intersection' | 'angle' | 'align' | 'grid' | 'none';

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

export function snap(raw: Pt, o: SnapOpts = {}): SnapResult {
  const { doc, view, snap: opts } = app;
  if (o.free) return { p: raw, kind: 'none', guides: [] };
  const tol = SNAP_PX / view.z;
  // Points on the storey below can be snapped to (to stack walls), but nothing attaches to them.
  const below = levelBelow(doc);
  const shapes = doc.shapes.filter((s) => s.type !== 'dim' && !o.exclude?.has(s.id)
    && (isVisible(doc, s) || (!!below && s.level === below.id && layerShown(doc, s) && s.type !== 'text')));

  // 1. Named points and intersections win.
  if (opts.points) {
    let best: { kp: KeyPt; id: string } | null = null;
    let bd = tol;
    for (const s of shapes) {
      for (const kp of keyPoints(s, doc)) {
        // Prefer real endpoints/corners slightly over midpoints when they're close together.
        const d = dist(raw, kp.p) * (kp.kind === 'mid' || kp.kind === 'center' ? 1.15 : 1);
        if (d < bd) { bd = d; best = { kp, id: s.id }; }
      }
    }
    if (best) {
      return {
        p: { ...best.kp.p }, kind: best.kp.kind, guides: [],
        ...(shapes.find((x) => x.id === best!.id)?.level === doc.activeLevel ? { ref: { id: best.id, key: best.kp.key } } : {}),
        label: LABEL[best.kp.kind],
      };
    }
    const near: Seg[] = [];
    for (const s of shapes) for (const g of segments(s)) if (distToSeg(raw, g.a, g.b) < tol) near.push(g);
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

  // 2. Alignment with other points (horizontal/vertical inference).
  let ax: Pt | null = null, ay: Pt | null = null;
  if (opts.points) {
    let bx = tol, by = tol;
    const cands: Pt[] = o.anchor ? [o.anchor] : [];
    for (const s of shapes) for (const kp of keyPoints(s, doc)) if (kp.kind !== 'mid') cands.push(kp.p);
    for (const c of cands) {
      const dx = Math.abs(raw.x - c.x), dy = Math.abs(raw.y - c.y);
      if (dx < bx && dist(c, raw) > tol) { bx = dx; ax = c; }
      if (dy < by && dist(c, raw) > tol) { by = dy; ay = c; }
    }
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
      if (pick) {
        p = pick;
        kind = 'align';
        const src = pick === viaX ? ax! : ay!;
        guides.push([src, p]);
      } else if (opts.grid) {
        t = roundTo(t, g);
        p = add(o.anchor, mul(d, t));
      }
      guides.push([o.anchor, add(o.anchor, mul(d, Math.max(t, 0) + 1e6 / view.z))]);
      return { p, kind, guides, label: `${Math.round(snapped) % 360}°` };
    }
  }

  // 4. Alignment, else grid, independently on each axis.
  const p = { ...raw };
  let kind: SnapKind = 'none';
  if (ax) { p.x = ax.x; kind = 'align'; } else if (opts.grid) { p.x = roundTo(raw.x, g); kind = 'grid'; }
  if (ay) { p.y = ay.y; kind = 'align'; } else if (opts.grid) { p.y = roundTo(raw.y, g); if (kind === 'none') kind = 'grid'; }
  if (ax) guides.push([ax, p]);
  if (ay) guides.push([ay, p]);
  return { p, kind, guides };
}
