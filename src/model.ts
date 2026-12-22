// Document model: shapes, layers, and the geometry each shape exposes
// (key points for handles/snapping, hit testing, bounds, moving).

import {
  Pt, Box, add, sub, mul, dot, dist, mid, norm, perp, distToSeg, pointInPoly, boxOf, extendBox, emptyBox,
} from './geom';
import { Units, defaultGrid } from './units';
import type { Material, LowerRoofSettings, FenceSpec } from './hr/core/model';
import { defaultMaterials, DEFAULT_WALL_MATERIAL_ID, DEFAULT_FLOOR_MATERIAL_ID, DEFAULT_ROOF_MATERIAL_ID } from './hr/core/defaults';

export type { Material, LowerRoofSettings, FenceSpec };

export type Dash = 'solid' | 'dashed' | 'dotted';

export interface Style {
  stroke: string;
  /** Line weight in millimetres on paper (scaled by the drawing scale). */
  strokeWidth: number;
  fill: string | null;
  dash: Dash;
}

/** A dimension end: a fixed point, optionally attached to a key point of another shape. */
export interface Anchor extends Pt { ref?: { id: string; key: string } }

/** layer = what kind of thing (drawing organisation); level = which storey it is on. */
interface Base { id: string; layer: string; level: string; style: Style }
export interface LineShape extends Base { type: 'line'; a: Pt; b: Pt }
/** height: mm, for 3D; missing = its storey's wall height. material: id in doc.materials. */
export interface WallShape extends Base { type: 'wall'; a: Pt; b: Pt; thickness: number; height?: number; material?: string }
export interface RectShape extends Base { type: 'rect'; x: number; y: number; w: number; h: number }
/** A room: a named floor area (a floor slab in 3D). */
export interface RoomShape extends Base { type: 'room'; pts: Pt[]; name: string; floor?: string }
export interface EllipseShape extends Base { type: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
export interface PolyShape extends Base { type: 'poly'; pts: Pt[]; closed: boolean }
/** Text: (x, y) is the top-left corner; size is in points on paper. */
export interface TextShape extends Base { type: 'text'; x: number; y: number; text: string; size: number }
export type DimMode = 'aligned' | 'h' | 'v';
export interface DimShape extends Base { type: 'dim'; a: Anchor; b: Anchor; offset: number; mode: DimMode }

export type OpeningKind = 'door' | 'window' | 'opening';
/**
 * A door, window or plain opening hosted in a wall. It cuts a gap in the wall.
 * t = distance (mm) from the wall's start point to the opening's centre, along the wall.
 * hinge = which jamb a door hangs on; side = which face of the wall it swings towards.
 */
export interface OpeningShape extends Base {
  type: 'opening'; kind: OpeningKind; wall: string; t: number; width: number; hinge: 'start' | 'end'; side: 1 | -1;
  /** 3D only, mm. Missing = defaults for the kind (see openingHeights). */
  height?: number;
  sill?: number;
}

/** Height and sill (mm) of an opening, filling in defaults by kind. */
export function openingHeights(o: OpeningShape): { height: number; sill: number } {
  const d = o.kind === 'window' ? { height: 1200, sill: 900 } : { height: 2100, sill: 0 };
  return { height: o.height ?? d.height, sill: o.sill ?? d.sill };
}

/**
 * The land boundary (one per drawing): a closed outline with fences. fence = the default for
 * every side; pts[i].fence overrides the side from pts[i] to pts[i+1]. Fence heights in mm.
 */
export interface BoundaryShape extends Base { type: 'boundary'; pts: BoundaryPoint[]; fence: FenceSpec; showLine: boolean }

export type Shape = LineShape | WallShape | RectShape | EllipseShape | PolyShape | TextShape | DimShape | OpeningShape | RoomShape | BoundaryShape;
export type ShapeType = Shape['type'];

export interface Layer { id: string; name: string; visible: boolean; locked: boolean }

/** A storey. Lengths in mm. */
export interface Level {
  id: string;
  name: string;
  elevation: number; // floor level above ground
  height: number; // default wall height
  slab: number; // floor slab thickness
  /** Roof over parts of this storey with nothing above. Missing = auto. */
  lowerRoof?: LowerRoofSettings;
  /** Eave outline (from PDF detection), mm. */
  roofOutline?: { rects: { x0: number; y0: number; x1: number; y1: number }[]; overhang: number };
}

export interface RoofSettings {
  type: RoofType;
  pitch: number; // degrees
  overhang: number; // mm
  material: string;
  ridge: 'x' | 'y' | 'auto';
}

export interface BoundaryPoint extends Pt { fence?: FenceSpec }

/** A traced image (or rasterised PDF page) under one storey's plan. */
export interface Underlay {
  id: string;
  level: string;
  name: string;
  dataUrl: string;
  pixelWidth: number;
  pixelHeight: number;
  mmPerPixel: number;
  x: number; // top-left corner, mm
  y: number;
  rotation: number; // degrees
  opacity: number;
  visible: boolean;
}

export interface Doc {
  app: 'sdraw';
  version: 2;
  units: Units;
  /** Drawing scale denominator: 50 means 1:50. */
  scale: number;
  /** Grid spacing in mm, and how many grid cells make a major line. */
  grid: number;
  gridMajor: number;
  layers: Layer[]; // bottom to top
  activeLayer: string;
  shapes: Shape[]; // drawing order within a layer
  levels: Level[]; // bottom to top
  activeLevel: string;
  materials: Record<string, Material>;
  roof: RoofSettings;
  underlays: Underlay[];
}

export type RoofType = 'none' | 'flat' | 'gable' | 'hip';

const imperial = (u: Units) => u === 'in' || u === 'ft';
export const defaultWallHeight = (u: Units) => (imperial(u) ? 2438.4 : 2400); // 8' or 2.4 m
export const defaultSlab = (u: Units) => (imperial(u) ? 203.2 : 200);

export function newLevel(units: Units, name = 'Ground floor', elevation = 0): Level {
  return { id: newId(), name, elevation, height: defaultWallHeight(units), slab: defaultSlab(units) };
}

export function defaultRoof(units: Units): RoofSettings {
  return { type: 'gable', pitch: 25, overhang: imperial(units) ? 457.2 : 450, material: DEFAULT_ROOF_MATERIAL_ID, ridge: 'auto' };
}

export const activeLevelOf = (doc: Doc): Level => doc.levels.find((l) => l.id === doc.activeLevel) ?? doc.levels[0];
export const levelById = (doc: Doc, id: string) => doc.levels.find((l) => l.id === id);
/** The storey directly below the active one, if any. */
export function levelBelow(doc: Doc): Level | null {
  const i = doc.levels.findIndex((l) => l.id === doc.activeLevel);
  return i > 0 ? doc.levels[i - 1] : null;
}
export const wallMaterial = (w: WallShape) => w.material ?? DEFAULT_WALL_MATERIAL_ID;
export const roomFloor = (r: RoomShape) => r.floor ?? DEFAULT_FLOOR_MATERIAL_ID;

let idCounter = 0;
export const newId = () => Date.now().toString(36) + (idCounter++).toString(36) + Math.random().toString(36).slice(2, 6);

export const TYPE_LABEL: Record<ShapeType, string> = {
  line: 'Line', wall: 'Wall', rect: 'Rectangle', ellipse: 'Ellipse', poly: 'Polyline', text: 'Text', dim: 'Dimension',
  opening: 'Opening', room: 'Room', boundary: 'Land boundary',
};
export const OPENING_LABEL: Record<OpeningKind, string> = { door: 'Door', window: 'Window', opening: 'Opening' };
export const shapeLabel = (s: Shape) => (s.type === 'opening' ? OPENING_LABEL[s.kind] : TYPE_LABEL[s.type]);

export function defaultStyles(): Record<ShapeType, Style> {
  return {
    line: { stroke: '#1d1d1f', strokeWidth: 0.35, fill: null, dash: 'solid' },
    wall: { stroke: '#1d1d1f', strokeWidth: 0.5, fill: '#b9b9b9', dash: 'solid' },
    rect: { stroke: '#1d1d1f', strokeWidth: 0.25, fill: null, dash: 'solid' },
    ellipse: { stroke: '#1d1d1f', strokeWidth: 0.25, fill: null, dash: 'solid' },
    poly: { stroke: '#1d1d1f', strokeWidth: 0.25, fill: null, dash: 'solid' },
    text: { stroke: '#1d1d1f', strokeWidth: 0.25, fill: null, dash: 'solid' },
    dim: { stroke: '#1f4fa8', strokeWidth: 0.18, fill: null, dash: 'solid' },
    opening: { stroke: '#1d1d1f', strokeWidth: 0.25, fill: null, dash: 'solid' },
    room: { stroke: '#8a8f98', strokeWidth: 0.13, fill: null, dash: 'dashed' },
    boundary: { stroke: '#3a7d44', strokeWidth: 0.35, fill: null, dash: 'dashed' },
  };
}

export function newDoc(units: Units = 'mm'): Doc {
  const g = defaultGrid(units);
  const layers: Layer[] = ['Site', 'Walls', 'Rooms', 'Furniture', 'Dimensions', 'Notes'].map((name) => ({
    id: newId(), name, visible: true, locked: false,
  }));
  const level = newLevel(units);
  return {
    app: 'sdraw', version: 2, units, scale: 50, grid: g.grid, gridMajor: g.major,
    layers, activeLayer: layers[1].id, shapes: [],
    levels: [level], activeLevel: level.id, materials: defaultMaterials(), roof: defaultRoof(units), underlays: [],
  };
}

export const cloneShape = <T extends Shape>(s: T): T => JSON.parse(JSON.stringify(s));

// ---------- lookups ----------

interface ShapeIndex { n: number; at: Map<string, number>; hosted: Map<string, OpeningShape[]> }
const indexes = new WeakMap<Shape[], ShapeIndex>();

/**
 * Where each shape is in the list, and the openings in each wall. Rebuilt when the list is a new
 * array or has changed length, so shapes must be added, removed or reordered (never swapped in
 * place), and an id or an opening's wall must not change once it is in the drawing.
 */
function shapeIndex(shapes: Shape[]): ShapeIndex {
  let ix = indexes.get(shapes);
  if (ix && ix.n === shapes.length) return ix;
  ix = { n: shapes.length, at: new Map(), hosted: new Map() };
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    if (!ix.at.has(s.id)) ix.at.set(s.id, i);
    if (s.type !== 'opening') continue;
    const list = ix.hosted.get(s.wall);
    if (list) list.push(s); else ix.hosted.set(s.wall, [s]);
  }
  indexes.set(shapes, ix);
  return ix;
}

