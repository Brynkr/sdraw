import type { BoundaryPoint, FenceSpec, SiteSettings, Level, Material, Opening, PlanRect, Project, Room, RoofSettings, Underlay, Vec2, Wall } from './model';
import {
  DEFAULT_FLOOR_MATERIAL_ID,
  DEFAULT_ROOF_MATERIAL_ID,
  DEFAULT_SLAB_THICKNESS,
  DEFAULT_LEVEL_HEIGHT,
  DEFAULT_WALL_MATERIAL_ID,
  DEFAULT_WALL_THICKNESS,
  createLevel,
  defaultMaterials,
  defaultRoof,
  openingDefaults,
} from './defaults';
import { newId } from './ids';
import { DEFAULT_FENCE, FENCE_HEIGHT_MAX, FENCE_HEIGHT_MIN, fenceDefaultHeight, isFenceType } from './site';
import { clampOpening, ensureCCW, wallLength } from './geometry';

export interface ValidationResult { project: Project; warnings: string[] }

export class ProjectParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectParseError';
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, d: number, min = -Infinity, max = Infinity): number =>
  typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : d;
const str = (v: unknown, d: string): string => (typeof v === 'string' && v.length > 0 ? v : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const color = (v: unknown, d: string): string => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);

function vec(v: unknown): Vec2 | null {
  if (!isObj(v)) return null;
  const x = v.x, y = v.y;
  if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) return null;
  return { x, y };
}

/** Parse JSON text or an already-parsed value into a valid Project. Throws ProjectParseError for unusable input. */
export function parseProjectJson(text: string): ValidationResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new ProjectParseError(`This file is not valid JSON (${(e as Error).message}).`);
  }
  return validateProject(raw);
}

