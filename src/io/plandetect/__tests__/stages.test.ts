import { describe, expect, it } from 'vitest';
import { classifySheet, levelRank, parseScale, metersPerPoint } from '../classify';
import { detectWalls, decomposeRectilinear, type DetWall } from '../walls';
import { clusterViews, nameViews } from '../views';
import { detectOpenings, parseSizeMm } from '../openings';
import { detectRooms, findRoomLabels } from '../rooms';
import { alignFootprints, orderViews } from '../levels';
import { analysePage, buildProjectFromDetection, defaultSelection, type DetectionResult } from '../index';
import { MPP, PT, arc, bandFill, doubleLine, emptyPrims, houseSegs, seg, text } from './helpers';

const wallsOf = (segs: ReturnType<typeof houseSegs>) => {
  const p = emptyPrims();
  p.segs = segs;
  return detectWalls(p, { mpp: MPP }).walls;
};

describe('scale and sheet classification', () => {
  it('parses scale strings', () => {
    expect(parseScale([text('Scale:', 500, 700), text('1:100', 560, 700)]).denominator).toBe(100);
    expect(parseScale([text('Scale 1 : 50', 500, 700)]).denominator).toBe(50);
    expect(parseScale([text('SCALE 1:200 @ A3', 500, 700)]).denominator).toBe(200);
    expect(parseScale([text('Date 11:30', 500, 700)]).denominator).toBeNull();
    expect(metersPerPoint(100)).toBeCloseTo(0.03528, 4);
  });

  it('prefers the labelled scale over detail scales', () => {
    const t = [text('1:20', 100, 100), text('Scale:', 900, 780), text('1:100', 940, 780)];
    expect(parseScale(t).denominator).toBe(100);
  });

  it('scores floor plan sheets high and framing/foundation/roof sheets as excluded', () => {
    const mk = (title: string, extra: string[] = []) => {
      const t = [text(title, 360, 750, 11.7), text('Scale:', 530, 750), text('1:100', 560, 750), ...extra.map((s, i) => text(s, 100 + i * 60, 300))];
      return classifySheet(1, t, 1190, 842);
    };
    const plan = mk('FLOOR PLANS', ['GROUND FLOOR', 'FIRST FLOOR', 'BEDROOM 1', 'KITCHEN']);
    expect(plan.excluded).toBe(false);
    expect(plan.score).toBeGreaterThan(50);
    for (const t of ['FRAMING PLANS', 'FOUNDATION PLAN', 'ROOF PLANS', 'DRAINAGE PLAN', 'SITE PLAN', 'ELEVATIONS', 'CROSS SECTION AA', 'JOINERY SCHEDULE', 'BRACING PLAN', 'MIDFLOOR PLAN']) {
      const s = mk(t);
      expect(s.excluded, t).toBe(true);
      expect(s.score, t).toBeLessThan(plan.score);
    }
    expect(plan.title).toBe('FLOOR PLANS');
    expect(plan.scale.denominator).toBe(100);
  });

  it('ranks levels from view titles', () => {
    expect(levelRank('GROUND FLOOR')).toBe(0);
    expect(levelRank('FIRST FLOOR')).toBe(1);
    expect(levelRank('Second floor plan')).toBe(2);
    expect(levelRank('LEVEL 3')).toBe(3);
    expect(levelRank('Notes')).toBeNull();
  });
});

