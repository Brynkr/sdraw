import type { CurvePath, FillPoly, LineSeg, PagePrims, Pt, TextItem } from '../types';

/** 1:100 -> metres per point */
export const MPP = (0.0254 / 72) * 100;
export const PT = 1 / MPP; // points per metre at 1:100

export const emptyPrims = (): PagePrims => ({ width: 1190, height: 842, segs: [], fills: [], curves: [], texts: [], imageCount: 0 });

export function seg(a: Pt, b: Pt, o: Partial<LineSeg> = {}): LineSeg {
  return { a, b, lw: 0.3, color: '#000000', dashed: false, ...o };
}

/** Wall drawn as two parallel outline lines; coordinates in metres on the page (origin offset by `at`). */
export function doubleLine(a: Pt, b: Pt, thicknessM: number, o: Partial<LineSeg> = {}): LineSeg[] {
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const nx = (-(b.y - a.y) / L) * (thicknessM / 2) * PT, ny = ((b.x - a.x) / L) * (thicknessM / 2) * PT;
  const A = { x: a.x * PT, y: a.y * PT }, B = { x: b.x * PT, y: b.y * PT };
  return [
    seg({ x: A.x + nx, y: A.y + ny }, { x: B.x + nx, y: B.y + ny }, o),
    seg({ x: A.x - nx, y: A.y - ny }, { x: B.x - nx, y: B.y - ny }, o),
  ];
}

export function bandFill(a: Pt, b: Pt, thicknessM: number, color = '#c0c0c0', pathId = 0): FillPoly {
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const nx = (-(b.y - a.y) / L) * (thicknessM / 2) * PT, ny = ((b.x - a.x) / L) * (thicknessM / 2) * PT;
  const A = { x: a.x * PT, y: a.y * PT }, B = { x: b.x * PT, y: b.y * PT };
  return { pts: [{ x: A.x + nx, y: A.y + ny }, { x: B.x + nx, y: B.y + ny }, { x: B.x - nx, y: B.y - ny }, { x: A.x - nx, y: A.y - ny }, { x: A.x + nx, y: A.y + ny }], color, alpha: 1, stroked: true, pathId };
}

export function text(str: string, x: number, y: number, size = 6.6, angle = 0): TextItem {
  const w = str.length * size * 0.55;
  return { str, x, y: y + size, x0: x, y0: y, x1: x + w, y1: y + size, size, angle };
}

export function arc(centre: Pt, r: number, fromDeg: number, toDeg: number, n = 12): CurvePath {
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((fromDeg + ((toDeg - fromDeg) * i) / n) * Math.PI) / 180;
    pts.push({ x: centre.x + Math.cos(a) * r, y: centre.y + Math.sin(a) * r });
  }
  return { pts, lw: 0.3, color: '#000000', dashed: false };
}

/** A rectangular house (outline in metres) with one partition, as double-line walls. Returns segs and wall list. */
export function houseSegs(x0 = 5, y0 = 5, w = 8, h = 6, t = 0.2, partitionX = 5): LineSeg[] {
  const c = [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }];
  const segs: LineSeg[] = [];
  for (let i = 0; i < 4; i++) segs.push(...doubleLine(c[i], c[(i + 1) % 4], t));
  segs.push(...doubleLine({ x: x0 + partitionX, y: y0 }, { x: x0 + partitionX, y: y0 + h }, t / 2));
  return segs;
}
