/**
 * Generates samples/*.house.json. Run: npm run samples:generate
 * (bundles this file with esbuild, then runs it with node)
 */
import { writeFileSync } from 'node:fs';
import { defaultMaterials } from '../src/core/defaults';
import type { Level, Opening, Project, Room, Vec2, Wall } from '../src/core/model';

const EXT = 0.25;
const INT = 0.1;

function level(id: string, name: string, elevation: number, height: number): Level {
  return { id, name, elevation, height, slabThickness: 0.2, walls: [], openings: [], rooms: [] };
}
function wall(l: Level, id: string, x0: number, y0: number, x1: number, y1: number, ext: boolean, mat = 'mat-plaster'): void {
  l.walls.push({
    id, start: { x: x0, y: y0 }, end: { x: x1, y: y1 },
    thickness: ext ? EXT : INT, height: l.height, materialId: ext ? mat : 'mat-plaster',
  } as Wall);
}
let oc = 0;
function door(l: Level, wallId: string, offset: number, width = 0.9): void {
  l.openings.push({ id: `${wallId}-d${++oc}`, wallId, kind: 'door', offset, width, height: 2.1, sillHeight: 0 } as Opening);
}
function win(l: Level, wallId: string, offset: number, width = 1.2, height = 1.2, sill = 0.9): void {
  l.openings.push({ id: `${wallId}-n${++oc}`, wallId, kind: 'window', offset, width, height, sillHeight: sill } as Opening);
}
function room(l: Level, id: string, name: string, x0: number, y0: number, x1: number, y1: number, floor: string): void {
  const polygon: Vec2[] = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  l.rooms.push({ id, name, polygon, floorMaterialId: floor } as Room);
}
function project(name: string, levels: Level[], pitch: number): Project {
  return {
    version: 1, name, levels, materials: defaultMaterials(), underlays: [],
    roof: { type: 'gable', pitchDeg: pitch, overhang: 0.4, materialId: 'mat-slate', ridgeAxis: 'auto' },
    meta: { createdAt: '2026-01-01T00:00:00.000Z', modifiedAt: '2026-01-01T00:00:00.000Z' },
  };
}

/* ---------------- Bungalow 12 x 9 ---------------- */
function bungalow(): Project {
  const g = level('lvl-ground', 'Ground floor', 0, 2.7);
  wall(g, 'w-s', 0, 0, 12, 0, true, 'mat-brick');
  wall(g, 'w-e', 12, 0, 12, 9, true, 'mat-brick');
  wall(g, 'w-n', 12, 9, 0, 9, true, 'mat-brick');
  wall(g, 'w-w', 0, 9, 0, 0, true, 'mat-brick');
  wall(g, 'i-h', 0, 5, 12, 5, false);
  wall(g, 'i-lk', 6.5, 0, 6.5, 5, false);
  wall(g, 'i-b1', 4.5, 5, 4.5, 9, false);
  wall(g, 'i-b2', 8, 5, 8, 9, false);
  // south (front)
  win(g, 'w-s', 1.8, 1.8); door(g, 'w-s', 4.5, 1.0); win(g, 'w-s', 9.25, 1.5);
  // east
  win(g, 'w-e', 2.5); win(g, 'w-e', 7, 0.8, 0.6, 1.5);
  // north (offset measured from x=12 westwards)
  win(g, 'w-n', 2, 0.8, 0.6, 1.5); win(g, 'w-n', 5.75); win(g, 'w-n', 9.75);
  // west (offset measured from y=9 southwards)
  win(g, 'w-w', 2); win(g, 'w-w', 6.5, 1.5);
  // interior doors
  door(g, 'i-h', 2.0); door(g, 'i-h', 5.5); door(g, 'i-h', 10.0, 0.8);
  door(g, 'i-lk', 2.5, 1.2);
  room(g, 'r-living', 'Living room', 0, 0, 6.5, 5, 'mat-oak');
  room(g, 'r-kitchen', 'Kitchen', 6.5, 0, 12, 5, 'mat-tile');
  room(g, 'r-bed1', 'Bedroom 1', 0, 5, 4.5, 9, 'mat-carpet');
  room(g, 'r-bed2', 'Bedroom 2', 4.5, 5, 8, 9, 'mat-carpet');
  room(g, 'r-bath', 'Bathroom', 8, 5, 12, 9, 'mat-tile');
  return project('Bungalow', [g], 28);
}