/** The shape with this id, without searching the whole list. */
export function findShape(doc: Doc, id: string): Shape | undefined {
  const i = shapeIndex(doc.shapes).at.get(id);
  return i === undefined ? undefined : doc.shapes[i];
}

// ---------- key points ----------

export interface KeyPt { key: string; p: Pt; kind: 'end' | 'mid' | 'center' | 'corner' | 'quad' | 'origin' }

function rectCorners(s: RectShape): Pt[] {
  return [
    { x: s.x, y: s.y }, { x: s.x + s.w, y: s.y }, { x: s.x + s.w, y: s.y + s.h }, { x: s.x, y: s.y + s.h },
  ];
}

/** Every named point on a shape (used for snapping and dimension attachment). */
export function keyPoints(s: Shape, doc?: Doc): KeyPt[] {
  switch (s.type) {
    case 'line':
    case 'wall':
      return [
        { key: 'a', p: s.a, kind: 'end' }, { key: 'b', p: s.b, kind: 'end' }, { key: 'm', p: mid(s.a, s.b), kind: 'mid' },
      ];
    case 'rect': {
      const c = rectCorners(s);
      const out: KeyPt[] = c.map((p, i) => ({ key: 'c' + i, p, kind: 'corner' as const }));
      c.forEach((p, i) => out.push({ key: 'm' + i, p: mid(p, c[(i + 1) % 4]), kind: 'mid' }));
      out.push({ key: 'ctr', p: { x: s.x + s.w / 2, y: s.y + s.h / 2 }, kind: 'center' });
      return out;
    }
    case 'ellipse':
      return [
        { key: 'ctr', p: { x: s.cx, y: s.cy }, kind: 'center' },
        { key: 'q0', p: { x: s.cx + s.rx, y: s.cy }, kind: 'quad' },
        { key: 'q1', p: { x: s.cx, y: s.cy + s.ry }, kind: 'quad' },
        { key: 'q2', p: { x: s.cx - s.rx, y: s.cy }, kind: 'quad' },
        { key: 'q3', p: { x: s.cx, y: s.cy - s.ry }, kind: 'quad' },
      ];
    case 'poly': {
      const out: KeyPt[] = s.pts.map((p, i) => ({ key: 'p' + i, p, kind: 'end' as const }));
      const n = s.closed ? s.pts.length : s.pts.length - 1;
      for (let i = 0; i < n; i++) out.push({ key: 'e' + i, p: mid(s.pts[i], s.pts[(i + 1) % s.pts.length]), kind: 'mid' });
      return out;
    }
    case 'room': {
      const out: KeyPt[] = s.pts.map((p, i) => ({ key: 'p' + i, p, kind: 'end' as const }));
      for (let i = 0; i < s.pts.length; i++) out.push({ key: 'e' + i, p: mid(s.pts[i], s.pts[(i + 1) % s.pts.length]), kind: 'mid' });
      out.push({ key: 'ctr', p: polyCentroid(s.pts), kind: 'center' });
      return out;
    }
    case 'boundary': {
      const out: KeyPt[] = s.pts.map((p, i) => ({ key: 'p' + i, p, kind: 'corner' as const }));
      for (let i = 0; i < s.pts.length; i++) out.push({ key: 'e' + i, p: mid(s.pts[i], s.pts[(i + 1) % s.pts.length]), kind: 'mid' });
      return out;
    }
    case 'text':
      return [{ key: 'o', p: { x: s.x, y: s.y }, kind: 'origin' }];
    case 'dim': {
      if (!doc) return [];
      const g = dimGeometry(doc, s);
      return [{ key: 'a', p: g.a2, kind: 'end' }, { key: 'b', p: g.b2, kind: 'end' }];
    }
    case 'opening': {
      const g = doc && openingGeom(doc, s);
      if (!g) return [];
      return [
        { key: 'j0', p: g.j0, kind: 'end' }, { key: 'j1', p: g.j1, kind: 'end' }, { key: 'c', p: g.c, kind: 'mid' },
      ];
    }
  }
}