describe('walls', () => {
  it('turns a parallel pair into a wall with the right thickness', () => {
    const p = emptyPrims();
    p.segs = doubleLine({ x: 5, y: 5 }, { x: 11, y: 5 }, 0.2);
    const { walls } = detectWalls(p, { mpp: MPP });
    expect(walls).toHaveLength(1);
    expect(walls[0].t * MPP).toBeCloseTo(0.2, 2);
    expect(Math.hypot(walls[0].b.x - walls[0].a.x, walls[0].b.y - walls[0].a.y) * MPP).toBeCloseTo(6, 1);
  });

  it('builds a closed house from double lines and closes the corners', () => {
    const walls = wallsOf(houseSegs());
    expect(walls.length).toBe(5);
    const ends = walls.flatMap((w) => [w.a, w.b]);
    // every outer corner is shared by two wall ends
    for (const [cx, cy] of [[5, 5], [13, 5], [13, 11], [5, 11]]) {
      const near = ends.filter((e) => Math.hypot(e.x - cx * PT, e.y - cy * PT) < 1);
      expect(near.length, `${cx},${cy}`).toBeGreaterThanOrEqual(2);
    }
  });

  it('ignores dashed linework (eaves / roof hips)', () => {
    const p = emptyPrims();
    p.segs = doubleLine({ x: 5, y: 5 }, { x: 11, y: 5 }, 0.2, { dashed: true });
    expect(detectWalls(p, { mpp: MPP }).walls).toHaveLength(0);
  });

  it('rejects furniture-sized rectangles and ladders (stair treads)', () => {
    const p = emptyPrims();
    // 0.9 m wide bed: sides are 0.9 m apart, far above the wall thickness limit
    p.segs.push(...doubleLine({ x: 5, y: 5 }, { x: 7, y: 5 }, 0.9));
    // stair treads every 0.25 m
    for (let i = 0; i < 12; i++) p.segs.push(seg({ x: 8 * PT, y: (5 + i * 0.25) * PT }, { x: 9 * PT, y: (5 + i * 0.25) * PT }));
    expect(detectWalls(p, { mpp: MPP }).walls).toHaveLength(0);
  });

  it('reads filled bands as walls and splits them at openings', () => {
    const p = emptyPrims();
    // five fill bands -> enough fill evidence; one wall has a 1 m gap
    p.fills.push(bandFill({ x: 5, y: 5 }, { x: 8, y: 5 }, 0.1, '#c0c0c0', 1), bandFill({ x: 9, y: 5 }, { x: 13, y: 5 }, 0.1, '#c0c0c0', 2));
    p.fills.push(bandFill({ x: 13, y: 5 }, { x: 13, y: 11 }, 0.1, '#c0c0c0', 3), bandFill({ x: 13, y: 11 }, { x: 5, y: 11 }, 0.1, '#c0c0c0', 4), bandFill({ x: 5, y: 11 }, { x: 5, y: 5 }, 0.1, '#c0c0c0', 5));
    for (let i = 0; i < 4; i++) p.fills.push(bandFill({ x: 6 + i, y: 7 }, { x: 6.8 + i, y: 7 }, 0.1, '#c0c0c0', 10 + i));
    p.fills.push({ ...bandFill({ x: 1, y: 1 }, { x: 2, y: 1 }, 0.1, '#ffffff', 40) });
    const { walls, usedFills } = detectWalls(p, { mpp: MPP });
    expect(usedFills).toBe(true);
    const top = walls.find((w) => Math.abs(w.a.y - 5 * PT) < 1 && Math.abs(w.b.y - 5 * PT) < 1)!;
    expect(top.spans).toHaveLength(2);
    expect(top.t * MPP).toBeCloseTo(0.1, 2);
    const gap = (top.spans[1][0] - top.spans[0][1]) * MPP;
    expect(gap).toBeCloseTo(1, 1);
  });

  it('decomposes an L-shaped polygon into rectangles and handles holes (even-odd)', () => {
    const L = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 10 }, { x: 0, y: 10 }];
    const rects = decomposeRectilinear([L])!;
    const area = rects.reduce((s, r) => s + (r.x1 - r.x0) * (r.y1 - r.y0), 0);
    expect(area).toBeCloseTo(10 * 2 + 2 * 8, 5);
    const ring = decomposeRectilinear([[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], [{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 8 }, { x: 2, y: 8 }]])!;
    expect(ring.reduce((s, r) => s + (r.x1 - r.x0) * (r.y1 - r.y0), 0)).toBeCloseTo(100 - 36, 5);
    expect(decomposeRectilinear([[{ x: 0, y: 0 }, { x: 10, y: 3 }, { x: 5, y: 9 }]])).toBeNull();
  });
});

