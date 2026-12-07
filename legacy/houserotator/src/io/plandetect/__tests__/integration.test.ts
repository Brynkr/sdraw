import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { computeRoofGeometry } from '../../../core/geometry';
import { computeLowerRoof, uncoveredRegions } from '../../../core/roofs';
import { buildProjectFromDetection, defaultSelection, detectPlans, type DetectionResult, type PdfjsLike } from '../index';

/** Private real-world sample (gitignored). The suite is skipped when it is not present. */
const SAMPLE = resolve(process.cwd(), '.local/example-plans.pdf');

describe.skipIf(!existsSync(SAMPLE))('detectPlans on the real example PDF', () => {
  let result: DetectionResult;
  beforeAll(async () => {
    const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsLike;
    const buf = readFileSync(SAMPLE);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    result = await detectPlans(ab, { pdfjs });
  }, 120_000);

  it('chooses the floor-plan sheet with scale 1:100', () => {
    const best = [...result.sheets].sort((a, b) => b.score - a.score)[0];
    expect(best.page).toBe(12);
    expect(best.scale.denominator).toBe(100);
    expect(new Set(result.views.map((v) => v.page))).toEqual(new Set([12]));
  });

  it('finds ground floor and first floor views', () => {
    const titles = result.views.map((v) => v.viewTitle);
    expect(titles).toContain('GROUND FLOOR');
    expect(titles).toContain('FIRST FLOOR');
  });

  it('measures a plausible ground floor', () => {
    const gf = result.views.find((v) => v.viewTitle === 'GROUND FLOOR')!;
    const long = Math.max(gf.size.w, gf.size.h), short = Math.min(gf.size.w, gf.size.h);
    expect(long).toBeGreaterThan(9);
    expect(long).toBeLessThan(15);
    expect(short).toBeGreaterThan(7);
    expect(short).toBeLessThan(12);
    expect(gf.walls.length).toBeGreaterThanOrEqual(12);
    const ext = gf.walls.filter((w) => w.exterior);
    expect(ext.length).toBeGreaterThanOrEqual(4);
    // the drawing shows ~0.14 m exterior walls (stud + lining + cladding line)
    for (const w of ext) {
      expect(w.thickness).toBeGreaterThan(0.1);
      expect(w.thickness).toBeLessThan(0.4);
    }
    for (const w of gf.walls) expect(Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y)).toBeLessThanOrEqual(Math.max(gf.size.w, gf.size.h) + 0.01);
    expect(gf.counts.windows).toBeGreaterThanOrEqual(4);
    expect(gf.counts.doors).toBeGreaterThanOrEqual(3);
    expect(gf.rooms.length).toBeGreaterThanOrEqual(4);
    expect(gf.rooms.some((r) => r.name.includes('BEDROOM 3'))).toBe(true);
  });

  it('builds a two-level project with the upper floor over the lower one', () => {
    const sel = defaultSelection(result);
    const proj = buildProjectFromDetection(result, { viewIds: sel }, { projectName: 'x' });
    expect(proj.levels).toHaveLength(2);
    const gf = proj.levels[0], ff = proj.levels[1];
    const gx = gf.walls.flatMap((w) => [w.start.x, w.end.x]), gy = gf.walls.flatMap((w) => [w.start.y, w.end.y]);
    for (const w of ff.walls) for (const p of [w.start, w.end]) {
      expect(p.x).toBeGreaterThan(Math.min(...gx) - 1);
      expect(p.x).toBeLessThan(Math.max(...gx) + 1);
      expect(p.y).toBeGreaterThan(Math.min(...gy) - 1);
      expect(p.y).toBeLessThan(Math.max(...gy) + 1);
    }
    // the imported ground floor gets at least one lower-roof piece by default
    expect(uncoveredRegions(gf, ff).length).toBeGreaterThanOrEqual(1);
    expect(computeLowerRoof(gf, ff, proj.roof)!.pieces.length).toBeGreaterThanOrEqual(1);
  });

  it('reads the hip roof, its pitch and the eave outline of both floors', () => {
    expect(result.roof).toEqual({ hip: true, pitchDeg: 22.5 });
    const proj = buildProjectFromDetection(result, { viewIds: defaultSelection(result) });
    expect(proj.roof.type).toBe('hip');
    for (const level of proj.levels) {
      // eaves about 0.6 m outside the framing (0.7 m from the cladding face drawn as the wall edge)
      expect(level.roofOutline!.overhang).toBeGreaterThan(0.5);
      expect(level.roofOutline!.overhang).toBeLessThan(0.85);
    }
    expect(computeRoofGeometry(proj)!.type).toBe('hip');
    const lower = computeLowerRoof(proj.levels[0], proj.levels[1], proj.roof)!;
    expect(lower.pieces.every((p) => p.shape === 'hip')).toBe(true);
  });
});
