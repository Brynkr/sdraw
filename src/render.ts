// Draws a document onto a 2D canvas. Used for the screen and for PNG export.
// The context is given a model→pixel transform; everything is drawn in model mm.

import { Pt, Box, add, mul, mid, sub, norm, len } from './geom';
import {
  Doc, Shape, WallShape, DimShape, TextShape, OpeningShape, RoomShape, BoundaryShape, Style, dimGeometry, textHeight, textLines, isVisible,
  polyArea, polyCentroid, PT_MM,
  openingGeom, openingsByWall, wallPieces, bounds,
  FONT_FAMILY, DIM_TEXT_MM, DIM_TICK_MM, DIM_EXT_GAP_MM, DIM_EXT_OVER_MM,
} from './model';
import { formatLen, formatArea } from './units';
import { FENCE_TYPES } from './hr/core/site';

export interface RenderOpts {
  /** Pixels per model mm. */
  z: number;
  tx: number;
  ty: number;
  /** Smallest line width in pixels (1 on screen so hairlines stay visible). */
  minPx: number;
  /** Shapes to skip (e.g. the originals while dragging a preview). */
  skip?: Set<string>;
  /** Paint a blank gap under door/window previews (they aren't cutting the wall yet). */
  previewGap?: boolean;
  /** Storey to draw (default: the active one). */
  level?: string;
  /** Leave out shapes outside `box` (model mm). boxes[i] is drawnBox() of doc.shapes[i]. */
  within?: { box: Box; boxes: Box[] };
  /** Leave out text smaller than this many pixels (on screen it's only a smudge). */
  minText?: number;
}

