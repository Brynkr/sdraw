// Interactive tools. Each tool receives pointer events in model coordinates and
// draws its own preview on the overlay.

import { Pt, add, sub, mul, dot, dist, norm, angleDeg, dirFromDeg, Box } from './geom';
import {
  Shape, DimShape, TextShape, Anchor, DimMode, handles, hitTest, bounds, setKeyPoint, moveShape, nearestSeg,
  isEditable, cloneShape, dimGeometry, FONT_FAMILY, KeyPt, moveWallEnd, OpeningShape, OpeningKind,
  WallShape, RoomShape, openingGeom, clampT, OPENING_LABEL, isVisible, polyArea,
} from './model';
import { app, ToolName, ShapeInit, addShape, addRoom, mutate, begin, commit, cancel as cancelHistory, select, changed, redraw, setHint, shapeById, docRev } from './app';
import { snap, SnapResult, effectiveGrid } from './snap';
import { formatLen, parseLen } from './units';
import { boxContains, boxIntersects, pointInPoly } from './geom';
import { toast, confirmModal } from './dialog';
import { Joins, captureJoins, followJoins, followerIds } from './joins';
import { enclosedAreas, areaAt } from './roomdetect';

export interface PEvent {
  /** Model point under the cursor. */
  p: Pt;
  /** Screen (CSS px, relative to canvas). */
  s: Pt;
  shift: boolean;
  alt: boolean;
  button: number;
  clicks: number;
}

export interface Overlay {
  z: number;
  /** Preview a shape. gap: blank the wall under a door/window preview. */
  shape(s: Shape, gap?: boolean): void;
  line(a: Pt, b: Pt, color: string, dashPx?: number[], widthPx?: number): void;
  marker(r: SnapResult): void;
  label(p: Pt, text: string): void;
  box(a: Pt, b: Pt, crossing: boolean): void;
  handle(p: Pt, active?: boolean): void;
  highlight(s: Shape, color: string): void;
}

export interface Tool {
  name: ToolName;
  cursor: string;
  down(e: PEvent): void;
  move(e: PEvent): void;
  up(e: PEvent): void;
  /** Return true if the key was used. */
  key(e: KeyboardEvent): boolean;
  /** Abort whatever is in progress. Returns true if there was something to abort. */
  cancel(): boolean;
  /** Right-click while drawing: finish (or drop) what is in progress. Returns false when idle. */
  rightClick?(): boolean;
  draw(o: Overlay): void;
  /** What the measurement box accepts right now, or null when it doesn't apply. */
  measure(): string | null;
  applyMeasure(text: string): boolean;
  hint(): string;
}

const ACCENT = '#0a84ff';
const snapAt = (e: PEvent, anchor?: Pt, exclude?: Set<string>) =>
  snap(e.p, { anchor, exclude, constrain: e.shift, free: e.alt });

const fmt = (mm: number) => formatLen(mm, app.doc.units);
const segLabel = (a: Pt, b: Pt) => `${fmt(dist(a, b))}  ${Math.round(angleDeg(a, b) * 10) / 10}°`;

/** "3600" or "3600<90" → length and optional angle (degrees). */
function parseLenAngle(text: string): { len: number; ang?: number } | null {
  const [l, a] = text.split('<');
  const len = parseLen(l, app.doc.units);
  if (len === null) return null;
  if (a === undefined) return { len };
  const ang = parseFloat(a);
  return isFinite(ang) ? { len, ang } : null;
}

/** "3600, 2400" or "3600 x 2400" → two lengths. */
function parseSize(text: string): { w: number; h: number } | null {
  let parts = text.trim().split(/\s*[,;x×*]\s*/i);
  if (parts.length === 1) {
    // Also accept "3600 2400" when both halves are plain lengths.
    const ws = text.trim().split(/\s+/);
    if (ws.length === 2 && ws.every((p) => parseLen(p, app.doc.units) !== null)) parts = ws;
  }
  const w = parseLen(parts[0], app.doc.units);
  const h = parts.length > 1 ? parseLen(parts[1], app.doc.units) : w;
  return w !== null && h !== null ? { w, h } : null;
}

const DRAG_PX = 6;

// ---------------------------------------------------------------- line & wall

class SegmentTool implements Tool {
  cursor = 'crosshair';
  start: Pt | null = null;
  chainStart: Pt | null = null;
  cur: SnapResult | null = null;
  downS: Pt | null = null;
  startedOnDown = false;
  constructor(public name: 'line' | 'wall') {}

