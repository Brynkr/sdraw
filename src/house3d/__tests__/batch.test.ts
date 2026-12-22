import { describe, expect, it } from 'vitest';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Raycaster, Vector3 } from 'three';
import { FULL_SHADOW, MergeSink, PartSink, highlight, hitId, type PlacedBox, type Sink } from '../batch';
import { computeJoinExtensions, JOIN_TOLERANCE, dist } from '../../hr/core/geometry';
import type { Wall } from '../../hr/core/model';

/** Every triangle in a group in world space (corners and normals, rounded), sorted. */
function triangles(group: Group): string[] {
  const out: string[] = [];
  group.updateMatrixWorld(true);
  const p = new Vector3(), n = new Vector3();
  for (const m of group.children as Mesh[]) {
    const pos = m.geometry.getAttribute('position'), nor = m.geometry.getAttribute('normal'), ix = m.geometry.index;
    for (let i = 0; i < (ix?.count ?? pos.count); i += 3) {
      out.push([0, 1, 2].map((k) => {
        const v = ix ? ix.getX(i + k) : i + k;
        p.fromBufferAttribute(pos, v).applyMatrix4(m.matrixWorld);
        n.fromBufferAttribute(nor, v).transformDirection(m.matrixWorld);
        return [p.x, p.y, p.z, n.x, n.y, n.z].map((x) => (Math.round(x * 1e3) / 1e3 + 0).toFixed(3)).join(',');
      }).join(' '));
    }
  }
  return out.sort();
}

const red = new MeshStandardMaterial({ color: 'red' }), blue = new MeshStandardMaterial({ color: 'blue' });
const boxes: [string, PlacedBox, MeshStandardMaterial][] = [
  ['a', { size: [4, 2.4, 0.1], center: [2, 1.2, 0], rotationY: 0 }, red],
  ['b', { size: [3, 2.4, 0.1], center: [4, 1.2, 1.5], rotationY: -Math.PI / 2 }, red],
  ['c', { size: [2, 1, 0.2], center: [-3, 0.5, -4], rotationY: 0.7 }, blue],
  ['a', { size: [1, 0.3, 0.1], center: [9, 2, 0], rotationY: 0 }, red],
];
function roof() {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute([0, 3, 0, 4, 3, 0, 4, 5, 2, 0, 5, 2, 0, 3, 0, 0, 3, 4, 0, 5, 2], 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6]);
  g.computeVertexNormals();
  return g;
}
function fill(s: Sink) {
  for (const [id, at, mat] of boxes) s.box(at, mat, id, FULL_SHADOW);
  s.add(roof(), blue, undefined, FULL_SHADOW, [6, red]);
}
function merged() {
  const g = new Group(), s = new MergeSink();
  fill(s);
  s.finish(g);
  return g;
}

describe('merged house meshes', () => {
  it('draw exactly the same triangles as separate parts, in one mesh per material', () => {
    const parts = new Group();
    fill(new PartSink(parts));
    const one = merged();
    expect(parts.children).toHaveLength(5);
    expect(one.children).toHaveLength(2);
    expect(triangles(one)).toEqual(triangles(parts));
  });

  it('still know which part was clicked', () => {
    const g = merged();
    g.updateMatrixWorld(true);
    const at = (x: number, y: number) => {
      const hit = new Raycaster(new Vector3(x, y, -20), new Vector3(0, 0, 1)).intersectObjects(g.children, false)[0];
      return hit && hitId(hit);
    };
    expect(at(1, 1)).toBe('a');
    expect(at(-3, 0.5)).toBe('c');
    expect(at(9, 2)).toBe('a');
    expect(at(2, 3.5)).toBeUndefined(); // the roof can't be picked
  });

  it('highlight parts without touching the geometry', () => {
    const g = merged();
    const orange = new MeshStandardMaterial({ color: 'orange' });
    const mesh = g.children.find((m) => (m as Mesh).material === red) as Mesh;
    const total = mesh.geometry.index!.count;
    highlight(g, new Set(['a']), () => orange);
    expect(mesh.material).toEqual([red, orange]);
    // a, b, a, then the gable end: every triangle once, 'a' in orange.
    expect(mesh.geometry.groups.map((x) => x.materialIndex)).toEqual([1, 0, 1, 0]);
    expect(mesh.geometry.groups.reduce((n, x) => n + x.count, 0)).toBe(total);
    highlight(g, new Set(), () => orange);
    expect(mesh.material).toBe(red);
    expect(mesh.geometry.groups).toHaveLength(0);
  });
});

describe('wall joins', () => {
  it('match a comparison of every wall with every other', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    // Ends on a coarse grid, nudged by about the join tolerance so both sides of it are covered.
    const pt = () => ({ x: Math.floor(rnd() * 8) - 4 + (rnd() - 0.5) * 0.03, y: Math.floor(rnd() * 8) - 4 + (rnd() - 0.5) * 0.03 });
    const walls = Array.from({ length: 150 }, (_, i) => ({ id: `w${i}`, start: pt(), end: pt(), thickness: 0.1 + rnd() * 0.2, height: 2.4, materialId: 'm' } as Wall));
    const at = (w: Wall, p: Wall['start']) => Math.max(0, ...walls.filter((o) => o.id !== w.id
      && (dist(p, o.start) <= JOIN_TOLERANCE || dist(p, o.end) <= JOIN_TOLERANCE)).map((o) => o.thickness / 2));
    const got = computeJoinExtensions(walls);
    for (const w of walls) expect(got[w.id]).toEqual({ start: at(w, w.start), end: at(w, w.end) });
  });
});