describe('plan views', () => {
  it('discards small clusters (legend swatches) and names views from the nearest title', () => {
    const p = emptyPrims();
    p.segs = houseSegs(5, 5);
    // a legend: three small swatches far away
    p.segs.push(...doubleLine({ x: 25, y: 20 }, { x: 25.5, y: 20 }, 0.2), ...doubleLine({ x: 25, y: 20.5 }, { x: 25.5, y: 20.5 }, 0.2));
    const { walls } = detectWalls(p, { mpp: MPP });
    const clusters = clusterViews(walls, { mpp: MPP });
    expect(clusters).toHaveLength(1);
    const titles = [text('GROUND FLOOR', 8 * PT, 12 * PT, 11.7), text('FIRST FLOOR', 20 * PT, 12 * PT, 11.7)];
    const views = nameViews(clusters, titles, MPP);
    expect(views[0].title).toBe('GROUND FLOOR');
  });

  it('splits two plans on one sheet', () => {
    const p = emptyPrims();
    p.segs = [...houseSegs(2, 2), ...houseSegs(20, 2, 5, 6, 0.2, 2.5)];
    const { walls } = detectWalls(p, { mpp: MPP });
    expect(clusterViews(walls, { mpp: MPP })).toHaveLength(2);
  });
});

function gapWall(): DetWall {
  // 8 m wall along y = 100pt with a 0.9 m gap at 3 m from the start
  const g0 = 3 * PT, g1 = 3.9 * PT;
  return { a: { x: 100, y: 100 }, b: { x: 100 + 8 * PT, y: 100 }, t: 0.2 * PT, spans: [[0, g0], [g1, 8 * PT]], exterior: false, src: 'fill' };
}

describe('openings', () => {
  it('gap + swing arc = door', () => {
    const p = emptyPrims();
    const w = gapWall();
    // hinge at the gap's start, leaf swings to y > wall
    p.curves.push(arc({ x: 100 + 3 * PT, y: 100 }, 0.85 * PT, 0, 90));
    const ops = detectOpenings([w], p, { mpp: MPP });
    expect(ops).toHaveLength(1);
    expect(ops[0].kind).toBe('door');
    expect(ops[0].hasSwing).toBe(true);
    expect(ops[0].width * MPP).toBeCloseTo(0.9, 1);
    expect(ops[0].s * MPP).toBeCloseTo(3.45, 1);
  });

  it('gap + thin parallel lines = window', () => {
    const p = emptyPrims();
    const w = gapWall();
    for (const dy of [-1.2, 0, 1.2]) p.segs.push(seg({ x: 100 + 3 * PT, y: 100 + dy }, { x: 100 + 3.9 * PT, y: 100 + dy }, { color: '#cccccc', lw: 0.2 }));
    const ops = detectOpenings([w], p, { mpp: MPP });
    expect(ops).toHaveLength(1);
    expect(ops[0].kind).toBe('window');
    expect(ops[0].sill).toBeGreaterThan(0.5);
  });

  it('tag text sets kind and size (either "height x width" or "width x height")', () => {
    const w = gapWall();
    const p = emptyPrims();
    const cx = 100 + 3.45 * PT;
    p.texts.push(text('W-03', cx - 10, 60), text('1,800 x 900', cx - 25, 68));
    let ops = detectOpenings([w], p, { mpp: MPP });
    expect(ops[0].kind).toBe('window');
    expect(ops[0].height).toBeCloseTo(1.8, 2); // 900 matches the 0.9 m gap, so 1800 is the height
    expect(ops[0].sill).toBeCloseTo(0.3, 2);
    p.texts = [text('D-03', cx - 10, 60), text('900 x 2,100', cx - 25, 68)];
    ops = detectOpenings([w], p, { mpp: MPP });
    expect(ops[0].kind).toBe('door');
    expect(ops[0].height).toBeCloseTo(2.1, 2);
    expect(ops[0].sill).toBe(0);
  });

  it('ignores gaps wider than 3.5 m and narrower than 0.45 m', () => {
    const p = emptyPrims();
    const mk = (g: number): DetWall => ({ a: { x: 0, y: 0 }, b: { x: 10 * PT, y: 0 }, t: 5, spans: [[0, 3 * PT], [(3 + g) * PT, 10 * PT]], exterior: false, src: 'fill' });
    expect(detectOpenings([mk(4)], p, { mpp: MPP })).toHaveLength(0);
    expect(detectOpenings([mk(0.3)], p, { mpp: MPP })).toHaveLength(0);
  });

  it('parses sizes', () => {
    expect(parseSizeMm('1,200 x 1,800')).toEqual([1200, 1800]);
    expect(parseSizeMm('900x2100')).toEqual([900, 2100]);
    expect(parseSizeMm('hello')).toBeNull();
  });
});