  down(e: PEvent) {
    if (e.button !== 0) return;
    const r = snapAt(e, this.start ?? undefined);
    this.downS = e.s;
    if (!this.start) {
      this.start = this.chainStart = r.p;
      this.startedOnDown = true;
    } else {
      this.place(r.p);
      this.startedOnDown = false;
      if (e.clicks >= 2) this.finish();
    }
    changed();
  }
  move(e: PEvent) {
    this.cur = snapAt(e, this.start ?? undefined);
    redraw();
  }
  up(e: PEvent) {
    // Click-drag-release draws a single segment in one gesture.
    if (this.startedOnDown && this.downS && dist(e.s, this.downS) > DRAG_PX) {
      this.place(snapAt(e, this.start ?? undefined).p);
    }
    this.startedOnDown = false;
  }
  place(p: Pt) {
    if (!this.start || dist(this.start, p) < 0.01) return;
    const a = this.start;
    mutate(() => {
      if (this.name === 'wall') addShape({ type: 'wall', a, b: { ...p }, thickness: app.wallThickness });
      else addShape({ type: 'line', a, b: { ...p } });
    });
    if (this.name === 'line') this.start = null;
    else if (this.chainStart && dist(p, this.chainStart) < 0.01) this.finish();
    else this.start = { ...p };
    changed();
  }
  finish() {
    this.start = this.chainStart = null;
    changed();
  }
  key(e: KeyboardEvent) {
    if (e.key === 'Enter' && this.start) { this.finish(); return true; }
    return false;
  }
  rightClick() {
    if (!this.start) return false;
    if (this.name === 'wall') this.finish(); else this.cancel();
    return true;
  }
  cancel() {
    const had = !!this.start;
    this.start = this.chainStart = null;
    this.cur = null;
    changed();
    return had;
  }
  draw(o: Overlay) {
    const c = this.cur;
    if (this.start && c) {
      const preview: Shape = this.name === 'wall'
        ? { type: 'wall', id: '_', layer: '', level: app.doc.activeLevel, style: app.styles.wall, a: this.start, b: c.p, thickness: app.wallThickness }
        : { type: 'line', id: '_', layer: '', level: app.doc.activeLevel, style: app.styles.line, a: this.start, b: c.p };
      o.shape(preview);
      o.label(c.p, segLabel(this.start, c.p));
    }
    if (c) o.marker(c);
  }
  measure() { return this.start ? 'Length' : null; }
  applyMeasure(text: string) {
    if (!this.start) return false;
    const v = parseLenAngle(text);
    if (!v) return false;
    const towards = this.cur && dist(this.cur.p, this.start) > 1e-6 ? norm(sub(this.cur.p, this.start)) : { x: 1, y: 0 };
    const d = v.ang !== undefined ? dirFromDeg(v.ang) : towards;
    this.place(add(this.start, mul(d, v.len)));
    return true;
  }
  hint() {
    const what = this.name === 'wall' ? 'wall' : 'line';
    if (!this.start) return `Click to start a ${what}, or drag to draw one.`;
    const more = this.name === 'wall' ? ' Enter, Esc or double-click ends the run.' : '';
    return `Click to place the end — or type a length (e.g. 3600 or 3600<90) and press Enter. Shift locks to 45°.${more}`;
  }
}

// ---------------------------------------------------------------- rectangle & ellipse

class BoxTool implements Tool {
  cursor = 'crosshair';
  start: Pt | null = null;
  cur: SnapResult | null = null;
  downS: Pt | null = null;
  startedOnDown = false;
  shift = false;
  constructor(public name: 'rect' | 'ellipse') {}

  corner(p: Pt): Pt {
    if (!this.start || !this.shift) return p;
    const dx = p.x - this.start.x, dy = p.y - this.start.y;
    const m = Math.max(Math.abs(dx), Math.abs(dy));
    return { x: this.start.x + Math.sign(dx || 1) * m, y: this.start.y + Math.sign(dy || 1) * m };
  }
  snapFree(e: PEvent) {
    return snap(e.p, { free: e.alt, noWall: true });
  }
  down(e: PEvent) {
    if (e.button !== 0) return;
    this.shift = e.shift;
    const r = this.snapFree(e);
    this.downS = e.s;
    if (!this.start) {
      this.start = r.p;
      this.startedOnDown = true;
    } else {
      this.place(this.corner(r.p));
      this.startedOnDown = false;
    }
    changed();
  }
  move(e: PEvent) {
    this.shift = e.shift;
    this.cur = this.snapFree(e);
    redraw();
  }
  up(e: PEvent) {
    if (this.startedOnDown && this.downS && dist(e.s, this.downS) > DRAG_PX) this.place(this.corner(this.snapFree(e).p));
    this.startedOnDown = false;
  }
  build(a: Pt, b: Pt): Shape {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
    const base = { id: '_', layer: '', level: app.doc.activeLevel, style: app.styles[this.name] };
    return this.name === 'rect'
      ? { ...base, type: 'rect', x, y, w, h }
      : { ...base, type: 'ellipse', cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2 };
  }
  place(p: Pt) {
    if (!this.start) return;
    const a = this.start;
    this.start = null;
    if (Math.abs(p.x - a.x) < 0.01 || Math.abs(p.y - a.y) < 0.01) return changed();
    const s = this.build(a, p);
    mutate(() => {
      const { id: _i, layer: _l, style: _s, ...geom } = s;
      addShape(geom as ShapeInit);
    });
  }
  key() { return false; }
  cancel() {
    const had = !!this.start;
    this.start = null;
    this.cur = null;
    changed();
    return had;
  }
  rightClick() { return this.cancel(); }
  draw(o: Overlay) {
    const c = this.cur;
    if (this.start && c) {
      const p = this.corner(c.p);
      o.shape(this.build(this.start, p));
      o.label(p, `${fmt(Math.abs(p.x - this.start.x))} × ${fmt(Math.abs(p.y - this.start.y))}`);
    }
    if (c) o.marker(c);
  }
  measure() { return this.start ? 'Width, height' : null; }
  applyMeasure(text: string) {
    if (!this.start) return false;
    const v = parseSize(text);
    if (!v) return false;
    const sx = this.cur && this.cur.p.x < this.start.x ? -1 : 1;
    const sy = this.cur && this.cur.p.y < this.start.y ? -1 : 1;
    this.place({ x: this.start.x + sx * v.w, y: this.start.y + sy * v.h });
    return true;
  }
  hint() {
    const what = this.name === 'rect' ? 'rectangle' : 'ellipse';
    return this.start
      ? `Click the opposite corner — or type a size (e.g. 3600, 2400) and press Enter. Shift makes it ${this.name === 'rect' ? 'square' : 'a circle'}.`
      : `Click or drag to draw a ${what}.`;
  }
}

// ---------------------------------------------------------------- polyline