/** A box around everything drawn for a shape, line weights and labels included (generous). */
export function drawnBox(s: Shape, doc: Doc): Box {
  const b = bounds(s, doc);
  let pad = s.style.strokeWidth * doc.scale * 5; // a sharp corner reaches 5 line widths out
  if (s.type === 'room') pad += Math.max(s.name.length, 12) * 9 * PT_MM * doc.scale * 0.5;
  else if (s.type === 'boundary') pad += 30 * 7 * PT_MM * doc.scale * 0.5;
  else if (s.type === 'dim') pad += 12 * DIM_TEXT_MM * doc.scale * 0.5;
  return { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
}

export function dashArray(style: Style, doc: Doc, lw: number): number[] {
  const k = doc.scale;
  if (style.dash === 'dashed') return [Math.max(3 * k, lw * 4), Math.max(1.5 * k, lw * 2)];
  if (style.dash === 'dotted') return [Math.max(0.01, lw * 0.01), Math.max(1 * k, lw * 2.5)];
  return [];
}

export function renderDoc(ctx: CanvasRenderingContext2D, doc: Doc, o: RenderOpts) {
  ctx.save();
  ctx.setTransform(o.z, 0, 0, o.z, o.tx, o.ty);
  ctx.lineJoin = 'miter';
  const level = o.level ?? doc.activeLevel;
  const byLayer = new Map<string, Shape[]>(doc.layers.filter((l) => l.visible).map((l) => [l.id, []]));
  const v = o.within?.box, boxes = o.within?.boxes;
  doc.shapes.forEach((s, i) => {
    if (s.level !== level || o.skip?.has(s.id)) return;
    if (v && boxes) {
      const b = boxes[i];
      if (b.x0 > v.x1 || b.x1 < v.x0 || b.y0 > v.y1 || b.y1 < v.y0) return;
    }
    byLayer.get(s.layer)?.push(s);
  });
  for (const shapes of byLayer.values()) if (shapes.length) drawShapes(ctx, doc, shapes, o);
  ctx.restore();
}

/** Draw a list of shapes (already in model transform). Walls are drawn first so their joints merge. */
export function drawShapes(ctx: CanvasRenderingContext2D, doc: Doc, shapes: Shape[], o: RenderOpts) {
  // Rooms go underneath, then walls (so their joints merge), then everything else.
  for (const s of shapes) if (s.type === 'room') drawShape(ctx, doc, s, o);
  const walls = shapes.filter((s): s is WallShape => s.type === 'wall');
  if (walls.length) drawWalls(ctx, doc, walls, o);
  for (const s of shapes) if (s.type !== 'wall' && s.type !== 'room') drawShape(ctx, doc, s, o);
}

const lineW = (style: Style, doc: Doc, o: RenderOpts) => Math.max(style.strokeWidth * doc.scale, o.minPx / o.z);

const textShows = (h: number, o: RenderOpts) => !o.minText || h * o.z >= o.minText;

export interface WallStroke { a: Pt; b: Pt; width: number; color: string }

/**
 * Walls are drawn in two passes: a slightly fatter outline in the stroke colour, then the fill
 * on top. Where walls meet, the fills overlap and merge into one solid with a clean outline.
 * Each wall is split into solid pieces around its openings; the free wall ends extend by half
 * the thickness (like a square line cap) and cut ends get a thin jamb line.
 */
export function wallStrokes(doc: Doc, walls: WallShape[], lw: (w: WallShape) => number): { outline: WallStroke[]; fill: WallStroke[] } {
  const hosted = openingsByWall(doc);
  const outline: WallStroke[] = [], fill: WallStroke[] = [];
  for (const w of walls) {
    const v = sub(w.b, w.a);
    if (len(v) < 1e-6) continue;
    const d = norm(v);
    const sw = lw(w);
    const half = w.thickness / 2;
    for (const p of wallPieces(w, hosted.get(w.id))) {
      const at = (s: number) => add(w.a, mul(d, s));
      outline.push({
        a: at(p.s0 - (p.end0 ? half + sw : sw)), b: at(p.s1 + (p.end1 ? half + sw : sw)),
        width: w.thickness + 2 * sw, color: w.style.stroke,
      });
      fill.push({ a: at(p.s0 - (p.end0 ? half : 0)), b: at(p.s1 + (p.end1 ? half : 0)), width: w.thickness, color: w.style.fill ?? '#ffffff' });
    }
  }
  return { outline, fill };
}

function drawWalls(ctx: CanvasRenderingContext2D, doc: Doc, walls: WallShape[], o: RenderOpts) {
  const { outline, fill } = wallStrokes(doc, walls, (w) => lineW(w.style, doc, o));
  ctx.save();
  ctx.lineCap = 'butt';
  let color = '', width = -1;
  for (const list of [outline, fill]) for (const s of list) {
    if (s.color !== color) ctx.strokeStyle = color = s.color;
    if (s.width !== width) ctx.lineWidth = width = s.width;
    strokeSeg(ctx, s);
  }
  ctx.restore();
}

export interface OpeningParts {
  lines: [number, number, number, number][];
  arcs: { cx: number; cy: number; r: number; a0: number; a1: number; ccw: boolean; x0: number; y0: number; x1: number; y1: number }[];
  /** Footprint of the gap in the wall (used to blank the wall in previews). */
  gap: Pt[];
}

/** Door/window symbol geometry, shared by canvas and SVG output. */
export function openingParts(doc: Doc, s: OpeningShape, wall?: WallShape): OpeningParts | null {
  const g = openingGeom(doc, s, wall);
  if (!g) return null;
  const lines: OpeningParts['lines'] = [];
  const arcs: OpeningParts['arcs'] = [];
  const seg = (p: Pt, q: Pt) => lines.push([p.x, p.y, q.x, q.y]);
  const off = (p: Pt, k: number) => add(p, mul(g.n, k));
  const h = g.th / 2;
  if (s.kind === 'door') {
    const hinge = s.hinge === 'start' ? g.j0 : g.j1;
    const other = s.hinge === 'start' ? g.j1 : g.j0;
    const hf = off(hinge, s.side * h);
    const tip = off(hf, s.side * g.w);
    const of = off(other, s.side * h);
    seg(hf, tip); // door leaf
    const a0 = Math.atan2(tip.y - hf.y, tip.x - hf.x);
    const a1 = Math.atan2(of.y - hf.y, of.x - hf.x);
    let delta = a1 - a0;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta <= -Math.PI) delta += 2 * Math.PI;
    arcs.push({ cx: hf.x, cy: hf.y, r: g.w, a0, a1, ccw: delta < 0, x0: tip.x, y0: tip.y, x1: of.x, y1: of.y });
  } else if (s.kind === 'window') {
    // Sill lines on both faces plus a double line for the glass.
    seg(off(g.j0, h), off(g.j1, h));
    seg(off(g.j0, -h), off(g.j1, -h));
    seg(off(g.j0, g.th * 0.1), off(g.j1, g.th * 0.1));
    seg(off(g.j0, -g.th * 0.1), off(g.j1, -g.th * 0.1));
  }
  return { lines, arcs, gap: [off(g.j0, h), off(g.j1, h), off(g.j1, -h), off(g.j0, -h)] };
}

