import { describe, expect, it } from 'vitest';
import { newDoc, moveShape, moveWallEnd, defaultStyles, type Doc, type WallShape, type RoomShape, type OpeningShape } from '../model';
import { captureJoins, followJoins, teePoint } from '../joins';

const style = defaultStyles().wall;

function docWith(...walls: [string, number, number, number, number][]): Doc {
  const d = newDoc();
  for (const [id, ax, ay, bx, by] of walls) {
    d.shapes.push({ id, type: 'wall', layer: d.layers[1].id, level: d.activeLevel, style, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 100 });
  }
  return d;
}
const wall = (d: Doc, id: string) => d.shapes.find((s) => s.id === id) as WallShape;

/** Move some walls as a selection, the way the select tool and arrow keys do. */
function moveWalls(d: Doc, ids: string[], dx: number, dy: number) {
  const sel = new Set(ids);
  const j = captureJoins(d, sel, sel);
  for (const s of d.shapes) if (sel.has(s.id)) moveShape(s, { x: dx, y: dy }, d, sel);
  followJoins(d, j);
}

describe('walls stay joined', () => {
  // A 6 m x 4 m box with a partition from the middle of the top wall down to the bottom wall.
  const box = () => docWith(
    ['top', 0, 0, 6000, 0], ['right', 6000, 0, 6000, 4000], ['bottom', 6000, 4000, 0, 4000], ['left', 0, 4000, 0, 0],
    ['part', 2500, 0, 2500, 4000],
  );

  it('stretches walls joined at a corner', () => {
    const d = box();
    moveWalls(d, ['right'], 500, 0);
    expect(wall(d, 'top').b).toEqual({ x: 6500, y: 0 });
    expect(wall(d, 'bottom').a).toEqual({ x: 6500, y: 4000 });
    expect(wall(d, 'part').a).toEqual({ x: 2500, y: 0 }); // the T is on the top wall, which only got longer
  });

  it('keeps a T joined when the wall it meets moves', () => {
    const d = box();
    moveWalls(d, ['top'], 0, -1000);
    expect(wall(d, 'part').a).toEqual({ x: 2500, y: -1000 });
    expect(wall(d, 'part').b).toEqual({ x: 2500, y: 4000 });
    expect(wall(d, 'left').b).toEqual({ x: 0, y: -1000 });
  });

  it('leaves a T in place when its wall slides along itself', () => {
    const d = box();
    moveWalls(d, ['top'], 300, 0);
    expect(wall(d, 'part').a).toEqual({ x: 2500, y: 0 });
  });

  it('keeps an angled T stem pointing the same way', () => {
    const d = docWith(['host', 0, 0, 4000, 0], ['stem', 2000, 0, 3000, 1000]);
    moveWalls(d, ['host'], 0, -500);
    // The stem runs at 45°, so its end slides 500 along x as well.
    const s = wall(d, 'stem');
    expect(s.a.x).toBeCloseTo(1500);
    expect(s.a.y).toBeCloseTo(-500);
    expect(s.b).toEqual({ x: 3000, y: 1000 });
  });

  it('follows when a wall end is dragged (re-applied from the originals)', () => {
    const d = box();
    const orig = JSON.parse(JSON.stringify(d.shapes));
    const j = captureJoins(d, new Set(['top']));
    // Drag the top wall's right end up: the top wall tilts and the partition still meets it.
    for (const y of [-200, -600, -1000]) {
      d.shapes = JSON.parse(JSON.stringify(orig));
      moveWallEnd(d, wall(d, 'top'), 'b', { x: 6000, y });
      followJoins(d, j);
    }
    expect(wall(d, 'right').a).toEqual({ x: 6000, y: -1000 });
    const p = wall(d, 'part').a;
    expect(p.x).toBeCloseTo(2500);
    expect(p.y).toBeCloseTo((-1000 * 2500) / 6000);
  });

  it('keeps doors in place on a stretched wall', () => {
    const d = box();
    const door: OpeningShape = {
      id: 'door', type: 'opening', layer: d.layers[1].id, level: d.activeLevel, style, kind: 'door', wall: 'bottom',
      t: 1000, width: 900, hinge: 'start', side: 1,
    };
    d.shapes.push(door);
    moveWalls(d, ['right'], 500, 0);
    // The bottom wall now starts 500 further right, so the door's distance from its start grows.
    expect((d.shapes.find((s) => s.id === 'door') as OpeningShape).t).toBeCloseTo(1500);
  });

  it('keeps rooms on the walls they were drawn on', () => {
    const d = box();
    const room: RoomShape = {
      id: 'room', type: 'room', layer: d.layers[2].id, level: d.activeLevel, style: defaultStyles().room, name: 'Lounge',
      pts: [{ x: 2500, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 2500, y: 4000 }],
    };
    d.shapes.push(room);
    moveWalls(d, ['right'], 500, 0);
    expect(room.pts).toEqual([{ x: 2500, y: 0 }, { x: 6500, y: 0 }, { x: 6500, y: 4000 }, { x: 2500, y: 4000 }]);
    moveWalls(d, ['part'], -500, 0);
    expect(room.pts.map((p) => p.x)).toEqual([2000, 6500, 6500, 2000]);
  });

  it('does not move shapes that are selected too, or on locked layers', () => {
    const d = box();
    moveWalls(d, ['top', 'part'], 0, -1000);
    expect(wall(d, 'part').b).toEqual({ x: 2500, y: 3000 }); // moved as part of the selection
    const d2 = box();
    d2.layers[1].locked = true;
    moveWalls(d2, ['top'], 0, -1000);
    expect(wall(d2, 'part').a).toEqual({ x: 2500, y: 0 });
  });
});

describe('teePoint', () => {
  it('falls back to moving square to the wall when the stem is nearly parallel', () => {
    const p = teePoint({ x: -1000, y: 1 }, { x: 1000, y: -1 }, { x: 0, y: 100 }, { x: 4000, y: 100 }, { x: 0, y: 0 });
    expect(p).toEqual({ x: 0, y: 100 });
  });
});
