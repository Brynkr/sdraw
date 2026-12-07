import { describe, expect, it } from 'vitest';
import { validateDoc, newDoc } from '../model';

describe('document migration', () => {
  it('upgrades a 0.3 (version 1) drawing', () => {
    const style = { stroke: '#000', strokeWidth: 0.25, fill: null, dash: 'solid' };
    const d = validateDoc({
      app: 'sdraw', version: 1, units: 'mm', scale: 50, grid: 100, gridMajor: 10,
      layers: [{ id: 'L', name: 'Walls', visible: true, locked: false }], activeLayer: 'L',
      model3d: { wallHeight: 2700, roof: 'hip', roofPitch: 30, roofOverhang: 600 },
      shapes: [
        { id: 'w', type: 'wall', layer: 'L', style, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thickness: 200 },
        { id: 'r', type: 'rect', layer: 'L', style, x: 0, y: 0, w: 4000, h: 3000, room: { name: 'Lounge' } },
      ],
    });
    expect(d.version).toBe(2);
    expect(d.levels).toHaveLength(1);
    expect(d.levels[0].height).toBe(2700);
    expect(d.roof).toMatchObject({ type: 'hip', pitch: 30, overhang: 600 });
    expect(d.shapes.every((s) => s.level === d.levels[0].id)).toBe(true);
    const room = d.shapes.find((s) => s.type === 'room');
    expect(room).toMatchObject({ name: 'Lounge', pts: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }] });
    expect('room' in d.shapes.find((s) => s.id === 'r')!).toBe(false);
  });

  it('accepts a new drawing unchanged and rejects other files', () => {
    const d = newDoc();
    expect(validateDoc(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(() => validateDoc({ hello: 1 })).toThrow(/not an SDraw drawing/);
    expect(() => validateDoc({ ...d, version: 9 })).toThrow(/newer version/);
  });
});