/** Normalise unknown data to a Project: defaults filled in, unknown fields dropped, bad entities skipped (with warnings). */
export function validateProject(input: unknown): ValidationResult {
  const warnings: string[] = [];
  if (!isObj(input)) throw new ProjectParseError('The file does not contain a HouseRotator project (expected a JSON object).');
  if (input.version !== undefined && input.version !== 1) {
    warnings.push(`Unknown project version ${String(input.version)}; trying to read it as version 1.`);
  }
  if (!Array.isArray(input.levels) && !('name' in input)) {
    throw new ProjectParseError('The file does not look like a HouseRotator project (no levels found).');
  }

  // materials
  const materials = defaultMaterials();
  if (isObj(input.materials)) {
    for (const [key, mv] of Object.entries(input.materials)) {
      if (!isObj(mv)) { warnings.push(`Material "${key}" is invalid and was skipped.`); continue; }
      const id = str(mv.id, key);
      const kind = mv.kind === 'wall' || mv.kind === 'floor' || mv.kind === 'roof' || mv.kind === 'any' ? mv.kind : 'any';
      const m: Material = {
        id,
        name: str(mv.name, id),
        color: color(mv.color, '#cccccc'),
        roughness: num(mv.roughness, 0.8, 0, 1),
        kind,
      };
      materials[id] = m;
    }
  }
  const matOr = (v: unknown, fallback: string, where: string): string => {
    if (typeof v === 'string' && materials[v]) return v;
    if (v !== undefined) warnings.push(`${where}: unknown material "${String(v)}" replaced with default.`);
    return fallback;
  };

  const usedIds = new Set<string>();
  const uid = (v: unknown, prefix: string, where: string): string => {
    let id = typeof v === 'string' && v.length > 0 ? v : '';
    if (!id) id = newId(prefix);
    else if (usedIds.has(id)) {
      warnings.push(`${where}: duplicate id "${id}" replaced.`);
      id = newId(prefix);
    }
    usedIds.add(id);
    return id;
  };

  // levels
  const levels: Level[] = [];
  const rawLevels = Array.isArray(input.levels) ? input.levels : [];
  rawLevels.forEach((lv, li) => {
    if (!isObj(lv)) { warnings.push(`Level ${li + 1} is invalid and was skipped.`); return; }
    const lid = uid(lv.id, 'lvl', `Level ${li + 1}`);
    const lname = str(lv.name, `Level ${li + 1}`);
    const height = num(lv.height, DEFAULT_LEVEL_HEIGHT, 0.5, 20);
    const level: Level = {
      id: lid,
      name: lname,
      elevation: num(lv.elevation, 0),
      height,
      slabThickness: num(lv.slabThickness, DEFAULT_SLAB_THICKNESS, 0, 2),
      walls: [],
      openings: [],
      rooms: [],
    };
    if (isObj(lv.lowerRoof)) {
      const lr = lv.lowerRoof;
      const t = lr.type;
      level.lowerRoof = {
        type: t === 'none' || t === 'flat' || t === 'gable' || t === 'hip' || t === 'skillion' || t === 'auto' ? t : 'auto',
        pitchDeg: num(lr.pitchDeg, 15, 1, 80),
      };
      if (typeof lr.materialId === 'string') level.lowerRoof.materialId = matOr(lr.materialId, DEFAULT_ROOF_MATERIAL_ID, `${lname} lower roof`);
    }
    if (isObj(lv.roofOutline) && Array.isArray(lv.roofOutline.rects)) {
      const rects: PlanRect[] = [];
      for (const r of lv.roofOutline.rects.slice(0, 40)) {
        if (!isObj(r)) continue;
        const rect = { x0: num(r.x0, NaN), y0: num(r.y0, NaN), x1: num(r.x1, NaN), y1: num(r.y1, NaN) };
        if (rect.x1 > rect.x0 && rect.y1 > rect.y0) rects.push(rect);
      }
      if (rects.length) level.roofOutline = { rects, overhang: num(lv.roofOutline.overhang, 0.3, 0, 5) };
      else warnings.push(`${lname}: the roof outline is invalid and was skipped.`);
    }
    const wallIds = new Set<string>();
    (Array.isArray(lv.walls) ? lv.walls : []).forEach((wv, wi) => {
      const where = `${lname}, wall ${wi + 1}`;
      if (!isObj(wv)) { warnings.push(`${where} is invalid and was skipped.`); return; }
      const start = vec(wv.start), end = vec(wv.end);
      if (!start || !end) { warnings.push(`${where} has invalid coordinates and was skipped.`); return; }
      const wall: Wall = {
        id: uid(wv.id, 'w', where),
        start, end,
        thickness: num(wv.thickness, DEFAULT_WALL_THICKNESS, 0.01, 2),
        height: num(wv.height, height, 0.1, 20),
        materialId: matOr(wv.materialId, DEFAULT_WALL_MATERIAL_ID, where),
      };
      if (wallLength(wall) < 0.01) { warnings.push(`${where} has zero length and was skipped.`); return; }
      wallIds.add(wall.id);
      level.walls.push(wall);
    });
    (Array.isArray(lv.openings) ? lv.openings : []).forEach((ov, oi) => {
      const where = `${lname}, opening ${oi + 1}`;
      if (!isObj(ov)) { warnings.push(`${where} is invalid and was skipped.`); return; }
      const kind: Opening['kind'] = ov.kind === 'window' ? 'window' : 'door';
      if (ov.kind !== 'door' && ov.kind !== 'window') warnings.push(`${where}: unknown kind, treated as door.`);
      const wallId = typeof ov.wallId === 'string' ? ov.wallId : '';
      if (!wallIds.has(wallId)) { warnings.push(`${where} refers to a missing wall and was skipped.`); return; }
      const d = openingDefaults(kind);
      level.openings.push({
        id: uid(ov.id, 'o', where),
        wallId,
        kind,
        offset: num(ov.offset, 0),
        width: num(ov.width, d.width, 0.05, 20),
        height: num(ov.height, d.height, 0.05, 20),
        sillHeight: num(ov.sillHeight, d.sillHeight, 0, 20),
      });
    });
    // report clamped / overlapping openings (values are kept as stored)
    for (const w of level.walls) {
      const own = level.openings.filter((o) => o.wallId === w.id);
      for (const o of own) {
        const c = clampOpening(o, w);
        if (!c) warnings.push(`${lname}: an opening on a wall is too small or the wall too short; it will not be drawn.`);
        else if (c.clamped) warnings.push(`${lname}: opening ${o.id} does not fit its wall and will be clamped.`);
      }
      const cs = own.map((o) => clampOpening(o, w)).filter((c) => c !== null).sort((p, q) => p!.from - q!.from);
      for (let i = 1; i < cs.length; i++) {
        if (cs[i]!.from < cs[i - 1]!.to - 1e-6) { warnings.push(`${lname}: openings overlap on wall ${w.id}; later ones are trimmed.`); break; }
      }
    }
    (Array.isArray(lv.rooms) ? lv.rooms : []).forEach((rv, ri) => {
      const where = `${lname}, room ${ri + 1}`;
      if (!isObj(rv) || !Array.isArray(rv.polygon)) { warnings.push(`${where} is invalid and was skipped.`); return; }
      const poly = rv.polygon.map(vec);
      if (poly.some((p) => p === null) || poly.length < 3) { warnings.push(`${where} has an invalid polygon and was skipped.`); return; }
      const room: Room = {
        id: uid(rv.id, 'r', where),
        name: str(rv.name, `Room ${ri + 1}`),
        polygon: ensureCCW(poly as Vec2[]),
        floorMaterialId: matOr(rv.floorMaterialId, DEFAULT_FLOOR_MATERIAL_ID, where),
      };
      level.rooms.push(room);
    });
    levels.push(level);
  });
  if (levels.length === 0) {
    warnings.push('The project has no levels; an empty ground floor was added.');
    levels.push(createLevel());
  }

  // underlays
  const underlays: Underlay[] = [];
  (Array.isArray(input.underlays) ? input.underlays : []).forEach((uv, ui) => {
    const where = `Underlay ${ui + 1}`;
    if (!isObj(uv) || typeof uv.dataUrl !== 'string') { warnings.push(`${where} is invalid and was skipped.`); return; }
    const levelId = typeof uv.levelId === 'string' && levels.some((l) => l.id === uv.levelId) ? uv.levelId : levels[0].id;
    if (levelId !== uv.levelId) warnings.push(`${where} referred to a missing level; moved to the first level.`);
    underlays.push({
      id: uid(uv.id, 'u', where),
      levelId,
      name: str(uv.name, `Underlay ${ui + 1}`),
      dataUrl: uv.dataUrl,
      pixelWidth: num(uv.pixelWidth, 1, 1),
      pixelHeight: num(uv.pixelHeight, 1, 1),
      metersPerPixel: num(uv.metersPerPixel, 0.01, 1e-6),
      position: vec(uv.position) ?? { x: 0, y: 0 },
      rotationDeg: num(uv.rotationDeg, 0),
      opacity: num(uv.opacity, 0.5, 0, 1),
      visible: bool(uv.visible, true),
    });
  });

  // roof
  const rr = isObj(input.roof) ? input.roof : {};
  const rd = defaultRoof();
  const roof: RoofSettings = {
    type: rr.type === 'none' || rr.type === 'flat' || rr.type === 'gable' || rr.type === 'hip' ? rr.type : isObj(input.roof) ? rd.type : 'none',
    pitchDeg: num(rr.pitchDeg, rd.pitchDeg, 1, 80),
    overhang: num(rr.overhang, rd.overhang, 0, 5),
    materialId: matOr(rr.materialId, DEFAULT_ROOF_MATERIAL_ID, 'Roof'),
    ridgeAxis: rr.ridgeAxis === 'x' || rr.ridgeAxis === 'y' || rr.ridgeAxis === 'auto' ? rr.ridgeAxis : 'auto',
  };

  let site: SiteSettings | undefined;
  if (isObj(input.site)) {
    const fence = (v: unknown): FenceSpec | null =>
      isObj(v) && isFenceType(v.type)
        ? { type: v.type, height: num(v.height, fenceDefaultHeight(v.type), FENCE_HEIGHT_MIN, FENCE_HEIGHT_MAX) }
        : null;
    const boundary: BoundaryPoint[] = [];
    for (const pv of Array.isArray(input.site.boundary) ? input.site.boundary : []) {
      const p: BoundaryPoint | null = vec(pv);
      if (!p) continue;
      const own = isObj(pv) ? fence(pv.fence) : null;
      boundary.push(own ? { ...p, fence: own } : p);
    }
    if (boundary.length >= 3) {
      site = { boundary, showLine: bool(input.site.showLine, true), fence: fence(input.site.fence) ?? { ...DEFAULT_FENCE } };
    } else warnings.push('The land boundary has fewer than three valid corners and was skipped.');
  }

  const now = new Date().toISOString();
  const meta = isObj(input.meta) ? input.meta : {};
  const project: Project = {
    version: 1,
    name: str(input.name, 'Untitled house'),
    levels,
    materials,
    underlays,
    roof,
    ...(site ? { site } : {}),
    meta: { createdAt: str(meta.createdAt, now), modifiedAt: str(meta.modifiedAt, now) },
  };
  return { project, warnings };
}
