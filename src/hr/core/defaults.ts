import type { Level, Material, Opening, Project, RoofSettings, Wall } from './model';
import { newId } from './ids';

export const DEFAULT_MATERIALS: Material[] = [
  { id: 'mat-plaster', name: 'Plaster white', color: '#f2efe8', roughness: 0.9, kind: 'wall' },
  { id: 'mat-brick', name: 'Brick red', color: '#a8553f', roughness: 0.85, kind: 'wall' },
  { id: 'mat-timber', name: 'Timber', color: '#b58b5a', roughness: 0.7, kind: 'wall' },
  { id: 'mat-concrete', name: 'Concrete', color: '#9a9a96', roughness: 0.95, kind: 'any' },
  { id: 'mat-slate', name: 'Slate roof', color: '#4a5260', roughness: 0.6, kind: 'roof' },
  { id: 'mat-oak', name: 'Oak floor', color: '#c49a62', roughness: 0.55, kind: 'floor' },
  { id: 'mat-tile', name: 'Tile', color: '#d8d4cc', roughness: 0.35, kind: 'floor' },
  { id: 'mat-carpet', name: 'Carpet', color: '#8c8f9a', roughness: 1, kind: 'floor' },
  { id: 'mat-glass', name: 'Window glass', color: '#a9d3e8', roughness: 0.05, kind: 'any' },
];

export const DEFAULT_WALL_MATERIAL_ID = 'mat-plaster';
export const DEFAULT_FLOOR_MATERIAL_ID = 'mat-oak';
export const DEFAULT_ROOF_MATERIAL_ID = 'mat-slate';

export const DEFAULT_EXTERIOR_THICKNESS = 0.25;
export const DEFAULT_WALL_THICKNESS = 0.2;
export const DEFAULT_INTERIOR_THICKNESS = 0.1;
export const DEFAULT_LEVEL_HEIGHT = 2.7;
export const DEFAULT_SLAB_THICKNESS = 0.2;

export function defaultMaterials(): Record<string, Material> {
  const out: Record<string, Material> = {};
  for (const m of DEFAULT_MATERIALS) out[m.id] = { ...m };
  return out;
}

export function defaultRoof(): RoofSettings {
  return { type: 'gable', pitchDeg: 30, overhang: 0.3, materialId: DEFAULT_ROOF_MATERIAL_ID, ridgeAxis: 'auto' };
}

export function createLevel(name = 'Ground floor', elevation = 0, height = DEFAULT_LEVEL_HEIGHT): Level {
  return {
    id: newId('lvl'),
    name,
    elevation,
    height,
    slabThickness: DEFAULT_SLAB_THICKNESS,
    walls: [],
    openings: [],
    rooms: [],
  };
}

export function createEmptyProject(name = 'Untitled house'): Project {
  const now = new Date().toISOString();
  return {
    version: 1,
    name,
    levels: [createLevel()],
    materials: defaultMaterials(),
    underlays: [],
    roof: { ...defaultRoof(), type: 'none' },
    meta: { createdAt: now, modifiedAt: now },
  };
}

/** True when the project has no walls and no rooms on any level. */
export function isProjectEmpty(p: Project): boolean {
  return p.levels.every((l) => l.walls.length === 0 && l.rooms.length === 0);
}

export function openingDefaults(kind: Opening['kind']): Pick<Opening, 'width' | 'height' | 'sillHeight'> {
  return kind === 'door'
    ? { width: 0.9, height: 2.1, sillHeight: 0 }
    : { width: 1.2, height: 1.2, sillHeight: 0.9 };
}

export function wallDefaults(levelHeight = DEFAULT_LEVEL_HEIGHT): Pick<Wall, 'thickness' | 'height' | 'materialId'> {
  return { thickness: DEFAULT_WALL_THICKNESS, height: levelHeight, materialId: DEFAULT_WALL_MATERIAL_ID };
}