class PolyTool implements Tool {
  cursor = 'crosshair';
  /** 'room' / 'boundary' draw a closed outline (a room, or the land boundary) instead of a polyline. */
  constructor(public name: 'poly' | 'room' | 'boundary' = 'poly') {}
  pts: Pt[] = [];
  cur: SnapResult | null = null;
  /** Room tool: the space enclosed by walls under the cursor (one click makes it a room). */
  area: Pt[] | null = null;
  /** ...and the room already drawn there, if there is one. */
  existing: RoomShape | null = null;
  private faces: { key: string; faces: Pt[][] } | null = null;

  last() { return this.pts[this.pts.length - 1]; }

  /** Room tool, before the first corner: the walls' enclosed space at p, unless p snaps to a point. */
  areaAt(p: Pt, r: SnapResult): Pt[] | null {
    if (this.name !== 'room' || this.pts.length || r.ref || r.kind === 'intersection') return null;
    const key = `${docRev()} ${app.doc.activeLevel}`;
    if (this.faces?.key !== key) {
      this.faces = { key, faces: enclosedAreas(app.doc.shapes.filter((x): x is WallShape => x.type === 'wall' && isVisible(app.doc, x))) };
    }
    return areaAt(this.faces.faces, p);
  }

  /** A room already drawn over this enclosed space, if any. */
  existingRoom(area: Pt[], at: Pt): RoomShape | null {
    const a = polyArea(area);
    const r = app.doc.shapes.find((x) => x.type === 'room' && isVisible(app.doc, x) && pointInPoly(at, x.pts)
      && Math.abs(polyArea(x.pts) - a) < a * 0.01);
    return r?.type === 'room' ? r : null;
  }

  /** Make a room of an enclosed space (or select the room that's already there). */
  roomFromArea(area: Pt[], at: Pt) {
    const existing = this.existingRoom(area, at);
    if (existing) select([existing.id]);
    else addRoom(area);
  }

  down(e: PEvent) {
    if (e.button !== 0) return;
    const r = snapAt(e, this.last());
    const area = this.areaAt(e.p, r);
    if (area) {
      this.area = this.existing = null;
      return this.roomFromArea(area, e.p);
    }
    if (this.pts.length >= 3 && dist(r.p, this.pts[0]) * app.view.z < 10) return this.finish(true);
    if (!this.pts.length || dist(r.p, this.last()) > 0.01) this.pts.push(r.p);
    if (e.clicks >= 2) return this.finish(false);
    changed();
  }
  move(e: PEvent) {
    this.cur = snapAt(e, this.last());
    this.area = this.areaAt(e.p, this.cur);
    this.existing = this.area && this.existingRoom(this.area, e.p);
    setHint(this.hint());
    redraw();
  }
  up() {}
  finish(closed: boolean) {
    const pts = this.pts;
    this.pts = [];
    if (this.name === 'boundary') {
      if (pts.length >= 3) void this.placeBoundary(pts);
    } else if (this.name === 'room') {
      if (pts.length >= 3) addRoom(pts);
    } else if (pts.length >= 2) mutate(() => { addShape({ type: 'poly', pts, closed }); });
    changed();
  }
  /** There is one land boundary per drawing: a new one replaces the old (after asking). */
  async placeBoundary(pts: Pt[]) {
    const old = app.doc.shapes.some((x) => x.type === 'boundary');
    if (old && !(await confirmModal('Replace land boundary', 'A drawing has one land boundary. Replace the existing one (and its fences) with the one you just drew?', 'Replace'))) {
      changed();
      return;
    }
    mutate(() => {
      app.doc.shapes = app.doc.shapes.filter((x) => x.type !== 'boundary');
      const b = addShape({ type: 'boundary', pts, fence: { type: 'paling', height: 1800 }, showLine: true });
      const site = app.doc.layers.find((l) => l.name === 'Site');
      if (site) b.layer = site.id;
      app.sel = new Set([b.id]);
    });
    setTool('select');
  }
  key(e: KeyboardEvent) {
    if (e.key === 'Enter' && this.pts.length) { this.finish(false); return true; }
    if (e.key === 'Backspace' && this.pts.length) { this.pts.pop(); changed(); return true; }
    return false;
  }
  rightClick() {
    if (!this.pts.length) return false;
    if (this.pts.length >= (this.name === 'poly' ? 2 : 3)) this.finish(false); else this.cancel();
    return true;
  }
  cancel() {
    const had = this.pts.length > 0;
    this.pts = [];
    this.cur = null;
    this.area = this.existing = null;
    changed();
    return had;
  }
  draw(o: Overlay) {
    const c = this.cur;
    if (this.area && c) {
      const existing = this.existing;
      if (existing) {
        o.highlight(existing, 'rgba(10,132,255,0.6)');
        o.label(c.p, `${existing.name} is already a room`);
      } else {
        o.shape({ type: 'room', id: '_', layer: '', level: app.doc.activeLevel, style: { ...app.styles.room, fill: 'rgba(10,132,255,0.12)' }, pts: this.area, name: 'New room' });
      }
      return;
    }
    if (this.pts.length && c) {
      const pts = [...this.pts, c.p];
      o.shape({ type: 'poly', id: '_', layer: '', level: app.doc.activeLevel, style: app.styles.poly, pts, closed: false });
      o.label(c.p, segLabel(this.last(), c.p));
    }
    if (c) o.marker(c);
  }
  measure() { return this.pts.length ? 'Length' : null; }
  applyMeasure(text: string) {
    if (!this.pts.length) return false;
    const v = parseLenAngle(text);
    if (!v) return false;
    const s = this.last();
    const towards = this.cur && dist(this.cur.p, s) > 1e-6 ? norm(sub(this.cur.p, s)) : { x: 1, y: 0 };
    this.pts.push(add(s, mul(v.ang !== undefined ? dirFromDeg(v.ang) : towards, v.len)));
    changed();
    return true;
  }
  hint() {
    if (this.name === 'boundary') {
      return this.pts.length
        ? 'Click each corner of the land. Enter, double-click or clicking the first corner closes it.'
        : 'Click the first corner of the land boundary. Fences are set per side afterwards.';
    }
    if (this.name === 'room') {
      if (this.pts.length) return 'Click each corner of the room (snap to the wall corners). Enter, double-click or clicking the first corner finishes it.';
      if (this.existing) return `This space is already a room (“${this.existing.name}”); click to select it. Click inside another space, or click corners to draw one.`;
      if (this.area) return 'Click to make this space a room. Rooms get a name, an area and a floor in 3D.';
      return 'Click inside walls to make a room of the space they enclose, or click its corners one by one.';
    }
    return this.pts.length
      ? 'Click to add points, or type a length. Click the first point to close; double-click or Enter to finish; Backspace removes a point.'
      : 'Click to start a polyline.';
  }
}

