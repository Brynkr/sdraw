// Collects the parts of the house for drawing. The 3D view merges everything that shares a
// material into one mesh (a house has hundreds of wall pieces, and each separate mesh costs time
// every frame and memory); the GLB export keeps each part as an object of its own.

import { BoxGeometry, BufferAttribute, BufferGeometry, Mesh, type Group, type Intersection, type MeshStandardMaterial, type Object3D } from 'three';

export interface PlacedBox { size: [number, number, number]; center: [number, number, number]; rotationY: number }
export interface Shadow { cast: boolean; receive: boolean }
export const FULL_SHADOW: Shadow = { cast: true, receive: true };

export interface Sink {
  /** id: what a click on it selects (undefined = nothing). */
  box(at: PlacedBox, mat: MeshStandardMaterial, id: string | undefined, shadow: Shadow): void;
  /** Takes over the geometry. ends: [first index, material] for the last part of it, if that differs. */
  add(g: BufferGeometry, mat: MeshStandardMaterial, id: string | undefined, shadow: Shadow, ends?: [number, MeshStandardMaterial]): void;
}

/** One mesh per part. */
export class PartSink implements Sink {
  constructor(private group: Group) {}
  box(at: PlacedBox, mat: MeshStandardMaterial, id: string | undefined, shadow: Shadow) {
    const m = this.add(new BoxGeometry(...at.size), mat, id, shadow);
    m.position.set(...at.center);
    m.rotation.y = at.rotationY;
  }
  add(g: BufferGeometry, mat: MeshStandardMaterial, id: string | undefined, shadow: Shadow, ends?: [number, MeshStandardMaterial]) {
    if (ends) {
      g.addGroup(0, ends[0], 0);
      g.addGroup(ends[0], g.index!.count - ends[0], 1);
    }
    const m = new Mesh(g, ends ? [mat, ends[1]] : mat);
    m.castShadow = shadow.cast;
    m.receiveShadow = shadow.receive;
    if (id) m.userData.id = id;
    this.group.add(m);
    return m;
  }
}

/** A typed array that grows as it fills. */
class Buffer<T extends Float32Array | Uint32Array> {
  n = 0;
  constructor(public a: T) {}
  /** Make room for k more and return where they start. */
  take(k: number): number {
    const at = this.n;
    this.n += k;
    if (this.n > this.a.length) {
      const bigger = new (this.a.constructor as new (n: number) => T)(Math.max(this.n, this.a.length * 2));
      bigger.set(this.a);
      this.a = bigger;
    }
    return at;
  }
  done(): T { return this.a.slice(0, this.n) as T; }
}

interface Range { id: string | undefined; start: number; count: number }
interface Batch {
  mat: MeshStandardMaterial;
  shadow: Shadow;
  pos: Buffer<Float32Array>;
  nor: Buffer<Float32Array>;
  idx: Buffer<Uint32Array>;
  ranges: Range[];
}
/** What a merged mesh remembers: which triangles belong to what, and its usual material. */
interface Merged { ranges: Range[]; mat: MeshStandardMaterial }

const UNIT = new BoxGeometry(1, 1, 1);
const UNIT_POS = UNIT.getAttribute('position').array, UNIT_NOR = UNIT.getAttribute('normal').array, UNIT_IDX = UNIT.index!.array;

/** One mesh per material (and kind of shadow). */
export class MergeSink implements Sink {
  private batches = new Map<string, Batch>();

  private batch(mat: MeshStandardMaterial, shadow: Shadow): Batch {
    const key = `${mat.uuid} ${shadow.cast} ${shadow.receive}`;
    let b = this.batches.get(key);
    if (!b) {
      b = { mat, shadow, pos: new Buffer(new Float32Array(1024)), nor: new Buffer(new Float32Array(1024)), idx: new Buffer(new Uint32Array(512)), ranges: [] };
      this.batches.set(key, b);
    }
    return b;
  }

  private range(b: Batch, id: string | undefined, start: number, count: number) {
    const last = b.ranges[b.ranges.length - 1];
    if (last && last.id === id) last.count += count; else b.ranges.push({ id, start, count });
  }