function drawOpening(ctx: CanvasRenderingContext2D, doc: Doc, s: OpeningShape, o: RenderOpts) {
  const parts = openingParts(doc, s);
  if (!parts) return;
  if (o.previewGap) {
    // The real gap is cut when the opening is in the document; previews just blank it out.
    const g = parts.gap;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(g[0].x, g[0].y);
    for (const p of g.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = s.style.stroke;
  ctx.lineWidth = lineW(s.style, doc, o);
  ctx.lineCap = 'butt';
  ctx.beginPath();
  for (const [x0, y0, x1, y1] of parts.lines) { ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
  ctx.stroke();
  for (const a of parts.arcs) {
    ctx.beginPath();
    ctx.lineWidth = lineW(s.style, doc, o) * 0.6;
    ctx.arc(a.cx, a.cy, a.r, a.a0, a.a1, a.ccw);
    ctx.stroke();
  }
}

function strokeSeg(ctx: CanvasRenderingContext2D, w: { a: { x: number; y: number }; b: { x: number; y: number } }) {
  ctx.beginPath();
  ctx.moveTo(w.a.x, w.a.y);
  ctx.lineTo(w.b.x, w.b.y);
  ctx.stroke();
}

function applyStroke(ctx: CanvasRenderingContext2D, style: Style, doc: Doc, o: RenderOpts) {
  const lw = lineW(style, doc, o);
  ctx.lineWidth = lw;
  ctx.strokeStyle = style.stroke;
  ctx.setLineDash(dashArray(style, doc, lw));
  ctx.lineCap = style.dash === 'dotted' ? 'round' : 'butt';
}

export function drawShape(ctx: CanvasRenderingContext2D, doc: Doc, s: Shape, o: RenderOpts) {
  ctx.save();
  switch (s.type) {
    case 'line':
      applyStroke(ctx, s.style, doc, o);
      strokeSeg(ctx, s);
      break;
    case 'wall':
      drawWalls(ctx, doc, [s], o);
      break;
    case 'rect':
      ctx.beginPath();
      ctx.rect(s.x, s.y, s.w, s.h);
      fillStroke(ctx, s.style, doc, o);
      break;
    case 'ellipse':
      ctx.beginPath();
      ctx.ellipse(s.cx, s.cy, Math.max(s.rx, 0.001), Math.max(s.ry, 0.001), 0, 0, Math.PI * 2);
      fillStroke(ctx, s.style, doc, o);
      break;
    case 'poly':
      if (s.pts.length < 2) break;
      ctx.beginPath();
      ctx.moveTo(s.pts[0].x, s.pts[0].y);
      for (const p of s.pts.slice(1)) ctx.lineTo(p.x, p.y);
      if (s.closed) ctx.closePath();
      fillStroke(ctx, s.closed ? s.style : { ...s.style, fill: null }, doc, o);
      break;
    case 'text':
      if (textShows(textHeight(s, doc), o)) drawText(ctx, doc, s);
      break;
    case 'dim':
      drawDim(ctx, doc, s, o);
      break;
    case 'opening':
      drawOpening(ctx, doc, s, o);
      break;
    case 'boundary': {
      if (s.pts.length < 2) break;
      ctx.beginPath();
      ctx.moveTo(s.pts[0].x, s.pts[0].y);
      for (const p of s.pts.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.closePath();
      fillStroke(ctx, { ...s.style, fill: null }, doc, o);
      if (!textShows(7 * PT_MM * doc.scale, o)) break;
      ctx.setLineDash([]);
      ctx.fillStyle = s.style.stroke;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const l of boundaryLabels(doc, s)) {
        ctx.save();
        ctx.translate(l.at.x, l.at.y);
        ctx.rotate(l.angle);
        ctx.font = `${l.h}px ${FONT_FAMILY}`;
        ctx.fillText(l.text, 0, 0);
        ctx.restore();
      }
      break;
    }
    case 'room': {
      if (s.pts.length < 3) break;
      ctx.beginPath();
      ctx.moveTo(s.pts[0].x, s.pts[0].y);
      for (const p of s.pts.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.closePath();
      fillStroke(ctx, s.style, doc, o);
      if (!textShows(9 * PT_MM * doc.scale, o)) break;
      const l = roomLabel(doc, s);
      ctx.fillStyle = '#5b616b';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 ${l.h}px ${FONT_FAMILY}`;
      ctx.fillText(l.name, l.at.x, l.at.y - l.h * 0.6);
      ctx.font = `${l.h * 0.85}px ${FONT_FAMILY}`;
      ctx.fillText(l.area, l.at.x, l.at.y + l.h * 0.6);
      break;
    }
  }
  ctx.restore();
}

function fillStroke(ctx: CanvasRenderingContext2D, style: Style, doc: Doc, o: RenderOpts) {
  if (style.fill) {
    ctx.fillStyle = style.fill;
    ctx.fill();
  }
  if (style.strokeWidth > 0) {
    applyStroke(ctx, style, doc, o);
    ctx.stroke();
  }
}

function drawText(ctx: CanvasRenderingContext2D, doc: Doc, s: TextShape) {
  const h = textHeight(s, doc);
  ctx.fillStyle = s.style.stroke;
  ctx.font = `${h}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'top';
  textLines(s).forEach((line, i) => ctx.fillText(line, s.x, s.y + i * h * 1.2));
}

/** Angle (radians) that keeps text along direction d reading left-to-right / bottom-to-top. */
export function readableAngle(d: { x: number; y: number }) {
  let a = Math.atan2(d.y, d.x);
  if (a > Math.PI / 2 + 1e-6) a -= Math.PI;
  else if (a <= -Math.PI / 2 - 1e-6) a += Math.PI;
  return a;
}

export interface DimParts {
  lines: [number, number, number, number][];
  text: string;
  textPos: { x: number; y: number };
  textAngle: number;
  textH: number;
}

/** Shared dimension layout for canvas and SVG output. */
export function dimParts(doc: Doc, s: DimShape): DimParts {
  const g = dimGeometry(doc, s);
  const k = doc.scale;
  const lines: DimParts['lines'] = [];
  const seg = (p: { x: number; y: number }, q: { x: number; y: number }) => lines.push([p.x, p.y, q.x, q.y]);
  // Extension lines run from the measured point toward the dimension line.
  for (const [p, q] of [[g.a, g.a2], [g.b, g.b2]] as const) {
    const v = sub(q, p);
    if (len(v) > DIM_EXT_GAP_MM * k) {
      const e = norm(v);
      seg(add(p, mul(e, DIM_EXT_GAP_MM * k)), add(q, mul(e, DIM_EXT_OVER_MM * k)));
    }
  }
  const over = mul(g.dir, DIM_EXT_OVER_MM * k * 0.8);
  seg(sub(g.a2, over), add(g.b2, over));
  // Architectural oblique ticks.
  const t = mul(norm(add(g.dir, g.n)), (DIM_TICK_MM * k) / 2);
  for (const p of [g.a2, g.b2]) seg(sub(p, t), add(p, t));
  const side = s.offset >= 0 ? g.n : mul(g.n, -1);
  const textH = DIM_TEXT_MM * k;
  return {
    lines,
    // Plans conventionally omit the metric unit on dimensions; imperial keeps ' and ".
    text: formatLen(g.length, doc.units, false),
    textPos: add(mid(g.a2, g.b2), mul(side, textH * 0.95)),
    textAngle: readableAngle(g.dir),
    textH,
  };
}

function drawDim(ctx: CanvasRenderingContext2D, doc: Doc, s: DimShape, o: RenderOpts) {
  const p = dimParts(doc, s);
  ctx.strokeStyle = s.style.stroke;
  ctx.lineWidth = lineW(s.style, doc, o);
  ctx.lineCap = 'butt';
  ctx.beginPath();
  for (const [x0, y0, x1, y1] of p.lines) {
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
  }
  ctx.stroke();
  if (!textShows(p.textH, o)) return;
  ctx.translate(p.textPos.x, p.textPos.y);
  ctx.rotate(p.textAngle);
  ctx.font = `${p.textH}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = s.style.stroke;
  ctx.fillText(p.text, 0, 0);
}

/** Fence type and height along each side of the land boundary (7 pt on paper, just inside the line). */
export function boundaryLabels(doc: Doc, s: BoundaryShape) {
  const h = 7 * PT_MM * doc.scale;
  const inside = polyArea(s.pts) > 0 ? polyCentroid(s.pts) : s.pts[0];
  const out: { text: string; at: { x: number; y: number }; angle: number; h: number }[] = [];
  s.pts.forEach((a, i) => {
    const b = s.pts[(i + 1) % s.pts.length];
    const f = a.fence ?? s.fence;
    if (f.type === 'none' || len(sub(b, a)) < h * 8) return;
    const d = norm(sub(b, a));
    let n = { x: d.y, y: -d.x };
    const m = mid(a, b);
    if ((inside.x - m.x) * n.x + (inside.y - m.y) * n.y < 0) n = mul(n, -1);
    const name = FENCE_TYPES.find((t) => t.type === f.type)?.label ?? f.type;
    out.push({ text: `${name} ${formatLen(f.height, doc.units)}`, at: add(m, mul(n, h)), angle: readableAngle(d), h });
  });
  return out;
}

/** Room name and floor area, centred in the room (9 pt on paper). */
export function roomLabel(doc: Doc, s: RoomShape) {
  return { name: s.name || 'Room', area: formatArea(polyArea(s.pts), doc.units), at: polyCentroid(s.pts), h: 9 * PT_MM * doc.scale };
}

export const visibleShapes = (doc: Doc) => doc.shapes.filter((s) => isVisible(doc, s));
