import { describe, expect, it } from 'vitest';
import { detectRoofOutline, findEaveEdges, readRoofNotes, summariseRoof } from '../roof';
import { MPP, PT, emptyPrims, seg, text } from './helpers';
import type { LineSeg } from '../types';

/** An eave edge as CAD draws it: a close pair of lines and a third 0.13 m further in. */
function eave(h: boolean, c: number, lo: number, hi: number, inward: 1 | -1): LineSeg[] {
  return [0, 0.012, 0.13].map((d) => {
    const v = (c + d * inward) * PT, short = d > 0.1 ? 0.13 : 0;
    const a = (lo + short) * PT, b = (hi - short) * PT;
    return seg(h ? { x: a, y: v } : { x: v, y: a }, h ? { x: b, y: v } : { x: v, y: b }, { lw: 0.37 });
  });
}
const wallRect = { x0: 5 * PT, y0: 5 * PT, x1: 15 * PT, y1: 12 * PT };
const outline = (segs: LineSeg[]) => detectRoofOutline(findEaveEdges({ ...emptyPrims(), segs }, MPP), wallRect, MPP);

describe('eave outline detection', () => {
  it('reads an eave 0.6 m outside all four walls', () => {
    const o = outline([
      ...eave(true, 4.4, 4.4, 15.6, 1), ...eave(true, 12.6, 4.4, 15.6, -1),
      ...eave(false, 4.4, 4.4, 12.6, 1), ...eave(false, 15.6, 4.4, 12.6, -1),
    ])!;
    expect(o.overhang).toBeCloseTo(0.6, 3);
    expect(o.rects).toHaveLength(1);
    const r = o.rects[0];
    expect([r.x0, r.y0, r.x1, r.y1].map((v) => +v.toFixed(2))).toEqual([-0.6, -0.6, 10.6, 7.6]);
  });

  it('ignores ordinary double-line walls and needs three sides', () => {
    const walls = [4.4, 4.54].map((y) => seg({ x: 5 * PT, y: y * PT }, { x: 15 * PT, y: y * PT }));
    expect(findEaveEdges({ ...emptyPrims(), segs: walls }, MPP)).toEqual([]);
    expect(outline([...eave(true, 4.4, 4.4, 15.6, 1), ...eave(true, 12.6, 4.4, 15.6, -1)])).toBeNull();
  });
});

describe('roof notes', () => {
  it('reads hip labels and the quoted pitch', () => {
    const notes = readRoofNotes([text('hip', 0, 0), text('hip', 9, 9), text('22.5° pitch. Corrugate', 0, 20)]);
    expect(summariseRoof([notes])).toEqual({ hip: true, pitchDeg: 22.5 });
  });
  it('stays unknown without evidence', () => {
    expect(summariseRoof([readRoofNotes([text('ship lap 45° corner', 0, 0)])])).toEqual({ hip: false, pitchDeg: null });
  });
});
