import { BufferGeometry, Float32BufferAttribute } from 'three';
import { triangulatePolygon, type Slab } from '../hr/core/geometry';

/** Flat-shaded prism for a floor slab. Plan (x,y) -> world (X,Z); top face at slab.top, bottom at slab.bottom. */
export function buildSlabGeometry(slab: Pick<Slab, 'polygon' | 'top' | 'bottom'>): BufferGeometry | null {
  const poly = slab.polygon;
  if (poly.length < 3) return null;
  const tris = triangulatePolygon(poly);
  if (!tris.length) return null;
  const pos: number[] = [];
  const P = (i: number, y: number): [number, number, number] => [poly[i].x, y, poly[i].y];
  const push = (a: number[], b: number[], c: number[]) => pos.push(...a, ...b, ...c);
  for (const [i, j, k] of tris) {
    const a = P(i, slab.top), b = P(j, slab.top), c = P(k, slab.top);
    // normal.y of (b-a)x(c-a) must be > 0 for the top face
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    if (ny >= 0) push(a, b, c); else push(a, c, b);
    const a2 = P(i, slab.bottom), b2 = P(j, slab.bottom), c2 = P(k, slab.bottom);
    if (ny >= 0) push(a2, c2, b2); else push(a2, b2, c2);
  }
  // sides (polygon is CCW in plan; double-sided material hides any winding doubt)
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length;
    const t0 = P(i, slab.top), t1 = P(j, slab.top), b0 = P(i, slab.bottom), b1 = P(j, slab.bottom);
    push(t0, b0, t1);
    push(t1, b0, b1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
