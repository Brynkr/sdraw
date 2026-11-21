import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../defaults';
import { ProjectParseError, parseProjectJson, validateProject } from '../validate';
import { listSamples } from '../samples';
import { computeLowerRoof, uncoveredRegions } from '../roofs';

describe('validateProject', () => {
  it('round-trips an empty project with no warnings', () => {
    const p = createEmptyProject('X');
    const r = validateProject(JSON.parse(JSON.stringify(p)));
    expect(r.warnings).toEqual([]);
    expect(r.project.name).toBe('X');
    expect(r.project.levels).toHaveLength(1);
  });
  it('fills defaults and drops unknown fields', () => {
    const r = validateProject({
      name: 'A', bogus: 1,
      levels: [{ id: 'l', name: 'G', walls: [{ id: 'w', start: { x: 0, y: 0 }, end: { x: 4, y: 0 }, extra: true }] }],
    });
    const w = r.project.levels[0].walls[0];
    expect(w.thickness).toBe(0.2);
    expect(w.height).toBe(2.7);
    expect(w.materialId).toBe('mat-plaster');
    expect('extra' in w).toBe(false);
    expect('bogus' in r.project).toBe(false);
    expect(r.project.materials['mat-brick']).toBeDefined();
  });
  it('skips invalid entities with warnings', () => {
    const r = validateProject({
      name: 'A',
      levels: [{
        id: 'l', name: 'G',
        walls: [{ id: 'w', start: { x: 0, y: 0 }, end: { x: 4, y: 0 } }, { id: 'bad', start: { x: 'a' }, end: null }, { id: 'zero', start: { x: 1, y: 1 }, end: { x: 1, y: 1 } }],
        openings: [{ id: 'o1', wallId: 'w', kind: 'window', offset: 2 }, { id: 'o2', wallId: 'missing', kind: 'door', offset: 1 }],
        rooms: [{ id: 'r', polygon: [{ x: 0, y: 0 }] }],
      }],
    });
    expect(r.project.levels[0].walls).toHaveLength(1);
    expect(r.project.levels[0].openings).toHaveLength(1);
    expect(r.project.levels[0].openings[0].width).toBe(1.2);
    expect(r.project.levels[0].rooms).toHaveLength(0);
    expect(r.warnings.length).toBeGreaterThanOrEqual(4);
  });
  it('warns about unknown materials and clamped openings', () => {
    const r = validateProject({
      name: 'A',
      levels: [{ id: 'l', name: 'G', walls: [{ id: 'w', start: { x: 0, y: 0 }, end: { x: 2, y: 0 }, materialId: 'nope' }], openings: [{ id: 'o', wallId: 'w', kind: 'door', offset: 1.9 }] }],
    });
    expect(r.project.levels[0].walls[0].materialId).toBe('mat-plaster');
    expect(r.warnings.some((w) => /unknown material/.test(w))).toBe(true);
    expect(r.warnings.some((w) => /clamped/.test(w))).toBe(true);
  });
  it('adds a level when none exist', () => {
    const r = validateProject({ name: 'A', levels: [] });
    expect(r.project.levels).toHaveLength(1);
    expect(r.warnings.length).toBe(1);
  });
  it('throws readable errors for unusable input', () => {
    expect(() => validateProject(42)).toThrow(ProjectParseError);
    expect(() => validateProject([])).toThrow(ProjectParseError);
    expect(() => validateProject({ foo: 1 })).toThrow(ProjectParseError);
    expect(() => parseProjectJson('{nope')).toThrow(/not valid JSON/);
  });
});

describe('samples', () => {
  for (const s of listSamples()) {
    it(`${s.id} validates with zero warnings`, () => {
      const r = validateProject(JSON.parse(JSON.stringify(s.load())));
      expect(r.warnings).toEqual([]);
      expect(r.project.levels.every((l) => l.walls.length > 0)).toBe(true);
    });
  }
  it('family house has two levels, bungalow one', () => {
    const m = Object.fromEntries(listSamples().map((s) => [s.id, s.load()]));
    expect(m['family-house'].levels).toHaveLength(2);
    expect(m.bungalow.levels).toHaveLength(1);
    expect(m.bungalow.roof.type).toBe('gable');
  });
  it('lowerRoof: old files stay valid; the field round-trips and is normalised', () => {
    const base = createEmptyProject('X');
    const old = validateProject(JSON.parse(JSON.stringify(base)));
    expect(old.warnings).toEqual([]);
    expect(old.project.levels[0].lowerRoof).toBeUndefined();
    const raw = JSON.parse(JSON.stringify(base));
    raw.levels[0].lowerRoof = { type: 'skillion', pitchDeg: 22, materialId: 'mat-tile' };
    const r = validateProject(JSON.parse(JSON.stringify(raw)));
    expect(r.warnings).toEqual([]);
    expect(r.project.levels[0].lowerRoof).toEqual({ type: 'skillion', pitchDeg: 22, materialId: 'mat-tile' });
    raw.levels[0].lowerRoof = { type: 'bogus', pitchDeg: 500 };
    expect(validateProject(raw).project.levels[0].lowerRoof).toEqual({ type: 'auto', pitchDeg: 80 });
  });
  it('samples: family-house (same footprint) gets no lower roof; bungalow is single storey', () => {
    const m = Object.fromEntries(listSamples().map((s) => [s.id, s.load()]));
    const fh = m['family-house'];
    expect(uncoveredRegions(fh.levels[0], fh.levels[1])).toEqual([]);
    expect(computeLowerRoof(fh.levels[0], fh.levels[1], fh.roof)).toBeNull();
    expect(m.bungalow.levels[0].lowerRoof).toBeUndefined();
  });
});