// ---------------------------------------------------------------- text

let textEditor: HTMLTextAreaElement | null = null;

/** Open an in-place editor for a new text at `at`, or for an existing text shape. */
export function editText(target: TextShape | null, at: Pt) {
  closeTextEditor(true);
  const stage = document.getElementById('stage')!;
  const ta = document.createElement('textarea');
  ta.className = 'text-editor';
  const size = target?.size ?? app.textSize;
  const hPx = Math.max(10, size * (25.4 / 72) * app.doc.scale * app.view.z);
  const pos = target ? { x: target.x, y: target.y } : at;
  Object.assign(ta.style, {
    left: `${pos.x * app.view.z + app.view.tx}px`,
    top: `${pos.y * app.view.z + app.view.ty}px`,
    font: `${hPx}px ${FONT_FAMILY}`,
    lineHeight: '1.2',
    color: target?.style.stroke ?? app.styles.text.stroke,
  });
  ta.value = target?.text ?? '';
  ta.rows = Math.max(1, ta.value.split('\n').length);
  const fit = () => {
    ta.style.width = '0px';
    ta.style.width = `${Math.max(ta.scrollWidth + 4, 40)}px`;
    ta.rows = Math.max(1, ta.value.split('\n').length);
  };
  ta.addEventListener('input', fit);
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closeTextEditor(false); }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); closeTextEditor(true); }
  });
  ta.addEventListener('blur', () => closeTextEditor(true));
  (ta as HTMLTextAreaElement & { _target?: TextShape | null; _at?: Pt })._target = target;
  (ta as HTMLTextAreaElement & { _at?: Pt })._at = pos;
  stage.appendChild(ta);
  textEditor = ta;
  editingId = target?.id ?? null;
  redraw();
  fit();
  requestAnimationFrame(() => { ta.focus(); ta.select(); });
}

export let editingId: string | null = null;

export function closeTextEditor(save: boolean) {
  const ta = textEditor as (HTMLTextAreaElement & { _target?: TextShape | null; _at?: Pt }) | null;
  if (!ta) return;
  textEditor = null;
  editingId = null;
  const text = ta.value.replace(/\s+$/, '');
  const target = ta._target ? shapeById(ta._target.id) as TextShape | undefined : undefined;
  ta.remove();
  if (save) {
    if (target) {
      if (text !== target.text) mutate(() => {
        if (text) target.text = text;
        else app.doc.shapes = app.doc.shapes.filter((s) => s.id !== target.id);
      });
    } else if (text) {
      mutate(() => {
        const s = addShape<TextShape>({ type: 'text', x: ta._at!.x, y: ta._at!.y, text, size: app.textSize });
        app.sel = new Set([s.id]);
      });
    }
  }
  changed();
  document.getElementById('canvas')?.focus();
}

class TextTool implements Tool {
  name: ToolName = 'text';
  cursor = 'text';
  cur: SnapResult | null = null;
  down(e: PEvent) {
    if (e.button !== 0) return;
    // Clicking an existing text edits it.
    const hit = app.doc.shapes.slice().reverse().find((s) => s.type === 'text' && isEditable(app.doc, s) && hitTest(s, e.p, 4 / app.view.z, app.doc));
    if (hit) editText(hit as TextShape, e.p);
    else editText(null, snap(e.p, { free: e.alt, noWall: true }).p);
  }
  move(e: PEvent) { this.cur = snap(e.p, { free: e.alt, noWall: true }); redraw(); }
  up() {}
  key() { return false; }
  cancel() { return false; }
  draw(o: Overlay) { if (this.cur) o.marker(this.cur); }
  measure() { return null; }
  applyMeasure() { return false; }
  hint() { return 'Click to place text. Enter finishes, Shift+Enter adds a line.'; }
}

// ---------------------------------------------------------------- dimension

class DimTool implements Tool {
  name: ToolName = 'dim';
  cursor = 'crosshair';
  a: Anchor | null = null;
  b: Anchor | null = null;
  mode: DimMode = 'aligned';
  cur: SnapResult | null = null;
  offset = 0;