/** Points the user can drag to reshape. */
export function handles(s: Shape, doc: Doc): KeyPt[] {
  switch (s.type) {
    case 'line': case 'wall': return keyPoints(s).filter((k) => k.kind === 'end');
    case 'rect': return keyPoints(s).filter((k) => k.kind === 'corner');
    case 'ellipse': return keyPoints(s).filter((k) => k.kind === 'quad');
    case 'poly': case 'room': return keyPoints(s).filter((k) => k.kind === 'end');
    case 'boundary': return keyPoints(s).filter((k) => k.kind === 'corner');
    case 'text': return [];
    case 'opening': return keyPoints(s, doc).filter((k) => k.kind === 'end');
    case 'dim': {
      const g = dimGeometry(doc, s);
      return [
        { key: 'a', p: g.a, kind: 'end' }, { key: 'b', p: g.b, kind: 'end' },
        { key: 'off', p: mid(g.a2, g.b2), kind: 'mid' },
      ];
    }
  }
}

export function getKeyPoint(s: Shape, key: string, doc?: Doc): Pt | null {
  if (s.type === 'opening' && !doc) return null;
  return keyPoints(s, doc).find((k) => k.key === key)?.p ?? null;
}

/** Move one named point of a shape (mutates). */
export function setKeyPoint(s: Shape, key: string, p: Pt, doc: Doc) {
  switch (s.type) {
    case 'line': case 'wall':
      if (key === 'a') s.a = { ...p };
      else if (key === 'b') s.b = { ...p };
      return;
    case 'rect': {
      const i = parseInt(key.slice(1));
      if (key[0] !== 'c' || isNaN(i)) return;
      const opp = rectCorners(s)[(i + 2) % 4];
      s.x = Math.min(opp.x, p.x); s.y = Math.min(opp.y, p.y);
      s.w = Math.abs(p.x - opp.x); s.h = Math.abs(p.y - opp.y);
      return;
    }
    case 'ellipse':
      if (key === 'ctr') { s.cx = p.x; s.cy = p.y; }
      else if (key === 'q0' || key === 'q2') s.rx = Math.abs(p.x - s.cx);
      else if (key === 'q1' || key === 'q3') s.ry = Math.abs(p.y - s.cy);
      return;
    case 'poly': case 'room': {
      const i = parseInt(key.slice(1));
      if (key[0] === 'p' && s.pts[i]) s.pts[i] = { ...p };
      return;
    }
    case 'boundary': {
      const i = parseInt(key.slice(1));
      if (key[0] === 'p' && s.pts[i]) s.pts[i] = { ...s.pts[i], x: p.x, y: p.y }; // keep that side's fence
      return;
    }
    case 'text':
      s.x = p.x; s.y = p.y;
      return;
    case 'opening': {
      // Dragging a jamb resizes the opening; the other jamb stays put.
      const g = openingGeom(doc, s);
      if (!g || (key !== 'j0' && key !== 'j1')) return;
      const along = dot(sub(p, g.a), g.d);
      const fixed = key === 'j0' ? g.t + g.w / 2 : g.t - g.w / 2;
      const lo = Math.max(0, Math.min(along, fixed)), hi = Math.min(g.L, Math.max(along, fixed));
      if (hi - lo < 10) return;
      s.width = hi - lo;
      s.t = (lo + hi) / 2;
      return;
    }
    case 'dim':
      if (key === 'a' || key === 'b') s[key] = { x: p.x, y: p.y };
      else if (key === 'off') {
        const g = dimGeometry(doc, s);
        s.offset = dot(sub(p, g.a), g.n);
      }
      return;
  }
}

