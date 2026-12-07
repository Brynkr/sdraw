import type { CurvePath, FillPoly, LineSeg, PagePrims, Pt, TextItem } from './types';

/** Minimal slice of pdf.js we depend on (so this file stays Node/browser neutral). */
export type OpsTable = Record<string, number>;
export interface OperatorListLike { fnArray: ArrayLike<number>; argsArray: ArrayLike<any> }
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Result of applying `m` first and then `n` (PDF `cm` semantics: ctm' = mul(m, ctm)). */
export function mulMatrix(m: ArrayLike<number>, n: ArrayLike<number>): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}
export function applyMatrix(m: ArrayLike<number>, x: number, y: number): Pt {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}
const matScale = (m: ArrayLike<number>) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

interface GState {
  ctm: Matrix;
  lw: number; // user-space line width
  stroke: string;
  fill: string | null;
  dashed: boolean;
  CA: number;
  ca: number;
}

function toHex(v: unknown): string | null {
  if (typeof v === 'string') return v.startsWith('#') ? v.toLowerCase() : null;
  return null;
}

/** Bezier flattening step count. */
const CURVE_STEPS = 10;

/**
 * Walk a pdf.js operator list and collect page-space (points, y down) primitives.
 * `base` maps PDF user space to page space (pdf.js viewport.transform at scale 1).
 */
export function extractGraphics(
  ol: OperatorListLike,
  OPS: OpsTable,
  base: Matrix,
  size: { width: number; height: number },
): Omit<PagePrims, 'texts'> {
  const segs: LineSeg[] = [];
  const fills: FillPoly[] = [];
  const curves: CurvePath[] = [];
  let imageCount = 0;
  let pathId = 0;
  let gs: GState = { ctm: base, lw: 1, stroke: '#000000', fill: '#000000', dashed: false, CA: 1, ca: 1 };
  const stack: GState[] = [];

  const paintOps = {
    stroke: new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]),
    fill: new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke, OPS.rawFillPath].filter((v) => v !== undefined)),
  };

  const handlePath = (paintOp: number, data: ArrayLike<number>) => {
    const doStroke = paintOps.stroke.has(paintOp);
    const doFill = paintOps.fill.has(paintOp);
    if (!doStroke && !doFill) return;
    // split into subpaths in page space
    type Sub = { pts: Pt[]; closed: boolean; hasCurve: boolean };
    const subs: Sub[] = [];
    let cur: Sub | null = null;
    const M = gs.ctm;
    const P = (x: number, y: number) => applyMatrix(M, x, y);
    let last: Pt = { x: 0, y: 0 };
    for (let i = 0; i < data.length;) {
      const c = data[i++];
      if (c === 0) { // moveTo
        last = P(data[i++], data[i++]);
        cur = { pts: [last], closed: false, hasCurve: false };
        subs.push(cur);
      } else if (c === 1) { // lineTo
        last = P(data[i++], data[i++]);
        if (!cur) { cur = { pts: [last], closed: false, hasCurve: false }; subs.push(cur); } else cur.pts.push(last);
      } else if (c === 2) { // cubic
        const p1 = P(data[i++], data[i++]), p2 = P(data[i++], data[i++]), p3 = P(data[i++], data[i++]);
        if (!cur) { cur = { pts: [last], closed: false, hasCurve: true }; subs.push(cur); }
        const p0 = cur.pts[cur.pts.length - 1];
        for (let s = 1; s <= CURVE_STEPS; s++) {
          const t = s / CURVE_STEPS, u = 1 - t;
          cur.pts.push({
            x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
            y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
          });
        }
        cur.hasCurve = true;
        last = p3;
      } else if (c === 3) { // quadratic
        const p1 = P(data[i++], data[i++]), p2 = P(data[i++], data[i++]);
        if (!cur) { cur = { pts: [last], closed: false, hasCurve: true }; subs.push(cur); }
        const p0 = cur.pts[cur.pts.length - 1];
        for (let s = 1; s <= CURVE_STEPS; s++) {
          const t = s / CURVE_STEPS, u = 1 - t;
          cur.pts.push({ x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y });
        }
        cur.hasCurve = true;
        last = p2;
      } else if (c === 4) { // close
        if (cur) cur.closed = true;
      } else {
        return; // unknown op: abandon path
      }
    }
    const lw = Math.max(0, gs.lw * matScale(gs.ctm));
    pathId++;
    for (const s of subs) {
      if (s.pts.length < 2) continue;
      if (doFill && s.pts.length >= 3) {
        fills.push({ pts: s.pts.slice(), color: gs.fill, alpha: gs.ca, stroked: doStroke, pathId });
      }
      if (doStroke) {
        if (s.hasCurve) {
          curves.push({ pts: s.pts, lw, color: gs.stroke, dashed: gs.dashed });
        } else {
          const n = s.pts.length;
          for (let k = 0; k + 1 < n; k++) segs.push({ a: s.pts[k], b: s.pts[k + 1], lw, color: gs.stroke, dashed: gs.dashed });
          if (s.closed && n > 2) segs.push({ a: s.pts[n - 1], b: s.pts[0], lw, color: gs.stroke, dashed: gs.dashed });
        }
      }
    }
  };

  const n = ol.fnArray.length;
  for (let i = 0; i < n; i++) {
    const fn = ol.fnArray[i];
    const args = ol.argsArray[i];
    switch (fn) {
      case OPS.save: stack.push({ ...gs }); break;
      case OPS.restore: { const p = stack.pop(); if (p) gs = p; break; }
      case OPS.transform: gs.ctm = mulMatrix(args as number[], gs.ctm); break;
      case OPS.paintFormXObjectBegin: {
        stack.push({ ...gs });
        if (args && args[0]) gs.ctm = mulMatrix(args[0] as number[], gs.ctm);
        break;
      }
      case OPS.paintFormXObjectEnd: { const p = stack.pop(); if (p) gs = p; break; }
      case OPS.setLineWidth: gs.lw = Number(args[0]) || 0; break;
      case OPS.setDash: {
        const arr = args[0] as ArrayLike<number> | undefined;
        gs.dashed = !!arr && arr.length > 0 && Array.from(arr).some((v) => v > 0);
        break;
      }
      case OPS.setStrokeRGBColor: gs.stroke = toHex(args[0]) ?? gs.stroke; break;
      case OPS.setFillRGBColor: gs.fill = toHex(args[0]) ?? gs.fill; break;
      case OPS.setStrokeColorN: case OPS.setStrokeColor: if (OPS.setStrokeColorN !== undefined) gs.stroke = toHex(args?.[0]) ?? gs.stroke; break;
      case OPS.setFillColorN: case OPS.setFillColor: gs.fill = toHex(args?.[0]) ?? null; break;
      case OPS.setGState: {
        for (const kv of args[0] as [string, any][]) {
          const [k, v] = kv;
          if (k === 'CA') gs.CA = Number(v);
          else if (k === 'ca') gs.ca = Number(v);
          else if (k === 'LW') gs.lw = Number(v);
          else if (k === 'D' && Array.isArray(v)) gs.dashed = Array.isArray(v[0]) && v[0].some((q: number) => q > 0);
        }
        break;
      }
      case OPS.constructPath: {
        const d = args[1]?.[0];
        if (d) handlePath(args[0] as number, d as ArrayLike<number>);
        break;
      }
      case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintImageMaskXObject:
        imageCount++; break;
      default: break;
    }
  }
  return { width: size.width, height: size.height, segs, fills, curves, imageCount };
}