  anchorFrom(r: SnapResult): Anchor {
    return r.ref ? { x: r.p.x, y: r.p.y, ref: { ...r.ref } } : { x: r.p.x, y: r.p.y };
  }
  temp(): DimShape | null {
    if (!this.a || !this.b) return null;
    return { type: 'dim', id: '_', layer: '', level: app.doc.activeLevel, style: app.styles.dim, a: this.a, b: this.b, offset: this.offset, mode: this.mode };
  }
  /** Shape edge under the cursor, for one-click dimensioning of a wall or line. */
  edgeAt(p: Pt) {
    const tol = 6 / app.view.z;
    const shapes = app.doc.shapes.slice().reverse();
    for (const s of shapes) {
      if (s.type === 'dim' || !isEditable(app.doc, s)) continue;
      const g = nearestSeg(s, p, s.type === 'wall' ? tol + s.thickness / 2 : tol);
      if (g && g.aKey && g.bKey) return { s, g };
    }
    return null;
  }
  down(e: PEvent) {
    if (e.button !== 0) return;
    if (!this.a) {
      const r = snapAt(e);
      // Clicking along a wall/line (including its midpoint) dimensions the whole edge.
      const edge = (!r.ref || r.kind === 'mid') && r.kind !== 'intersection' && !e.alt ? this.edgeAt(e.p) : null;
      if (edge) {
        this.a = { ...edge.g.a, ref: { id: edge.s.id, key: edge.g.aKey! } };
        this.b = { ...edge.g.b, ref: { id: edge.s.id, key: edge.g.bKey! } };
        this.mode = 'aligned';
        this.updateOffset(e);
      } else this.a = this.anchorFrom(r);
    } else if (!this.b) {
      const r = snapAt(e, this.a);
      if (dist(r.p, this.a) < 0.01) return;
      this.b = this.anchorFrom(r);
      this.mode = 'aligned';
      this.updateOffset(e);
    } else {
      this.updateOffset(e);
      this.place();
    }
    changed();
  }
  updateOffset(e: PEvent) {
    const t = this.temp();
    if (!t) return;
    const g = dimGeometry(app.doc, t);
    const p = snap(e.p, { free: e.alt }).p;
    this.offset = dot(sub(p, g.a), g.n);
  }
  move(e: PEvent) {
    if (this.a && this.b) this.updateOffset(e);
    else this.cur = snapAt(e, this.a ?? undefined);
    if (this.a && this.b) this.cur = null;
    redraw();
  }
  up() {}
  place() {
    const t = this.temp();
    if (!t) return;
    const { a, b, offset, mode } = t;
    this.a = this.b = null;
    mutate(() => { addShape<DimShape>({ type: 'dim', a, b, offset, mode }); });
  }
  key(e: KeyboardEvent) {
    if (e.key === 'Tab' && this.a && this.b) {
      const order: DimMode[] = ['aligned', 'h', 'v'];
      this.mode = order[(order.indexOf(this.mode) + 1) % 3];
      changed();
      return true;
    }
    return false;
  }
  cancel() {
    const had = !!this.a;
    this.a = this.b = null;
    this.cur = null;
    changed();
    return had;
  }
  rightClick() { return this.cancel(); }
  draw(o: Overlay) {
    const t = this.temp();
    if (t) o.shape(t);
    else if (this.a && this.cur) o.line(this.a, this.cur.p, ACCENT, [4, 4]);
    if (this.cur) o.marker(this.cur);
  }
  measure() { return this.a && this.b ? 'Offset' : null; }
  applyMeasure(text: string) {
    const v = parseLen(text, app.doc.units);
    if (v === null || !this.a || !this.b) return false;
    this.offset = Math.sign(this.offset || 1) * Math.abs(v);
    this.place();
    return true;
  }
  hint() {
    if (!this.a) return 'Click a wall or line to dimension it, or click the first of two points.';
    if (!this.b) return 'Click the second point.';
    const m = { aligned: 'aligned', h: 'horizontal', v: 'vertical' }[this.mode];
    return `Move to position the dimension line and click (or type an offset). Tab switches mode — now ${m}.`;
  }
}

// ---------------------------------------------------------------- doors & windows

interface OpeningHover { wall: WallShape; t: number; side: 1 | -1; near: 'start' | 'end' }

class OpeningTool implements Tool {
  cursor = 'crosshair';
  hinge: 'start' | 'end' = 'start';
  hover: OpeningHover | null = null;
  constructor(public name: 'door' | 'window', public kind: OpeningKind) {}

  width() { return this.kind === 'door' ? app.doorWidth : app.windowWidth; }

  /** Nearest editable wall under the cursor. */
  findWall(p: Pt): WallShape | null {
    const tol = 8 / app.view.z;
    let best: WallShape | null = null, bd = Infinity;
    for (const s of app.doc.shapes) {
      if (s.type !== 'wall' || !isEditable(app.doc, s)) continue;
      const d = distToSegment(p, s.a, s.b) - s.thickness / 2;
      if (d <= tol && d < bd) { bd = d; best = s; }
    }
    return best;
  }

  locate(e: PEvent) {
    const wall = this.findWall(e.p);
    if (!wall) { this.hover = null; return; }
    const L = dist(wall.a, wall.b);
    const d = norm(sub(wall.b, wall.a));
    const w = this.width();
    const along = dot(sub(e.p, wall.a), d);
    const near = along < L / 2 ? 'start' : 'end';
    let t = along;
    if (!e.alt) {
      if (Math.abs(along - L / 2) < 10 / app.view.z) t = L / 2; // centre of the wall
      else if (app.snap.grid) {
        // Snap the distance from the nearer wall end to the opening's edge.
        const g = effectiveGrid(app.view.z);
        if (near === 'start') t = Math.round((t - w / 2) / g) * g + w / 2;
        else t = L - (Math.round((L - t - w / 2) / g) * g + w / 2);
      }
    }
    const side = dot(sub(e.p, wall.a), { x: d.y, y: -d.x }) >= 0 ? 1 : -1;
    this.hover = { wall, t: clampT(t, w, L), side, near };
  }

  temp(): OpeningShape | null {
    const h = this.hover;
    if (!h) return null;
    return {
      type: 'opening', id: '_', layer: '', level: app.doc.activeLevel, style: app.styles.opening, kind: this.kind, wall: h.wall.id,
      t: h.t, width: this.width(), hinge: this.hinge, side: h.side,
    };
  }

  place() {
    const t = this.temp();
    if (!t) return;
    const wall = this.hover!.wall;
    mutate(() => {
      const { id: _i, layer: _l, style: _s, ...rest } = t;
      const o = addShape<OpeningShape>(rest);
      o.layer = wall.layer; // keep doors/windows with their wall
    });
  }