/** Translate a shape (mutates). Attached dimension ends stay attached. */
export function moveShape(s: Shape, d: Pt, doc: Doc, movingIds?: Set<string>) {
  const mv = (p: Pt) => { p.x += d.x; p.y += d.y; };
  switch (s.type) {
    case 'line': case 'wall': mv(s.a); mv(s.b); return;
    case 'rect': s.x += d.x; s.y += d.y; return;
    case 'ellipse': s.cx += d.x; s.cy += d.y; return;
    case 'poly': case 'room': case 'boundary': s.pts.forEach(mv); return;
    case 'text': s.x += d.x; s.y += d.y; return;
    case 'opening': {
      // Openings slide along their wall; if the wall itself is moving they ride along.
      if (movingIds?.has(s.wall)) return;
      const g = openingGeom(doc, s);
      if (g) s.t = clampT(s.t + dot(d, g.d), s.width, g.L);
      return;
    }
    case 'dim': {
      const attachedA = !!s.a.ref && !!findShape(doc, s.a.ref.id);
      const attachedB = !!s.b.ref && !!findShape(doc, s.b.ref.id);
      const followsA = attachedA && movingIds?.has(s.a.ref!.id);
      const followsB = attachedB && movingIds?.has(s.b.ref!.id);
      if (attachedA && attachedB && !followsA && !followsB) {
        // Both ends pinned to other shapes: dragging slides the dimension line instead.
        s.offset += dot(d, dimGeometry(doc, s).n);
        return;
      }
      if (!attachedA) mv(s.a);
      if (!attachedB) mv(s.b);
      return;
    }
  }
}

