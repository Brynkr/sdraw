// Converts between an SDraw drawing (millimetres, shapes on layers and storeys) and a
// HouseRotator project (metres, storeys of walls/openings/rooms). The HouseRotator core
// builds all 3D geometry from the project, and every importer (PDF detection, DXF,
// .house.json) produces one, so these two functions are the bridge between the apps.

import type { Doc, Level as SLevel, OpeningShape, RoomShape, Shape, WallShape, BoundaryShape } from '../model';
import {
  openingGeom, openingHeights, layerShown, newDoc, newId, defaultStyles, wallMaterial, roomFloor,
} from '../model';
import type { Level, Opening, Project, Room, Underlay, Vec2, Wall } from '../hr/core/model';
import { ensureCCW, polygonArea } from '../hr/core/geometry';
import type { Units } from '../units';

const M = 0.001; // mm -> m
const MM = 1000; // m -> mm
const v = (p: { x: number; y: number }): Vec2 => ({ x: p.x * M, y: p.y * M });
const vmm = (p: { x: number; y: number }) => ({ x: p.x * MM, y: p.y * MM });

export interface Converted {
  project: Project;
  /** Openings exported as doors that are really plain openings (no door leaf in 3D). */
  plainOpenings: Set<string>;
  /** The boundary shape the site came from, if any. */
  siteId?: string;
}