/** Convert pdf.js text content into page-space text items. */
export function extractText(
  content: { items: ArrayLike<any> },
  base: Matrix,
): TextItem[] {
  const out: TextItem[] = [];
  for (let i = 0; i < content.items.length; i++) {
    const it = content.items[i];
    if (!it || typeof it.str !== 'string' || !it.str.trim()) continue;
    const t = it.transform as number[];
    if (!t || t.length < 6) continue;
    const tm = mulMatrix(t as unknown as Matrix, base); // text space -> page space
    const w = Number(it.width) || 0;
    const h = Number(it.height) || Math.hypot(t[2], t[3]);
    const hh = h > 0 ? h : Math.hypot(t[2], t[3]);
    // the item width is in user-space units along the baseline direction
    const ux = Math.hypot(t[0], t[1]) || 1;
    const dir = { x: t[0] / ux, y: t[1] / ux };
    const up = { x: -dir.y, y: dir.x };
    const o = { x: t[4], y: t[5] };
    const corners = [
      o,
      { x: o.x + dir.x * w, y: o.y + dir.y * w },
      { x: o.x + dir.x * w + up.x * hh, y: o.y + dir.y * w + up.y * hh },
      { x: o.x + up.x * hh, y: o.y + up.y * hh },
    ].map((c) => applyMatrix(base, c.x, c.y));
    const xs = corners.map((c) => c.x), ys = corners.map((c) => c.y);
    const ang = (Math.atan2(tm[1], tm[0]) * 180) / Math.PI;
    out.push({
      str: it.str,
      x: tm[4], y: tm[5],
      x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys),
      size: hh,
      angle: Math.round(ang * 10) / 10,
    });
  }
  return out;
}