// ---------- dimensions ----------

export function resolveAnchor(doc: Doc, a: Anchor): Pt {
  if (a.ref) {
    const target = findShape(doc, a.ref.id);
    if (target && target.type !== 'dim') {
      const p = getKeyPoint(target, a.ref.key, doc);
      if (p) return p;
    }
  }
  return { x: a.x, y: a.y };
}

export interface DimGeom {
  a: Pt; b: Pt; // measured points
  a2: Pt; b2: Pt; // ends of the dimension line
  dir: Pt; n: Pt; // along / perpendicular unit vectors
  length: number;
}

export function dimGeometry(doc: Doc, s: DimShape): DimGeom {
  const a = resolveAnchor(doc, s.a);
  const b = resolveAnchor(doc, s.b);
  let dir: Pt;
  if (s.mode === 'h') dir = { x: b.x >= a.x ? 1 : -1, y: 0 };
  else if (s.mode === 'v') dir = { x: 0, y: b.y >= a.y ? 1 : -1 };
  else dir = norm(sub(b, a));
  const n = perp(dir);
  const a2 = add(a, mul(n, s.offset));
  const b2 = add(b, mul(n, s.offset - dot(sub(b, a), n)));
  return { a, b, a2, b2, dir, n, length: Math.abs(dot(sub(b, a), dir)) };
}

/** Refresh cached coordinates on attached dimension ends; detach from deleted shapes. */
export function syncDims(doc: Doc) {
  const stays = (s: Shape) => s.type !== 'opening' || findShape(doc, s.wall)?.type === 'wall';
  if (!doc.shapes.every(stays)) doc.shapes = doc.shapes.filter(stays);
  for (const s of doc.shapes) {
    if (s.type !== 'dim') continue;
    for (const k of ['a', 'b'] as const) {
      const an = s[k];
      if (!an.ref) continue;
      const p = resolveAnchor(doc, an);
      an.x = p.x; an.y = p.y;
      if (!findShape(doc, an.ref.id)) delete an.ref;
    }
  }
}

// ---------- segments, bounds, hit testing ----------

export interface Seg { a: Pt; b: Pt; aKey?: string; bKey?: string }

/** Straight edges of a shape (for intersection snapping and click-to-dimension). */
export function segments(s: Shape): Seg[] {
  switch (s.type) {
    case 'line': case 'wall': return [{ a: s.a, b: s.b, aKey: 'a', bKey: 'b' }];
    case 'rect': {
      const c = rectCorners(s);
      return c.map((p, i) => ({ a: p, b: c[(i + 1) % 4], aKey: 'c' + i, bKey: 'c' + ((i + 1) % 4) }));
    }
    case 'poly': case 'room': case 'boundary': {
      const out: Seg[] = [];
      const n = s.type !== 'poly' || s.closed ? s.pts.length : s.pts.length - 1;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % s.pts.length;
        out.push({ a: s.pts[i], b: s.pts[j], aKey: 'p' + i, bKey: 'p' + j });
      }
      return out;
    }
    default: return [];
  }
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** Width of a line of text at 100 px, remembered (measuring is slow and hovering asks constantly). */
const widths = new Map<string, number>();
function lineWidth100(ctx: CanvasRenderingContext2D, line: string): number {
  let w = widths.get(line);
  if (w === undefined) {
    ctx.font = `100px ${FONT_FAMILY}`;
    w = ctx.measureText(line).width;
    if (widths.size > 5000) widths.clear();
    widths.set(line, w);
  }
  return w;
}
export const FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
export const PT_MM = 25.4 / 72;