/** Everything on shown layers goes into the project; hide a layer to leave it out of 3D. */
export function toHouseProject(doc: Doc, name: string): Converted {
  const plainOpenings = new Set<string>();
  const shown = doc.shapes.filter((s) => layerShown(doc, s));
  const levels: Level[] = doc.levels.map((lv) => {
    const onLevel = (s: Shape) => s.level === lv.id;
    const level: Level = {
      id: lv.id, name: lv.name, elevation: lv.elevation * M, height: lv.height * M, slabThickness: lv.slab * M,
      walls: [], openings: [], rooms: [],
    };
    if (lv.lowerRoof) level.lowerRoof = { ...lv.lowerRoof };
    if (lv.roofOutline) {
      level.roofOutline = {
        rects: lv.roofOutline.rects.map((r) => ({ x0: r.x0 * M, y0: r.y0 * M, x1: r.x1 * M, y1: r.y1 * M })),
        overhang: lv.roofOutline.overhang * M,
      };
    }
    const wallIds = new Set<string>();
    for (const w of shown.filter((s): s is WallShape => s.type === 'wall' && onLevel(s))) {
      if (Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) < 1) continue;
      const wall: Wall = {
        id: w.id, start: v(w.a), end: v(w.b), thickness: w.thickness * M,
        height: (w.height ?? lv.height) * M, materialId: wallMaterial(w),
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
    for (const r of shown.filter((s): s is RoomShape => s.type === 'room' && onLevel(s))) {
      if (r.pts.length < 3) continue;
      const polygon = ensureCCW(r.pts.map(v));
      if (polygonArea(polygon) < 1e-4) continue;
      const room: Room = { id: r.id, name: r.name || 'Room', polygon, floorMaterialId: roomFloor(r) };
      level.rooms.push(room);
    }
    return level;
  });

  const underlays: Underlay[] = doc.underlays.map((u) => ({
    id: u.id, levelId: u.level, name: u.name, dataUrl: u.dataUrl, pixelWidth: u.pixelWidth, pixelHeight: u.pixelHeight,
    metersPerPixel: u.mmPerPixel * M, position: v(u), rotationDeg: u.rotation, opacity: u.opacity, visible: u.visible,
  }));

  const now = new Date().toISOString();
  const project: Project = {
    version: 1,
    name,
    levels,
    materials: JSON.parse(JSON.stringify(doc.materials)),
    underlays,
    roof: { type: doc.roof.type, pitchDeg: doc.roof.pitch, overhang: doc.roof.overhang * M, materialId: doc.roof.material, ridgeAxis: doc.roof.ridge },
    meta: { createdAt: now, modifiedAt: now },
  };
  // The land boundary (the first one, if several were drawn) becomes the project's site.
  const site = shown.find((s): s is BoundaryShape => s.type === 'boundary' && s.pts.length >= 3);
  if (site) {
    project.site = {
      showLine: site.showLine,
      fence: { type: site.fence.type, height: site.fence.height * M },
      boundary: site.pts.map((b) => ({ ...v(b), ...(b.fence ? { fence: { type: b.fence.type, height: b.fence.height * M } } : {}) })),
    };
  }
  return { project, plainOpenings, siteId: site?.id };
}

/**
 * Build an SDraw drawing from a HouseRotator project (opened .house.json, PDF detection,
 * DXF import...). Walls go on the "Walls" layer, rooms on "Rooms", one SDraw storey per level.
 */
export function fromHouseProject(project: Project, units: Units = 'mm'): Doc {
  const doc = newDoc(units);
  const layer = (name: string) => doc.layers.find((l) => l.name === name)!.id;
  const wallsLayer = layer('Walls'), roomsLayer = layer('Rooms');
  const styles = defaultStyles();
  doc.levels = project.levels.map((l): SLevel => {
    const lv: SLevel = { id: l.id || newId(), name: l.name, elevation: l.elevation * MM, height: l.height * MM, slab: l.slabThickness * MM };
    if (l.lowerRoof) lv.lowerRoof = { ...l.lowerRoof };
    if (l.roofOutline) {
      lv.roofOutline = {
        rects: l.roofOutline.rects.map((r) => ({ x0: r.x0 * MM, y0: r.y0 * MM, x1: r.x1 * MM, y1: r.y1 * MM })),
        overhang: l.roofOutline.overhang * MM,
      };
    }
    return lv;
  });
  if (!doc.levels.length) doc.levels = newDoc(units).levels;
  doc.activeLevel = doc.levels[0].id;

  project.levels.forEach((l, i) => {
    const level = doc.levels[i].id;
    for (const r of l.rooms) {
      doc.shapes.push({
        id: r.id, type: 'room', layer: roomsLayer, level, style: { ...styles.room },
        pts: r.polygon.map(vmm), name: r.name, floor: r.floorMaterialId,
      });
    }
    for (const w of l.walls) {
      const s: WallShape = {
        id: w.id, type: 'wall', layer: wallsLayer, level, style: { ...styles.wall },
        a: vmm(w.start), b: vmm(w.end), thickness: w.thickness * MM, material: w.materialId,
      };
      if (Math.abs(w.height - l.height) > 1e-6) s.height = w.height * MM;
      doc.shapes.push(s);
    }
    for (const o of l.openings) {
      doc.shapes.push({
        id: o.id, type: 'opening', layer: wallsLayer, level, style: { ...styles.opening },
        kind: o.kind, wall: o.wallId, t: o.offset * MM, width: o.width * MM,
        height: o.height * MM, sill: o.sillHeight * MM, hinge: 'start', side: 1,
      });
    }
  });

  doc.materials = JSON.parse(JSON.stringify(project.materials));
  doc.roof = {
    type: project.roof.type, pitch: project.roof.pitchDeg, overhang: project.roof.overhang * MM,
    material: project.roof.materialId, ridge: project.roof.ridgeAxis,
  };
  if (project.site) {
    doc.shapes.unshift({
      id: newId(), type: 'boundary', layer: layer('Site'), level: doc.levels[0].id, style: { ...styles.boundary },
      showLine: project.site.showLine,
      fence: { type: project.site.fence.type, height: project.site.fence.height * MM },
      pts: project.site.boundary.map((b) => ({ ...vmm(b), ...(b.fence ? { fence: { type: b.fence.type, height: b.fence.height * MM } } : {}) })),
    });
  }
  doc.underlays = project.underlays.map((u) => ({
    id: u.id, level: doc.levels.some((l) => l.id === u.levelId) ? u.levelId : doc.levels[0].id, name: u.name,
    dataUrl: u.dataUrl, pixelWidth: u.pixelWidth, pixelHeight: u.pixelHeight, mmPerPixel: u.metersPerPixel * MM,
    x: u.position.x * MM, y: u.position.y * MM, rotation: u.rotationDeg, opacity: u.opacity, visible: u.visible,
  }));
  return doc;
}
