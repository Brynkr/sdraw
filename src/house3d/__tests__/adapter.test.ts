import { describe, expect, it } from 'vitest';
import { listSamples } from '../../hr/core/samples';
import { validateProject } from '../../hr/core/validate';
import { fromHouseProject, toHouseProject } from '../adapter';

describe('HouseRotator <-> SDraw conversion', () => {
  for (const sample of listSamples()) {
    it(`round-trips the ${sample.name} sample`, () => {
      const p = sample.load();
      const doc = fromHouseProject(p);
      expect(doc.levels).toHaveLength(p.levels.length);
      const back = toHouseProject(doc, p.name).project;
      expect(validateProject(JSON.parse(JSON.stringify(back))).warnings).toEqual([]);
      back.levels.forEach((l, i) => {
        const o = p.levels[i];
        expect(l.walls).toHaveLength(o.walls.length);
        expect(l.openings).toHaveLength(o.openings.length);
        expect(l.rooms.map((r) => r.name).sort()).toEqual(o.rooms.map((r) => r.name).sort());
        expect(l.elevation).toBeCloseTo(o.elevation, 6);
        expect(l.height).toBeCloseTo(o.height, 6);
        l.walls.forEach((w, j) => {
          expect(w.start.x).toBeCloseTo(o.walls[j].start.x, 6);
          expect(w.end.y).toBeCloseTo(o.walls[j].end.y, 6);
          expect(w.height).toBeCloseTo(o.walls[j].height, 6);
        });
        l.openings.forEach((op, j) => {
          expect(op.offset).toBeCloseTo(o.openings[j].offset, 6);
          expect(op.sillHeight).toBeCloseTo(o.openings[j].sillHeight, 6);
        });
      });
      expect(back.roof).toEqual(p.roof);
    });
  }

  it('leaves hidden layers out of 3D', () => {
    const doc = fromHouseProject(listSamples()[0].load());
    const walls = doc.layers.find((l) => l.name === 'Walls')!;
    walls.visible = false;
    expect(toHouseProject(doc, 'x').project.levels.every((l) => l.walls.length === 0)).toBe(true);
  });
});

describe('land boundary', () => {
  it('round-trips the site and its per-side fences', () => {
    const p = listSamples()[0].load();
    p.site = {
      showLine: true, fence: { type: 'paling', height: 1.8 },
      boundary: [{ x: -5, y: -5 }, { x: 20, y: -5, fence: { type: 'hedge', height: 1.2 } }, { x: 20, y: 15 }, { x: -5, y: 15 }],
    };
    const doc = fromHouseProject(p);
    const b = doc.shapes.find((s) => s.type === 'boundary');
    expect(b).toMatchObject({ showLine: true, fence: { type: 'paling', height: 1800 } });
    const back = toHouseProject(doc, 'x');
    expect(back.siteId).toBe(b!.id);
    expect(back.project.site).toEqual(p.site);
    expect(validateProject(JSON.parse(JSON.stringify(back.project))).warnings).toEqual([]);
  });
});