/** Text height in model mm. */
export const textHeight = (s: TextShape, doc: Doc) => s.size * PT_MM * doc.scale;

export function textLines(s: TextShape) { return s.text.split('\n'); }

export function textBox(s: TextShape, doc: Doc): Box {
  const h = textHeight(s, doc);
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  let w = 0;
  const lines = textLines(s);
  if (measureCtx) {
    for (const l of lines) w = Math.max(w, (lineWidth100(measureCtx, l) / 100) * h);
  } else w = Math.max(...lines.map((l) => l.length)) * h * 0.55;
  return { x0: s.x, y0: s.y, x1: s.x + Math.max(w, h * 0.3), y1: s.y + h * 1.2 * lines.length };
}

export function bounds(s: Shape, doc: Doc): Box {
  switch (s.type) {
    case 'line': return boxOf([s.a, s.b]);
    case 'wall': {
      const b = emptyBox();
      extendBox(b, s.a, s.thickness / 2); extendBox(b, s.b, s.thickness / 2);
      return b;
    }
    case 'rect': return { x0: s.x, y0: s.y, x1: s.x + s.w, y1: s.y + s.h };
    case 'ellipse': return { x0: s.cx - s.rx, y0: s.cy - s.ry, x1: s.cx + s.rx, y1: s.cy + s.ry };
    case 'poly': case 'room': case 'boundary': return boxOf(s.pts);
    case 'text': return textBox(s, doc);
    case 'opening': {
      const g = openingGeom(doc, s);
      if (!g) return emptyBox();
      return boxOf(openingOutline(g, s));
    }
    case 'dim': {
      const g = dimGeometry(doc, s);
      const b = boxOf([g.a, g.b, g.a2, g.b2]);
      const th = DIM_TEXT_MM * doc.scale * 1.6;
      extendBox(b, add(mid(g.a2, g.b2), mul(g.n, th)));
      return b;
    }
  }
}

/** Paper sizes (mm) used for dimension annotation. */
export const DIM_TEXT_MM = 2.5;
export const DIM_TICK_MM = 1.6;
export const DIM_EXT_GAP_MM = 1;
export const DIM_EXT_OVER_MM = 1.5;

/** Is model point p on the shape, within tolerance tol (mm)? */
export function hitTest(s: Shape, p: Pt, tol: number, doc: Doc): boolean {
  const hw = (s.style.strokeWidth * doc.scale) / 2;
  switch (s.type) {
    case 'line': return distToSeg(p, s.a, s.b) <= tol + hw;
    case 'wall': return distToSeg(p, s.a, s.b) <= tol + s.thickness / 2;
    case 'rect': {
      const c = rectCorners(s);
      if (s.style.fill && p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h) return true;
      return c.some((q, i) => distToSeg(p, q, c[(i + 1) % 4]) <= tol + hw);
    }
    case 'ellipse': {
      const rx = Math.max(s.rx, 1e-6), ry = Math.max(s.ry, 1e-6);
      const dx = (p.x - s.cx) / rx, dy = (p.y - s.cy) / ry;
      const r = Math.hypot(dx, dy);
      if (s.style.fill && r <= 1) return true;
      return Math.abs(r - 1) * Math.min(rx, ry) <= tol + hw;
    }
    case 'room':
      return pointInPoly(p, s.pts) || segments(s).some((g) => distToSeg(p, g.a, g.b) <= tol + hw);
    case 'boundary': // only its line: the whole site inside shouldn't catch clicks
      return segments(s).some((g) => distToSeg(p, g.a, g.b) <= tol + hw);
    case 'poly':
      if (s.closed && s.style.fill && pointInPoly(p, s.pts)) return true;
      return segments(s).some((g) => distToSeg(p, g.a, g.b) <= tol + hw);
    case 'text': {
      const b = textBox(s, doc);
      return p.x >= b.x0 - tol && p.x <= b.x1 + tol && p.y >= b.y0 - tol && p.y <= b.y1 + tol;
    }
    case 'opening': {
      const g = openingGeom(doc, s);
      if (!g) return false;
      if (distToSeg(p, g.j0, g.j1) <= g.th / 2 + tol) return true;
      if (s.kind !== 'door') return false;
      // Inside the door's swing quarter-circle.
      const hinge = s.hinge === 'start' ? g.j0 : g.j1;
      const sideN = mul(g.n, s.side);
      const hf = add(hinge, mul(sideN, g.th / 2));
      const v = sub(p, hf);
      const towardOther = s.hinge === 'start' ? 1 : -1;
      return dist(p, hf) <= g.w + tol && dot(v, sideN) >= -tol && dot(v, g.d) * towardOther >= -tol;
    }
    case 'dim': {
      const g = dimGeometry(doc, s);
      if (distToSeg(p, g.a2, g.b2) <= tol) return true;
      if (distToSeg(p, g.a, g.a2) <= tol || distToSeg(p, g.b, g.b2) <= tol) return true;
      const tc = add(mid(g.a2, g.b2), mul(g.n, DIM_TEXT_MM * doc.scale * 0.8));
      return dist(p, tc) <= DIM_TEXT_MM * doc.scale * 1.5 + tol;
    }
  }
}