describe('rooms', () => {
  const house = () => {
    const p = emptyPrims();
    p.segs = houseSegs(5, 5);
    const { walls } = detectWalls(p, { mpp: MPP });
    const rect = { x0: 5 * PT - 8, y0: 5 * PT - 8, x1: 13 * PT + 8, y1: 11 * PT + 8 };
    return { p, walls, rect };
  };

  it('flood fills labelled rooms and reads their area labels', () => {
    const { p, walls, rect } = house();
    p.texts.push(text('BEDROOM 1', 7 * PT, 7 * PT), text('10.00 m', 7 * PT, 7 * PT + 8), text('2', 7 * PT + 30, 7 * PT + 6, 4.4));
    p.texts.push(text('KITCHEN', 11 * PT, 7 * PT));
    const r = detectRooms(walls, rect, p.texts, { mpp: MPP, minUnnamedArea: 0 });
    const names = r.rooms.map((x) => x.name).sort();
    expect(names).toEqual(['BEDROOM 1', 'KITCHEN']);
    const bed = r.rooms.find((x) => x.name === 'BEDROOM 1')!;
    expect(bed.area).toBeGreaterThan(25);
    expect(bed.area).toBeLessThan(30);
    expect(bed.labelArea).toBe(10);
    expect(findRoomLabels(p.texts, rect, MPP)).toHaveLength(2);
  });

  it('makes no room when the fill leaks outside the building', () => {
    const p = emptyPrims();
    // remove the whole east wall: the building is open
    p.segs = houseSegs(5, 5).filter((s) => !(Math.abs(s.a.x - 13 * PT) < 12 && Math.abs(s.b.x - 13 * PT) < 12));
    p.texts.push(text('LIVING', 11.5 * PT, 7 * PT));
    const { walls } = detectWalls(p, { mpp: MPP });
    const rect = { x0: 5 * PT - 8, y0: 5 * PT - 8, x1: 13 * PT + 8, y1: 11 * PT + 8 };
    const r = detectRooms(walls, rect, p.texts, { mpp: MPP, minUnnamedArea: 0 });
    expect(r.rooms.find((x) => x.name === 'LIVING')).toBeUndefined();
    expect(r.leaked).toContain('LIVING');
  });

  it('marks exterior walls', () => {
    const { walls, rect } = house();
    detectRooms(walls, rect, [], { mpp: MPP });
    expect(walls.filter((w) => w.exterior)).toHaveLength(4);
  });
});

describe('levels', () => {
  it('orders by title rank, then reading order', () => {
    const a = { id: 'a', rank: 1, x: 0, y: 0 }, b = { id: 'b', rank: 0, x: 500, y: 0 };
    expect(orderViews([a, b]).map((i) => i.id)).toEqual(['b', 'a']);
    const c = { id: 'c', rank: null, x: 600, y: 0 }, d = { id: 'd', rank: null, x: 100, y: 0 };
    expect(orderViews([c, d]).map((i) => i.id)).toEqual(['d', 'c']);
    expect(orderViews([c, b]).map((i) => i.id)).toEqual(['b', 'c']);
  });

  it('aligns an upper floor over the lower floor walls', () => {
    const box = (x: number, y: number, w: number, h: number) => ({
      walls: [
        { a: { x, y }, b: { x: x + w, y }, t: 0.2, exterior: true }, { a: { x: x + w, y }, b: { x: x + w, y: y + h }, t: 0.2, exterior: true },
        { a: { x: x + w, y: y + h }, b: { x, y: y + h }, t: 0.2, exterior: true }, { a: { x, y: y + h }, b: { x, y }, t: 0.2, exterior: true },
      ],
    });
    // lower floor: a 10 x 8 box with a partition at x = 6
    const below = box(0, 0, 10, 8);
    below.walls.push({ a: { x: 6, y: 0 }, b: { x: 6, y: 8 }, t: 0.1, exterior: false });
    // the upper floor is the 4 x 8 wing east of the partition, drawn elsewhere on the page
    const above = box(30, 50, 4, 8);
    const al = alignFootprints(below, above);
    expect(al.dx + 30).toBeCloseTo(6, 1);
    expect(al.dy + 50).toBeCloseTo(0, 1);
  });
});