  down(e: PEvent) {
    if (e.button !== 0) return;
    this.locate(e);
    if (!this.hover) {
      // Nothing happens off a wall: say why.
      const what = OPENING_LABEL[this.kind].toLowerCase();
      const anyWall = app.doc.shapes.some((s) => s.type === 'wall' && isEditable(app.doc, s));
      toast(anyWall ? `Click on a wall to place a ${what}.` : `${OPENING_LABEL[this.kind]}s go in walls: draw some walls first (W).`, 3000);
      return;
    }
    this.place();
  }
  move(e: PEvent) {
    const had = !!this.hover;
    this.locate(e);
    // The measurement box is only on while a wall is under the cursor.
    if (had !== !!this.hover) changed(); else redraw();
  }
  up() {}
  key(e: KeyboardEvent) {
    if (e.key === 'Tab' && this.kind === 'door') {
      this.hinge = this.hinge === 'start' ? 'end' : 'start';
      changed();
      return true;
    }
    return false;
  }
  cancel() {
    const had = !!this.hover;
    this.hover = null;
    changed();
    return had;
  }
  draw(o: Overlay) {
    const t = this.temp();
    if (!t || !this.hover) return;
    o.highlight(this.hover.wall, 'rgba(10,132,255,0.35)');
    o.shape(t, true);
    const g = openingGeom(app.doc, t);
    if (g) {
      const e0 = g.t - g.w / 2, e1 = g.L - g.t - g.w / 2;
      o.label(g.c, `${fmt(e0)}  ←  ${OPENING_LABEL[this.kind]} ${fmt(g.w)}  →  ${fmt(e1)}`);
    }
  }
  measure() { return this.hover ? 'From end' : null; }
  applyMeasure(text: string) {
    const h = this.hover;
    const v = parseLen(text, app.doc.units);
    if (!h || v === null) return false;
    const L = dist(h.wall.a, h.wall.b), w = this.width();
    h.t = clampT(h.near === 'start' ? v + w / 2 : L - v - w / 2, w, L);
    this.place();
    return true;
  }
  hint() {
    const what = OPENING_LABEL[this.kind].toLowerCase();
    const swing = this.kind === 'door' ? ' The side of the wall you point at sets the swing; Tab flips the hinge.' : '';
    return `Click a wall to place a ${what}. Or type its distance from the nearer wall end and press Enter.${swing}`;
  }
}

const distToSegment = (p: Pt, a: Pt, b: Pt) => {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return dist(p, add(a, mul(ab, t)));
};

// ---------------------------------------------------------------- select / move / reshape

type Drag =
  | { kind: 'move'; grab: Pt; grabIsPoint: boolean; startS: Pt; started: boolean; last: Pt; joins: Joins | null }
  | { kind: 'handle'; id: string; key: string; origs: Map<string, Shape>; joins: Joins; anchor?: Pt }
  | { kind: 'box'; a: Pt; aS: Pt; b: Pt; bS: Pt; additive: boolean };

class SelectTool implements Tool {
  name: ToolName = 'select';
  cursor = 'default';
  drag: Drag | null = null;
  hover: string | null = null;
  hoverHandle: KeyPt | null = null;
  cur: SnapResult | null = null;

  /** Topmost editable shape under p. */
  hitShape(p: Pt): Shape | null {
    const { layers, shapes, activeLevel } = app.doc;
    const tol = 5 / app.view.z;
    let roomHit: Shape | null = null;
    for (let li = layers.length - 1; li >= 0; li--) {
      const layer = layers[li];
      if (!layer.visible || layer.locked) continue;
      // Selected shapes first so you can grab them even when overlapped.
      for (const selected of app.sel.size ? [true, false] : [false]) {
        for (let i = shapes.length - 1; i >= 0; i--) {
          const s = shapes[i];
          if (s.layer !== layer.id || s.level !== activeLevel || app.sel.has(s.id) !== selected) continue;
          if (!hitTest(s, p, tol, app.doc)) continue;
          // Clicking inside a room picks what's in it first; the room itself is the fallback.
          if (s.type === 'room' && !nearestSeg(s, p, tol + 1e-9)) { roomHit ??= s; continue; }
          return s;
        }
      }
    }
    return roomHit;
  }
  handleAt(p: Pt): { s: Shape; h: KeyPt } | null {
    if (app.sel.size > 4) return null;
    const tol = 9 / app.view.z;
    for (const id of app.sel) {
      const s = shapeById(id);
      if (!s || !isEditable(app.doc, s)) continue;
      for (const h of handles(s, app.doc)) if (dist(h.p, p) <= tol) return { s, h };
    }
    return null;
  }