/** Nearest straight edge of a shape to p, if within tol. */
export function nearestSeg(s: Shape, p: Pt, tol: number): Seg | null {
  let best: Seg | null = null, bd = tol;
  for (const g of segments(s)) {
    const d = distToSeg(p, g.a, g.b);
    if (d <= bd) { bd = d; best = g; }
  }
  return best;
}

// ---------- openings & connected walls ----------

export const clampT = (t: number, w: number, L: number) => (L <= w ? L / 2 : Math.min(Math.max(t, w / 2), L - w / 2));

export interface OpeningGeom {
  wall: WallShape;
  a: Pt; d: Pt; n: Pt; // wall start, unit direction, unit normal
  L: number; th: number; // wall length and thickness
  t: number; w: number; // centre position (clamped) and width
  c: Pt; j0: Pt; j1: Pt; // centre and jamb points on the wall centreline
}

export function openingGeom(doc: Doc, o: OpeningShape, wallOverride?: WallShape): OpeningGeom | null {
  const wall = wallOverride ?? (findShape(doc, o.wall) as WallShape | undefined);
  if (!wall || wall.type !== 'wall') return null;
  const v = sub(wall.b, wall.a);
  const L = Math.hypot(v.x, v.y);
  if (L < 1e-6) return null;
  const d = norm(v);
  const n = perp(d);
  const w = Math.min(o.width, L);
  const t = clampT(o.t, w, L);
  const c = add(wall.a, mul(d, t));
  return { wall, a: wall.a, d, n, L, th: wall.thickness, t, w, c, j0: add(c, mul(d, -w / 2)), j1: add(c, mul(d, w / 2)) };
}

/** Corners of the opening's footprint, including a door's swing. */
export function openingOutline(g: OpeningGeom, o: OpeningShape): Pt[] {
  const h = mul(g.n, g.th / 2);
  const pts = [add(g.j0, h), add(g.j1, h), sub(g.j1, h), sub(g.j0, h)];
  if (o.kind === 'door') {
    const s = mul(g.n, o.side * (g.th / 2 + g.w));
    pts.push(add(g.j0, s), add(g.j1, s));
  }
  return pts;
}

/** Openings hosted by each wall (shared: don't modify). */
export const openingsByWall = (doc: Doc): ReadonlyMap<string, OpeningShape[]> => shapeIndex(doc.shapes).hosted;

/** Solid stretches of a wall between its openings, as distances along the wall. */
export function wallPieces(w: WallShape, openings: OpeningShape[] | undefined): { s0: number; s1: number; end0: boolean; end1: boolean }[] {
  const L = dist(w.a, w.b);
  const gaps = (openings ?? [])
    .map((o) => { const ww = Math.min(o.width, L); const t = clampT(o.t, ww, L); return [t - ww / 2, t + ww / 2]; })
    .sort((x, y) => x[0] - y[0]);
  const out: { s0: number; s1: number; end0: boolean; end1: boolean }[] = [];
  let cur = 0;
  for (const [g0, g1] of gaps) {
    if (g0 > cur + 1e-6) out.push({ s0: cur, s1: g0, end0: cur === 0, end1: false });
    cur = Math.max(cur, g1);
  }
  if (cur < L - 1e-6 || !out.length && !gaps.length) out.push({ s0: cur, s1: L, end0: cur === 0, end1: true });
  return out;
}

/** Endpoints of other walls that touch point p (within 0.5 mm). */
export function wallEndsAt(doc: Doc, p: Pt, exclude: Set<string>): { id: string; key: 'a' | 'b' }[] {
  const out: { id: string; key: 'a' | 'b' }[] = [];
  for (const s of doc.shapes) {
    if (s.type !== 'wall' || exclude.has(s.id) || !isEditable(doc, s)) continue;
    if (dist(s.a, p) < 0.5) out.push({ id: s.id, key: 'a' });
    if (dist(s.b, p) < 0.5) out.push({ id: s.id, key: 'b' });
  }
  return out;
}