/* ---------------- Family house 10 x 8, two storeys ---------------- */
function family(): Project {
  const g = level('lvl-ground', 'Ground floor', 0, 2.6);
  wall(g, 'w-s', 0, 0, 10, 0, true);
  wall(g, 'w-e', 10, 0, 10, 8, true);
  wall(g, 'w-n', 10, 8, 0, 8, true);
  wall(g, 'w-w', 0, 8, 0, 0, true);
  wall(g, 'i-v', 6, 0, 6, 8, false);
  wall(g, 'i-h', 6, 3.5, 10, 3.5, false);
  win(g, 'w-s', 3, 2.0); door(g, 'w-s', 8, 1.0);
  win(g, 'w-e', 1.75, 0.6, 0.6, 1.4); win(g, 'w-e', 5.75, 1.5);
  win(g, 'w-n', 2, 1.5); win(g, 'w-n', 7, 2.0);
  win(g, 'w-w', 4, 1.8);
  door(g, 'i-v', 1.75); door(g, 'i-v', 5.75, 1.2);
  door(g, 'i-h', 2.0);
  room(g, 'r-living', 'Living room', 0, 0, 6, 8, 'mat-oak');
  room(g, 'r-hall', 'Hall', 6, 0, 10, 3.5, 'mat-tile');
  room(g, 'r-kitchen', 'Kitchen / dining', 6, 3.5, 10, 8, 'mat-tile');

  const f = level('lvl-first', 'First floor', 2.6, 2.5);
  wall(f, 'w-s', 0, 0, 10, 0, true);
  wall(f, 'w-e', 10, 0, 10, 8, true);
  wall(f, 'w-n', 10, 8, 0, 8, true);
  wall(f, 'w-w', 0, 8, 0, 0, true);
  wall(f, 'i-c1', 0, 3.5, 10, 3.5, false);
  wall(f, 'i-c2', 0, 4.5, 10, 4.5, false);
  wall(f, 'i-s', 5, 0, 5, 3.5, false);
  wall(f, 'i-n', 5, 4.5, 5, 8, false);
  win(f, 'w-s', 2.5, 1.4); win(f, 'w-s', 7.5, 0.6, 0.6, 1.3);
  win(f, 'w-e', 2, 0.6, 0.6, 1.3); win(f, 'w-e', 4, 0.8); win(f, 'w-e', 6.25);
  win(f, 'w-n', 2.5, 1.4); win(f, 'w-n', 7.5, 1.4);
  win(f, 'w-w', 1.75); win(f, 'w-w', 6);
  door(f, 'i-c1', 2.5); door(f, 'i-c1', 7.5, 0.8);
  door(f, 'i-c2', 2.5); door(f, 'i-c2', 7.5);
  room(f, 'r-bed1', 'Master bedroom', 0, 0, 5, 3.5, 'mat-carpet');
  room(f, 'r-bath', 'Bathroom', 5, 0, 10, 3.5, 'mat-tile');
  room(f, 'r-land', 'Landing', 0, 3.5, 10, 4.5, 'mat-oak');
  room(f, 'r-bed2', 'Bedroom 2', 0, 4.5, 5, 8, 'mat-carpet');
  room(f, 'r-bed3', 'Bedroom 3', 5, 4.5, 10, 8, 'mat-carpet');
  return project('Family house', [g, f], 35);
}

writeFileSync('samples/bungalow.house.json', JSON.stringify(bungalow(), null, 2) + '\n');
writeFileSync('samples/family-house.house.json', JSON.stringify(family(), null, 2) + '\n');
console.log('samples written');
