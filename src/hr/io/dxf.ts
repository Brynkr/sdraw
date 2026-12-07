import DxfParser from 'dxf-parser';
import type { Vec2, Wall } from '../core/model';

/** A wall to create: ends plus any other wall fields (was HouseRotator's store type). */
export type WallInput = { start: Vec2; end: Vec2 } & Partial<Omit<Wall, 'id' | 'start' | 'end'>>;

export type DxfUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft';
export const DXF_UNITS: { id: DxfUnit; label: string; toMetres: number }[] = [
  { id: 'mm', label: 'Millimetres (mm)', toMetres: 0.001 },
  { id: 'cm', label: 'Centimetres (cm)', toMetres: 0.01 },
  { id: 'm', label: 'Metres (m)', toMetres: 1 },
  { id: 'in', label: 'Inches (in)', toMetres: 0.0254 },
  { id: 'ft', label: 'Feet (ft)', toMetres: 0.3048 },
];

export interface DxfWallOptions {
  units: DxfUnit;
  /** Layer names to include; undefined = all layers. */
  layers?: string[];
  thickness: number;
  height: number;
  materialId?: string;
}

export const MIN_SEGMENT = 0.05; // m
export const MERGE_TOLERANCE = 0.01; // m

interface P { x: number; y: number }
interface Seg { a: P; b: P; layer: string }

// tiny cache so the dialog (layers, guess, preview) parses once
let cacheText: string | null = null;
let cacheValue: ReturnType<DxfParser['parseSync']> | null = null;

function parse(text: string) {
  if (cacheText === text && cacheValue) return cacheValue;
  let dxf;
  try {
    dxf = new DxfParser().parseSync(text);
  } catch (e) {
    throw new Error(`Could not read this DXF file (${(e as Error).message}).`);
  }
  if (!dxf || !dxf.entities) throw new Error('This DXF file contains no drawing entities.');
  cacheText = text;
  cacheValue = dxf;
  return dxf;
}

function rawSegments(text: string): Seg[] {
  const dxf = parse(text);
  const segs: Seg[] = [];
  for (const e of dxf.entities as any[]) {
    const layer = String(e.layer ?? '0');
    if (e.type === 'LINE') {
      const v = e.vertices;
      if (v && v.length >= 2) segs.push({ a: { x: v[0].x, y: v[0].y }, b: { x: v[1].x, y: v[1].y }, layer });
    } else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      if (e.type === 'POLYLINE' && (e.isPolyfaceMesh || e.is3dPolygonMesh)) continue;
      const v: P[] = (e.vertices ?? []).filter((p: any) => p && isFinite(p.x) && isFinite(p.y));
      for (let i = 0; i + 1 < v.length; i++) segs.push({ a: { x: v[i].x, y: v[i].y }, b: { x: v[i + 1].x, y: v[i + 1].y }, layer });
      if (e.shape && v.length > 2) segs.push({ a: { x: v[v.length - 1].x, y: v[v.length - 1].y }, b: { x: v[0].x, y: v[0].y }, layer });
    }
  }
  return segs;
}

/** Layers that contain line-like entities, with entity-segment counts. */
export function listDxfLayers(text: string): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const s of rawSegments(text)) counts.set(s.layer, (counts.get(s.layer) ?? 0) + 1);
  return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Guess drawing units from $INSUNITS, falling back to the drawing extent. */
export function guessDxfUnits(text: string): DxfUnit {
  const dxf = parse(text);
  const code = Number((dxf.header as any)?.['$INSUNITS']);
  const byCode: Record<number, DxfUnit> = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };
  if (byCode[code]) return byCode[code];
  const segs = rawSegments(text);
  if (!segs.length) return 'mm';
  let max = 0;
  for (const s of segs) max = Math.max(max, Math.abs(s.a.x), Math.abs(s.a.y), Math.abs(s.b.x), Math.abs(s.b.y));
  const span = (() => {
    let minX = Infinity, maxX = -Infinity;
    for (const s of segs) { minX = Math.min(minX, s.a.x, s.b.x); maxX = Math.max(maxX, s.a.x, s.b.x); }
    return maxX - minX;
  })();
  const ref = Math.max(span, 1e-9);
  if (ref > 1000) return 'mm';
  if (ref > 100) return 'cm';
  void max;
  return 'm';
}

/**
 * Convert DXF LINE / LWPOLYLINE / POLYLINE entities to walls (metres).
 * - segments shorter than 5 cm are skipped, endpoints within 1 cm merged, duplicates dropped
 * - DXF is Y-up, the plan is Y-down: Y is flipped, and the drawing is shifted so its min corner is at (0,0)
 */
export function dxfToWalls(text: string, opts: DxfWallOptions): WallInput[] {
  const k = DXF_UNITS.find((u) => u.id === opts.units)?.toMetres ?? 1;
  const allow = opts.layers ? new Set(opts.layers) : null;
  const segs = rawSegments(text).filter((s) => !allow || allow.has(s.layer));
  if (!segs.length) return [];

  let minX = Infinity, maxY = -Infinity;
  for (const s of segs) {
    minX = Math.min(minX, s.a.x, s.b.x);
    maxY = Math.max(maxY, s.a.y, s.b.y);
  }
  const conv = (p: P): P => ({ x: (p.x - minX) * k, y: (maxY - p.y) * k });

  // merge endpoints: representatives found through a spatial hash
  const reps: P[] = [];
  const buckets = new Map<string, number[]>();
  const cell = MERGE_TOLERANCE * 2;
  const key = (cx: number, cy: number) => `${cx},${cy}`;
  const repFor = (p: P): number => {
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const i of buckets.get(key(cx + dx, cy + dy)) ?? []) {
          if (Math.hypot(reps[i].x - p.x, reps[i].y - p.y) <= MERGE_TOLERANCE) return i;
        }
      }
    }
    reps.push(p);
    const kk = key(cx, cy);
    const list = buckets.get(kk);
    if (list) list.push(reps.length - 1); else buckets.set(kk, [reps.length - 1]);
    return reps.length - 1;
  };

  const seen = new Set<string>();
  const walls: WallInput[] = [];
  for (const s of segs) {
    const a = conv(s.a), b = conv(s.b);
    if (Math.hypot(b.x - a.x, b.y - a.y) < MIN_SEGMENT) continue;
    const ia = repFor(a), ib = repFor(b);
    if (ia === ib) continue;
    const id = ia < ib ? `${ia}-${ib}` : `${ib}-${ia}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const w: WallInput = {
      start: { ...reps[ia] },
      end: { ...reps[ib] },
      thickness: opts.thickness,
      height: opts.height,
    };
    if (opts.materialId) w.materialId = opts.materialId;
    walls.push(w);
  }
  return walls;
}