/** Move one end of a wall, keeping its doors and windows where they are on the plan. */
export function moveWallEnd(doc: Doc, w: WallShape, key: 'a' | 'b', p: Pt) {
  const hosted = openingsByWall(doc).get(w.id) ?? [];
  const centres = hosted.map((o) => openingGeom(doc, o)?.c ?? null);
  w[key] = { x: p.x, y: p.y };
  const d = norm(sub(w.b, w.a));
  hosted.forEach((o, i) => {
    const c = centres[i];
    if (c) o.t = dot(sub(c, w.a), d);
  });
}

export const layerOf = (doc: Doc, s: Shape) => doc.layers.find((l) => l.id === s.layer);
/** On a shown layer (any storey). */
export const layerShown = (doc: Doc, s: Shape) => layerOf(doc, s)?.visible !== false;
/** Shown in the plan: on a shown layer and on the storey being edited. */
export const isVisible = (doc: Doc, s: Shape) => s.level === doc.activeLevel && layerShown(doc, s);
export const isEditable = (doc: Doc, s: Shape) => {
  if (s.level !== doc.activeLevel) return false;
  const l = layerOf(doc, s);
  return !l || (l.visible && !l.locked);
};

/** Area-weighted centroid of a polygon (falls back to the vertex average). */
export function polyCentroid(pts: Pt[]): Pt {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const c = p.x * q.y - q.x * p.y;
    a += c; cx += (p.x + q.x) * c; cy += (p.y + q.y) * c;
  }
  if (Math.abs(a) < 1e-9) return { x: pts.reduce((t, p) => t + p.x, 0) / pts.length, y: pts.reduce((t, p) => t + p.y, 0) / pts.length };
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

export function polyArea(pts: Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a / 2);
}

/**
 * Bring an older drawing up to version 2: one "Ground floor" storey for everything,
 * 0.3's room flags on rectangles/polylines become room shapes, and the 0.3 "3D model"
 * settings become the storey's wall height and the roof.
 */
function migrateV1(d: any) {
  const units: Units = d.units ?? 'mm';
  const m3 = d.model3d ?? {};
  const level = newLevel(units);
  if (m3.wallHeight) level.height = m3.wallHeight;
  d.levels = [level];
  d.activeLevel = level.id;
  d.roof = {
    ...defaultRoof(units),
    ...(m3.roof ? { type: m3.roof } : {}), ...(m3.roofPitch ? { pitch: m3.roofPitch } : {}),
    ...(m3.roofOverhang !== undefined ? { overhang: m3.roofOverhang } : {}),
  };
  delete d.model3d;
  const rooms: any[] = [];
  for (const s of d.shapes) {
    s.level = level.id;
    if ((s.type === 'rect' || s.type === 'poly') && s.room) {
      const pts = s.type === 'rect'
        ? [{ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y }, { x: s.x + s.w, y: s.y + s.h }, { x: s.x, y: s.y + s.h }]
        : s.pts;
      rooms.push({ id: newId(), type: 'room', layer: s.layer, level: level.id, style: defaultStyles().room, pts, name: s.room.name || 'Room' });
      delete s.room;
    }
  }
  d.shapes.unshift(...rooms);
  d.version = 2;
}

/** Make sure a loaded file has everything we expect. Throws on garbage. */
export function validateDoc(raw: unknown): Doc {
  const d = raw as Doc;
  if (!d || typeof d !== 'object' || d.app !== 'sdraw' || !Array.isArray(d.shapes) || !Array.isArray(d.layers)) {
    throw new Error('This is not an SDraw drawing.');
  }
  if ((d.version as number) > 2) throw new Error('This drawing was made by a newer version of SDraw.');
  if ((d.version as number) < 2) migrateV1(d);
  if (!d.layers.length) d.layers.push({ id: newId(), name: 'Layer 1', visible: true, locked: false });
  if (!d.layers.some((l) => l.id === d.activeLayer)) d.activeLayer = d.layers[0].id;
  if (!Array.isArray(d.levels) || !d.levels.length) d.levels = [newLevel(d.units)];
  if (!d.levels.some((l) => l.id === d.activeLevel)) d.activeLevel = d.levels[0].id;
  const layerIds = new Set(d.layers.map((l) => l.id));
  const levelIds = new Set(d.levels.map((l) => l.id));
  for (const s of d.shapes) {
    if (!layerIds.has(s.layer)) s.layer = d.layers[0].id;
    if (!levelIds.has(s.level)) s.level = d.levels[0].id;
  }
  d.scale ||= 50;
  d.grid ||= defaultGrid(d.units).grid;
  d.gridMajor ||= defaultGrid(d.units).major;
  d.materials = { ...defaultMaterials(), ...(d.materials ?? {}) };
  d.roof = { ...defaultRoof(d.units), ...(d.roof ?? {}) };
  d.underlays ??= [];
  return d;
}
