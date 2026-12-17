import { describe, expect, it } from 'vitest';
import { enclosedAreas, areaAt, signedArea } from '../roomdetect';
import { polyArea } from '../model';

const seg = (ax: number, ay: number, bx: number, by: number) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
// The family house sample's ground floor: a 10 x 8 m box, a full-depth partition at x = 6 m,
// and a wall from that partition to the right-hand wall at y = 3.5 m (both T-junctions).
const house = [
  seg(0, 0, 10000, 0), seg(10000, 0, 10000, 8000), seg(10000, 8000, 0, 8000), seg(0, 8000, 0, 0),
  seg(6000, 0, 6000, 8000), seg(6000, 3500, 10000, 3500),
];

describe('enclosed areas', () => {
  it('finds each room of a plan, with T-junctions', () => {
    const faces = enclosedAreas(house);
    expect(faces.map((f) => polyArea(f) / 1e6).sort((a, b) => a - b)).toEqual([14, 18, 48]);
    expect(faces.every((f) => signedArea(f) > 0)).toBe(true);
  });

  it('picks the room under a point, with only its real corners', () => {
    const faces = enclosedAreas(house);
    const hall = areaAt(faces, { x: 8000, y: 1000 })!;
    expect(hall).toHaveLength(4);
    expect(polyArea(hall)).toBeCloseTo(4000 * 3500);
    // The living room's right side has a T at (6000, 3500); it isn't a corner.
    const living = areaAt(faces, { x: 1000, y: 1000 })!;
    expect(living).toHaveLength(4);
    expect(areaAt(faces, { x: -500, y: 1000 })).toBeNull();
  });

  it('handles walls that cross, stubs, and gaps', () => {
    // A square split by a cross in the middle, plus a dead-end stub in one quarter.
    const walls = [
      seg(0, 0, 4000, 0), seg(4000, 0, 4000, 4000), seg(4000, 4000, 0, 4000), seg(0, 4000, 0, 0),
      seg(2000, 0, 2000, 4000), seg(0, 2000, 4000, 2000), seg(500, 500, 1000, 500),
    ];
    const faces = enclosedAreas(walls);
    expect(faces).toHaveLength(4);
    expect(polyArea(areaAt(faces, { x: 700, y: 700 })!)).toBeCloseTo(4e6);
    // Leave a gap in the outside wall: the two left-hand quarters are no longer enclosed.
    const open = enclosedAreas([seg(0, 0, 4000, 0), seg(4000, 0, 4000, 4000), seg(4000, 4000, 0, 4000), seg(0, 4000, 0, 2500), seg(2000, 0, 2000, 4000), seg(0, 2000, 4000, 2000)]);
    expect(areaAt(open, { x: 1000, y: 3000 })).toBeNull();
    expect(areaAt(open, { x: 3000, y: 3000 })).not.toBeNull();
  });

  it('treats walls drawn as several pieces along a line as one side', () => {
    const faces = enclosedAreas([seg(0, 0, 1500, 0), seg(1500, 0, 3000, 0), seg(3000, 0, 3000, 2000), seg(3000, 2000, 0, 2000), seg(0, 2000, 0, 0)]);
    expect(faces).toHaveLength(1);
    expect(faces[0]).toHaveLength(4);
  });
});
