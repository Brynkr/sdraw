import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dxfToWalls, listDxfLayers, guessDxfUnits } from '../dxf';
import { deserializeProject, serializeProject, projectFileName } from '../projectFile';
import { listSamples } from '../../core/samples';
import { createEmptyProject } from '../../core/defaults';
import { ProjectParseError } from '../../core/validate';
import { useStore } from '../../core/store';
import { bboxOfLevel } from '../../core/geometry';

function dxf(entities: string[][]): string {
  const p: string[] = [];
  const g = (c: number | string, v: number | string) => p.push(String(c), String(v));
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$INSUNITS'); g(70, 4); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const e of entities) for (let i = 0; i < e.length; i += 2) g(e[i], e[i + 1]);
  g(0, 'ENDSEC'); g(0, 'EOF');
  return p.join('\n') + '\n';
}
const line = (layer: string, x1: number, y1: number, x2: number, y2: number) =>
  ['0', 'LINE', '8', layer, '10', String(x1), '20', String(y1), '30', '0', '11', String(x2), '21', String(y2), '31', '0'];
const poly = (layer: string, closed: boolean, pts: [number, number][]) => [
  '0', 'LWPOLYLINE', '8', layer, '90', String(pts.length), '70', closed ? '1' : '0',
  ...pts.flatMap(([x, y]) => ['10', String(x), '20', String(y)]),
];
const len = (w: { start: { x: number; y: number }; end: { x: number; y: number } }) =>
  Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
const base = { units: 'mm' as const, thickness: 0.2, height: 2.7 };

describe('dxfToWalls', () => {
  const text = dxf([
    poly('WALLS', true, [[0, 0], [10000, 0], [10000, 8000], [0, 8000]]),
    line('INTERIOR', 5000, 0, 5000, 8000),
    line('FURNITURE', 1000, 1000, 2000, 1000),
  ]);

  it('converts LINE and closed LWPOLYLINE (mm -> m)', () => {
    const walls = dxfToWalls(text, base);
    expect(walls).toHaveLength(6);
    const lens = walls.map(len).sort((a, b) => a - b);
    expect(lens[0]).toBeCloseTo(1, 6);
    expect(lens.filter((l) => Math.abs(l - 10) < 1e-6)).toHaveLength(2);
    expect(lens.filter((l) => Math.abs(l - 8) < 1e-6)).toHaveLength(3);
    expect(walls[0].thickness).toBe(0.2);
    expect(walls[0].height).toBe(2.7);
  });

  it('filters by layer and lists layers', () => {
    expect(listDxfLayers(text).map((l) => l.name)).toEqual(['FURNITURE', 'INTERIOR', 'WALLS']);
    expect(dxfToWalls(text, { ...base, layers: ['WALLS'] })).toHaveLength(4);
    expect(dxfToWalls(text, { ...base, layers: ['INTERIOR', 'WALLS'] })).toHaveLength(5);
    expect(dxfToWalls(text, { ...base, layers: [] })).toHaveLength(0);
  });

  it('skips tiny segments, merges near endpoints, drops duplicates', () => {
    const t = dxf([
      line('0', 0, 0, 3000, 0),
      line('0', 3004, 0, 3004, 3000), // starts 4 mm from previous end -> merged
      line('0', 0, 0, 3000, 0), // duplicate
      line('0', 0, 0, 30, 0), // 3 cm: skipped
    ]);
    const walls = dxfToWalls(t, base);
    expect(walls).toHaveLength(2);
    expect(walls[0].end).toEqual(walls[1].start);
  });

  it('respects units and guesses them', () => {
    const t = dxf([line('0', 0, 0, 5000, 0)]);
    expect(len(dxfToWalls(t, { ...base, units: 'cm' })[0])).toBeCloseTo(50, 6);
    expect(len(dxfToWalls(t, { ...base, units: 'ft' })[0])).toBeCloseTo(5000 * 0.3048, 6);
    expect(guessDxfUnits(t)).toBe('mm');
  });

  it('opens the bundled fixture', () => {
    const fx = readFileSync('samples/test-plan.dxf', 'utf8');
    expect(listDxfLayers(fx).map((l) => l.name)).toContain('INTERIOR');
    expect(dxfToWalls(fx, { ...base, layers: ['WALLS', 'INTERIOR'] })).toHaveLength(6);
  });
});

describe('DXF dialog code path', () => {
  it('guesses mm from the fixture, imports through the store as metres', () => {
    const fx = readFileSync('samples/test-plan.dxf', 'utf8');
    const units = guessDxfUnits(fx);
    expect(units).toBe('mm');
    const layers = listDxfLayers(fx).map((l) => l.name);
    expect(layers).toEqual(expect.arrayContaining(['WALLS', 'INTERIOR', 'FURNITURE']));
    const walls = dxfToWalls(fx, { units, layers, thickness: 0.2, height: 2.7 });
    useStore.getState().newProject('dxf');
    useStore.getState().addWalls(walls);
    const lvl = useStore.getState().doc.project.levels[0];
    expect(lvl.walls).toHaveLength(7); // 4 outer + 2 interior + 1 furniture line
    const b = bboxOfLevel(lvl)!;
    expect(b.max.x - b.min.x).toBeCloseTo(10 + 0.2, 1);
    expect(b.max.y - b.min.y).toBeCloseTo(8 + 0.2, 1);
    expect(lvl.walls.every((w) => w.height === 2.7 && w.thickness === 0.2)).toBe(true);
    useStore.getState().undo();
    expect(useStore.getState().doc.project.levels[0].walls).toHaveLength(0);
  });
});

describe('projectFile', () => {
  it('round-trips a sample', () => {
    const p = listSamples()[1].load();
    const { project, warnings } = deserializeProject(serializeProject(p));
    expect(warnings).toEqual([]);
    expect(project.levels.length).toBe(p.levels.length);
    expect(project.levels[0].walls.length).toBe(p.levels[0].walls.length);
    expect(project.name).toBe(p.name);
  });
  it('rejects garbage with a readable error', () => {
    expect(() => deserializeProject('not json')).toThrow(ProjectParseError);
    expect(() => deserializeProject('')).toThrow(/empty/);
    expect(() => deserializeProject('[1,2]')).toThrow(ProjectParseError);
  });
  it('names files', () => {
    expect(projectFileName(createEmptyProject().name)).toBe('Untitled-house.house.json');
    expect(projectFileName('My: house')).toBe('My-house.house.json');
  });
});
