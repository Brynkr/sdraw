// Converts an SDraw drawing (millimetres) into a HouseRotator project (metres),
// so the vendored HouseRotator core can build 3D geometry from it.

import type { Doc, OpeningShape, Shape, WallShape } from '../model';
import { openingGeom, openingHeights, model3d, isVisible } from '../model';
import type { Level, Opening, Project, Room, Vec2, Wall } from '../hr/core/model';
import { createLevel, defaultMaterials, DEFAULT_FLOOR_MATERIAL_ID, DEFAULT_ROOF_MATERIAL_ID, DEFAULT_WALL_MATERIAL_ID } from '../hr/core/defaults';
import { ensureCCW, polygonArea } from '../hr/core/geometry';

const M = 0.001; // mm -> m
const v = (p: { x: number; y: number }): Vec2 => ({ x: p.x * M, y: p.y * M });

export interface Converted {
  project: Project;
  /** Openings exported as doors that are really plain openings (no door leaf in 3D). */
  plainOpenings: Set<string>;
}

/** Points of a closed shape marked as a room, in mm. */
export function roomPolygon(s: Shape): { x: number; y: number }[] | null {
  if (s.type === 'rect' && s.room) {
    return [{ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y }, { x: s.x + s.w, y: s.y + s.h }, { x: s.x, y: s.y + s.h }];
  }
  if (s.type === 'poly' && s.room && s.closed && s.pts.length >= 3) return s.pts;
  return null;
}

/** Everything on visible layers goes into 3D; hide a layer to leave it out. */
export function toHouseProject(doc: Doc, name: string): Converted {
  const m3 = model3d(doc);
  const level: Level = createLevel('Ground floor', 0, m3.wallHeight * M);
  const plainOpenings = new Set<string>();
  const shapes = doc.shapes.filter((s) => isVisible(doc, s));

  const walls = shapes.filter((s): s is WallShape => s.type === 'wall');
  const wallIds = new Set<string>();
  for (const w of walls) {
    if (Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) < 1) continue;
    const wall: Wall = {
      id: w.id, start: v(w.a), end: v(w.b), thickness: w.thickness * M,
      height: (w.height ?? m3.wallHeight) * M, materialId: DEFAULT_WALL_MATERIAL_ID,
    };
    level.walls.push(wall);
    wallIds.add(w.id);
  }

  // Openings follow their wall, whatever layer the opening itself is on.
  for (const o of doc.shapes.filter((s): s is OpeningShape => s.type === 'opening' && wallIds.has(s.wall))) {
    const g = openingGeom(doc, o);
    if (!g) continue;
    const h = openingHeights(o);
    const op: Opening = {
      id: o.id, wallId: o.wall, kind: o.kind === 'window' ? 'window' : 'door',
      offset: g.t * M, width: g.w * M, height: h.height * M, sillHeight: h.sill * M,
    };
    if (o.kind === 'opening') plainOpenings.add(o.id);
    level.openings.push(op);
  }

  for (const s of shapes) {
    const poly = roomPolygon(s);
    if (!poly) continue;
    const polygon = ensureCCW(poly.map(v));
    if (polygonArea(polygon) < 1e-4) continue;
    const room: Room = {
      id: s.id, name: (s.type === 'rect' || s.type === 'poly') && s.room?.name ? s.room.name : 'Room',
      polygon, floorMaterialId: DEFAULT_FLOOR_MATERIAL_ID,
    };
    level.rooms.push(room);
  }

  const now = new Date().toISOString();
  const project: Project = {
    version: 1,
    name,
    levels: [level],
    materials: defaultMaterials(),
    underlays: [],
    roof: {
      type: m3.roof, pitchDeg: m3.roofPitch, overhang: m3.roofOverhang * M,
      materialId: DEFAULT_ROOF_MATERIAL_ID, ridgeAxis: 'auto',
    },
    meta: { createdAt: now, modifiedAt: now },
  };
  return { project, plainOpenings };
}