  box({ size, center, rotationY }: PlacedBox, mat: MeshStandardMaterial, id: string | undefined, shadow: Shadow) {
    const b = this.batch(mat, shadow);
    const c = Math.cos(rotationY), s = Math.sin(rotationY);
    const p0 = b.pos.take(UNIT_POS.length), n0 = b.nor.take(UNIT_NOR.length), i0 = b.idx.take(UNIT_IDX.length);
    const P = b.pos.a, N = b.nor.a;
    for (let k = 0; k < UNIT_POS.length; k += 3) {
      const x = UNIT_POS[k] * size[0], z = UNIT_POS[k + 2] * size[2];
      P[p0 + k] = x * c + z * s + center[0];
      P[p0 + k + 1] = UNIT_POS[k + 1] * size[1] + center[1];
      P[p0 + k + 2] = z * c - x * s + center[2];
      N[n0 + k] = UNIT_NOR[k] * c + UNIT_NOR[k + 2] * s;
      N[n0 + k + 1] = UNIT_NOR[k + 1];
      N[n0 + k + 2] = UNIT_NOR[k + 2] * c - UNIT_NOR[k] * s;
    }
    for (let k = 0; k < UNIT_IDX.length; k++) b.idx.a[i0 + k] = UNIT_IDX[k] + p0 / 3;
    this.range(b, id, i0, UNIT_IDX.length);
  }

  add(g: BufferGeometry, mat: MeshStandardMaterial, id: string | undefined, shadow: Shadow, ends?: [number, MeshStandardMaterial]) {
    const total = g.index ? g.index.count : g.getAttribute('position').count;
    this.append(g, mat, id, shadow, 0, ends ? ends[0] : total);
    if (ends) this.append(g, ends[1], id, shadow, ends[0], total - ends[0]);
    g.dispose();
  }

  private append(g: BufferGeometry, mat: MeshStandardMaterial, id: string | undefined, shadow: Shadow, from: number, count: number) {
    if (!count) return;
    const b = this.batch(mat, shadow);
    const pos = g.getAttribute('position').array, nor = g.getAttribute('normal').array;
    const p0 = b.pos.take(pos.length), n0 = b.nor.take(nor.length), i0 = b.idx.take(count);
    b.pos.a.set(pos, p0);
    b.nor.a.set(nor, n0);
    for (let k = 0; k < count; k++) b.idx.a[i0 + k] = (g.index ? g.index.array[from + k] : from + k) + p0 / 3;
    this.range(b, id, i0, count);
  }

  /** Add the finished meshes to a group. */
  finish(group: Group) {
    for (const b of this.batches.values()) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(b.pos.done(), 3));
      g.setAttribute('normal', new BufferAttribute(b.nor.done(), 3));
      g.setIndex(new BufferAttribute(b.idx.done(), 1));
      const m = new Mesh(g, b.mat);
      m.castShadow = b.shadow.cast;
      m.receiveShadow = b.shadow.receive;
      m.userData.merged = { ranges: b.ranges, mat: b.mat } satisfies Merged;
      group.add(m);
    }
    this.batches.clear();
  }
}

const mergedOf = (o: Object3D) => o.userData.merged as Merged | undefined;

/** Show some ids in another material, without rebuilding anything. */
export function highlight(group: Group, ids: ReadonlySet<string>, selected: (m: MeshStandardMaterial) => MeshStandardMaterial) {
  for (const o of group.children) {
    const merged = mergedOf(o);
    if (!merged || !(o instanceof Mesh)) continue;
    const g = o.geometry as BufferGeometry;
    g.clearGroups();
    o.material = merged.mat;
    if (!ids.size || !merged.ranges.some((r) => r.id && ids.has(r.id))) continue;
    o.material = [merged.mat, selected(merged.mat)];
    // Neighbouring parts that look the same are drawn together.
    let start = 0, count = 0, look = -1;
    for (const r of merged.ranges) {
      const is = r.id && ids.has(r.id) ? 1 : 0;
      if (is !== look) {
        if (count) g.addGroup(start, count, look);
        start = r.start; count = 0; look = is;
      }
      count += r.count;
    }
    g.addGroup(start, count, look);
  }
}

/** Id of the part a ray hit, if it can be picked. */
export function hitId(hit: Intersection): string | undefined {
  const ranges = mergedOf(hit.object)?.ranges;
  if (!ranges || hit.faceIndex == null) return undefined;
  const at = hit.faceIndex * 3;
  let lo = 0, hi = ranges.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (ranges[m].start <= at) lo = m; else hi = m - 1;
  }
  return ranges[lo].id;
}
