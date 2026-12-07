import { describe, it, expect } from 'vitest';
import { buildSlabGeometry } from '../slabGeometry';

describe('buildSlabGeometry', () => {
  const sq = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }];
  it('builds a prism with top normals pointing up', () => {
    const g = buildSlabGeometry({ polygon: sq, top: 0, bottom: -0.2 })!;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    // 2 top + 2 bottom + 8 side triangles
    expect(pos.count).toBe(12 * 3);
    let up = 0;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) === 0 && nor.getY(i) > 0.99) up++;
    expect(up).toBeGreaterThanOrEqual(6);
  });
  it('returns null for degenerate polygons', () => {
    expect(buildSlabGeometry({ polygon: sq.slice(0, 2), top: 0, bottom: -1 })).toBeNull();
  });
});