describe('detection result -> project', () => {
  const prims = () => {
    const p = emptyPrims();
    p.segs = [...houseSegs(5, 5), ...houseSegs(25, 5, 5, 5, 0.2, 2.5)];
    p.texts.push(
      text('GROUND FLOOR', 8 * PT, 13 * PT, 11.7), text('FIRST FLOOR', 26 * PT, 13 * PT, 11.7),
      text('BEDROOM 1', 7 * PT, 7 * PT), text('LIVING', 11 * PT, 7 * PT), text('Scale:', 900, 780), text('1:100', 940, 780), text('FLOOR PLANS', 400, 780, 11.7),
    );
    return p;
  };

  it('builds levels with fresh ids, openings on the right walls and an aligned upper floor', () => {
    const p = prims();
    const sheet = classifySheet(3, p.texts, p.width, p.height);
    const views = analysePage(p, 3, sheet);
    expect(views.map((v) => v.viewTitle)).toEqual(['GROUND FLOOR', 'FIRST FLOOR']);
    expect(views[0].size.w).toBeCloseTo(8.2, 0);
    const result: DetectionResult = { pageCount: 3, sheets: [sheet], views, warnings: [] };
    const sel = defaultSelection(result);
    expect(sel).toEqual([views[0].id, views[1].id]);
    const proj = buildProjectFromDetection(result, { viewIds: sel }, { wallHeight: 2.5, projectName: 'T' });
    expect(proj.levels.map((l) => l.name)).toEqual(['Ground floor', 'First floor']);
    expect(proj.levels[1].elevation).toBeCloseTo(2.5);
    expect(proj.levels[0].walls.every((w) => w.height === 2.5)).toBe(true);
    const ids = new Set(proj.levels.flatMap((l) => l.walls.map((w) => w.id)));
    expect(ids.size).toBe(proj.levels.reduce((s, l) => s + l.walls.length, 0));
    // ground floor min corner sits at the origin
    const xs = proj.levels[0].walls.flatMap((w) => [w.start.x - w.thickness / 2, w.end.x - w.thickness / 2]);
    expect(Math.min(...xs)).toBeCloseTo(0, 0);
    expect(proj.roof.type).toBe('gable');
    // the smaller upper floor is laid over the lower one (inside its bounding box)
    const up = proj.levels[1].walls;
    expect(Math.max(...up.map((w) => w.end.x))).toBeLessThanOrEqual(8.3);
  });

  it('places underlays so that the page region lines up with the walls', () => {
    const p = prims();
    const sheet = classifySheet(3, p.texts, p.width, p.height);
    const views = analysePage(p, 3, sheet);
    const result: DetectionResult = { pageCount: 3, sheets: [sheet], views, warnings: [] };
    const v = views[0];
    const proj = buildProjectFromDetection(result, { viewIds: [v.id] }, { underlays: { [v.id]: { dataUrl: 'data:,', pixelWidth: 100, pixelHeight: 100, pxPerPt: 2 } } });
    const u = proj.underlays[0];
    expect(u.levelId).toBe(proj.levels[0].id);
    expect(u.metersPerPixel).toBeCloseTo(MPP / 2, 6);
    // underlay top-left (page clip corner) in plan metres = (clip - rect) * mpp
    expect(u.position.x).toBeCloseTo((v.clipRect.x0 - v.rectPt.x0) * MPP, 6);
    expect(u.position.y).toBeLessThanOrEqual(0);
  });
});