  down(e: PEvent) {
    if (e.button !== 0) return;
    const h = this.handleAt(e.p);
    if (h) {
      begin();
      let anchor: Pt | undefined;
      const s = h.s;
      if ((s.type === 'line' || s.type === 'wall')) anchor = h.h.key === 'a' ? s.b : s.a;
      if (s.type === 'poly') {
        const i = parseInt(h.h.key.slice(1));
        anchor = s.pts[i - 1] ?? (s.closed ? s.pts[s.pts.length - 1] : s.pts[i + 1]);
      }
      // Walls joined to this wall (at its ends or in a T) and rooms drawn on it follow; remember
      // everything we might touch so each mouse move can start again from the original geometry.
      const joins = s.type === 'wall' && (h.h.key === 'a' || h.h.key === 'b')
        ? captureJoins(app.doc, new Set([s.id])) : { corners: [], tees: [], rooms: [] };
      const touched = new Set([s.id, ...followerIds(joins)]);
      const origs = new Map<string, Shape>();
      for (const x of app.doc.shapes) {
        if (touched.has(x.id) || (x.type === 'opening' && touched.has(x.wall))) origs.set(x.id, cloneShape(x));
      }
      this.drag = { kind: 'handle', id: s.id, key: h.h.key, origs, joins, anchor: anchor && { ...anchor } };
      return;
    }
    const hit = this.hitShape(e.p);
    if (e.clicks >= 2 && hit?.type === 'text') {
      editText(hit, e.p);
      return;
    }
    if (e.clicks >= 2 && hit?.type === 'room') {
      // Double-click a room to name it.
      select([hit.id]);
      focusProp('roomname');
      return;
    }
    if (hit) {
      if (e.shift) { select([hit.id], true); return; }
      if (!app.sel.has(hit.id)) select([hit.id]);
      // Grab by a key point when close to one, so the moved shape snaps exactly.
      const r = snap(e.p, { free: e.alt });
      const grabIsPoint = !!r.ref && app.sel.has(r.ref.id);
      this.drag = { kind: 'move', grab: grabIsPoint ? r.p : e.p, grabIsPoint, startS: e.s, started: false, last: { x: 0, y: 0 }, joins: null };
      return;
    }
    this.drag = { kind: 'box', a: e.p, aS: e.s, b: e.p, bS: e.s, additive: e.shift };
    if (!e.shift && app.sel.size) select([]);
  }

  move(e: PEvent) {
    const d = this.drag;
    if (!d) {
      const h = this.handleAt(e.p);
      this.hoverHandle = h?.h ?? null;
      const hit = h ? null : this.hitShape(e.p);
      const hov = hit?.id ?? null;
      this.cursor = h ? 'pointer' : hit ? 'move' : 'default';
      if (hov !== this.hover) this.hover = hov;
      redraw();
      return;
    }
    if (d.kind === 'box') {
      d.b = e.p; d.bS = e.s;
      redraw();
      return;
    }
    if (d.kind === 'handle') {
      const s = shapeById(d.id);
      if (!s) return;
      const exclude = new Set([d.id, ...followerIds(d.joins)]);
      const r = snap(e.p, { anchor: d.anchor, exclude, constrain: e.shift, free: e.alt });
      this.cur = r;
      // Re-apply from the originals each time so rounding never accumulates.
      app.doc.shapes = app.doc.shapes.map((x) => (d.origs.has(x.id) ? cloneShape(d.origs.get(x.id)!) : x));
      const fresh = shapeById(d.id)!;
      if (fresh.type === 'wall' && (d.key === 'a' || d.key === 'b')) {
        moveWallEnd(app.doc, fresh, d.key, r.p);
        followJoins(app.doc, d.joins);
      } else {
        setKeyPoint(fresh, d.key, r.p, app.doc);
        if (fresh.type === 'dim' && (d.key === 'a' || d.key === 'b') && r.ref && r.ref.id !== d.id) fresh[d.key].ref = { ...r.ref };
      }
      redraw();
      return;
    }
    // move
    if (!d.started) {
      if (dist(e.s, d.startS) < 3) return;
      d.started = true;
      begin();
      // Unselected walls joined to a selected wall (at a corner or in a T) stretch to stay joined,
      // and rooms drawn on the walls keep their corners on them.
      const walls = new Set(app.doc.shapes.filter((s) => s.type === 'wall' && app.sel.has(s.id)).map((s) => s.id));
      d.joins = captureJoins(app.doc, walls, app.sel);
    }
    let delta: Pt;
    if (d.grabIsPoint) {
      const exclude = d.joins ? new Set([...app.sel, ...followerIds(d.joins)]) : app.sel;
      const r = snap(e.p, { exclude, free: e.alt, anchor: e.shift ? d.grab : undefined, constrain: e.shift });
      this.cur = r;
      delta = sub(r.p, d.grab);
    } else {
      delta = sub(e.p, d.grab);
      if (e.shift) {
        // Constrain to horizontal / vertical.
        if (Math.abs(delta.x) > Math.abs(delta.y)) delta.y = 0; else delta.x = 0;
      }
      if (app.snap.grid && !e.alt) {
        const g = effectiveGrid(app.view.z);
        delta = { x: Math.round(delta.x / g) * g, y: Math.round(delta.y / g) * g };
      }
      this.cur = null;
    }
    const step = sub(delta, d.last);
    d.last = delta;
    for (const s of app.doc.shapes) if (app.sel.has(s.id)) moveShape(s, step, app.doc, app.sel);
    if (d.joins) followJoins(app.doc, d.joins);
    redraw();
  }

  up(_e: PEvent) {
    const d = this.drag;
    this.drag = null;
    this.cur = null;
    if (!d) return;
    if (d.kind === 'box') {
      const box: Box = { x0: Math.min(d.a.x, d.b.x), y0: Math.min(d.a.y, d.b.y), x1: Math.max(d.a.x, d.b.x), y1: Math.max(d.a.y, d.b.y) };
      if (dist(d.aS, d.bS) > 3) {
        const crossing = d.bS.x < d.aS.x;
        const ids = app.doc.shapes
          .filter((s) => isEditable(app.doc, s))
          .filter((s) => (crossing ? boxIntersects(box, bounds(s, app.doc)) : boxContains(box, bounds(s, app.doc))))
          .map((s) => s.id);
        if (d.additive) for (const id of ids) app.sel.add(id);
        else app.sel = new Set(ids);
      }
      changed();
      return;
    }
    if (d.kind === 'handle' || (d.kind === 'move' && d.started)) commit();
  }

  key() { return false; }
  rightClick() { return !!this.drag && this.cancel(); }
  cancel() {
    const d = this.drag;
    this.drag = null;
    if (d && (d.kind === 'handle' || (d.kind === 'move' && d.started))) { cancelHistory(); return true; }
    if (d) { redraw(); return true; }
    if (app.sel.size) { select([]); return true; }
    return false;
  }
  draw(o: Overlay) {
    if (this.hover && !app.sel.has(this.hover) && !this.drag) {
      const s = shapeById(this.hover);
      if (s) o.highlight(s, 'rgba(10,132,255,0.45)');
    }
    const d = this.drag;
    if (d?.kind === 'box') o.box(d.a, d.b, d.bS.x < d.aS.x);
    if (d?.kind === 'handle') {
      const s = shapeById(d.id);
      if (s && (s.type === 'line' || s.type === 'wall') && this.cur) o.label(this.cur.p, segLabel(s.a, s.b));
    }
    if (this.cur) o.marker(this.cur);
  }
  measure() { return null; }
  applyMeasure() { return false; }
  hint() {
    if (app.sel.size) return 'Drag to move, drag the handles to reshape. Shift-click adds to the selection. Arrow keys nudge.';
    return 'Click to select. Drag left→right to select enclosed shapes, right→left to select anything touched.';
  }
}

// ---------------------------------------------------------------- underlay calibration

let calibratingId: string | null = null;

/** Set an underlay's scale: the user clicks two points a known distance apart and types it. */
export function startCalibration(underlayId: string) {
  calibratingId = underlayId;
  setTool('calibrate');
}

class CalibrateTool implements Tool {
  name: ToolName = 'calibrate';
  cursor = 'crosshair';
  p1: Pt | null = null;
  p2: Pt | null = null;
  cur: Pt | null = null;
  down(e: PEvent) {
    if (e.button !== 0) return;
    if (!this.p1) this.p1 = e.p;
    else if (!this.p2 && dist(e.p, this.p1) > 1e-6) this.p2 = e.p;
    changed();
  }
  move(e: PEvent) { this.cur = e.p; redraw(); }
  up() {}
  key() { return false; }
  cancel() {
    const had = !!this.p1;
    this.p1 = this.p2 = null;
    changed();
    return had;
  }
  rightClick() { return this.cancel(); }
  draw(o: Overlay) {
    const a = this.p1, b = this.p2 ?? this.cur;
    if (a) o.handle(a);
    if (a && b) {
      o.line(a, b, '#d63384', [], 2);
      if (this.p2) o.handle(this.p2);
      o.label(b, `${fmt(dist(a, b))} at the current scale`);
    }
  }
  measure() { return this.p2 ? 'Real distance' : null; }
  applyMeasure(text: string) {
    const real = parseLen(text, app.doc.units);
    const u = app.doc.underlays.find((x) => x.id === calibratingId);
    if (!u || !this.p1 || !this.p2 || !real || real <= 0) return false;
    const k = real / dist(this.p1, this.p2);
    const p1 = this.p1;
    // Scale about the first point so it stays where it is.
    mutate(() => {
      u.mmPerPixel *= k;
      u.x = p1.x + (u.x - p1.x) * k;
      u.y = p1.y + (u.y - p1.y) * k;
    });
    this.p1 = this.p2 = null;
    setTool('select');
    toast(`Scale set: ${fmt(real)} between the two points. Trace over it with the Wall tool.`);
    return true;
  }
  hint() {
    if (!this.p1) return 'Set the underlay scale: click the first of two points a known distance apart (e.g. the ends of a dimension).';
    if (!this.p2) return 'Click the second point.';
    return 'Type the real distance between the two points and press Enter (e.g. 3600 or 3.6m).';
  }
}

class PanTool implements Tool {
  name: ToolName = 'pan';
  cursor = 'grab';
  down() {}
  move() {}
  up() {}
  key() { return false; }
  cancel() { return false; }
  draw() {}
  measure() { return null; }
  applyMeasure() { return false; }
  hint() { return 'Drag to pan. Scroll or pinch to zoom.'; }
}

export const tools: Record<ToolName, Tool> = {
  select: new SelectTool(),
  line: new SegmentTool('line'),
  wall: new SegmentTool('wall'),
  rect: new BoxTool('rect'),
  ellipse: new BoxTool('ellipse'),
  poly: new PolyTool('poly'),
  room: new PolyTool('room'),
  boundary: new PolyTool('boundary'),
  text: new TextTool(),
  dim: new DimTool(),
  door: new OpeningTool('door', 'door'),
  window: new OpeningTool('window', 'window'),
  calibrate: new CalibrateTool(),
  pan: new PanTool(),
};

export const currentTool = () => tools[app.tool];

/** Focus a field in the properties panel once it has been rebuilt for the current selection. */
export function focusProp(key: string) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = document.querySelector<HTMLInputElement>(`#props [data-key="${key}"]`);
    if (el) { el.focus(); el.select(); }
  }));
}

/** Topmost editable shape at a model point (what a click with the Select tool would pick). */
export const shapeAt = (p: Pt) => (tools.select as SelectTool).hitShape(p);

/** Layers that new shapes from these tools belong on (by the starting layer names). */
const TOOL_LAYER: Partial<Record<ToolName, string>> = {
  wall: 'walls', door: 'walls', window: 'walls', room: 'rooms', boundary: 'site', dim: 'dimensions', text: 'notes',
};

export function setTool(name: ToolName) {
  closeTextEditor(true);
  currentTool().cancel();
  // Picking a tool makes its kind of layer the active one (if there is one, shown and unlocked), so
  // dimensions land on Dimensions and so on. Choosing another layer afterwards still works.
  const want = name !== app.tool ? TOOL_LAYER[name] : undefined;
  const layer = want && app.doc.layers.find((l) => l.name.trim().toLowerCase() === want && l.visible && !l.locked);
  if (layer) app.doc.activeLayer = layer.id;
  app.tool = name;
  if (name !== 'select') {
    (tools.select as SelectTool).hover = null;
  }
  setHint(currentTool().hint());
  changed();
}
