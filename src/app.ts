// Application state, undo history and document-level actions.

import { Pt, Box, emptyBox, unionBox, boxValid } from './geom';
import {
  Doc, Shape, ShapeType, Style, newDoc, newId, defaultStyles, syncDims, moveShape, bounds, isVisible,
  isEditable, cloneShape, findShape, Layer, newLevel,
} from './model';
import { Snapshot, takeSnapshot, restoreSnapshot, withSettings, sameContent, forgetImages } from './snapshot';
import { budget } from './perf';
import { Units, isImperial } from './units';
import { captureJoins, followJoins } from './joins';
import { toast } from './dialog';

export type ToolName = 'select' | 'line' | 'wall' | 'rect' | 'ellipse' | 'poly' | 'text' | 'dim' | 'door' | 'window' | 'room' | 'boundary' | 'calibrate' | 'pan';

export interface View { z: number; tx: number; ty: number }

export const app = {
  doc: newDoc() as Doc,
  sel: new Set<string>(),
  tool: 'select' as ToolName,
  /** z = screen pixels (CSS) per model mm; (tx, ty) = screen position of the model origin. */
  view: { z: 0.12, tx: 80, ty: 80 } as View,
  styles: defaultStyles() as Record<ShapeType, Style>,
  wallThickness: 100,
  doorWidth: 900,
  windowWidth: 1200,
  textSize: 10,
  snap: { grid: true, points: true, angles: true },
  showGrid: true,
  /** 3D view: hidden, beside the plan, or on its own. */
  view3d: 'off' as 'off' | 'split' | 'only',
  filePath: null as string | null,
  fileName: 'Untitled',
  /** Format of the open file: Save writes it back the same way. */
  fileFormat: 'sdraw' as 'sdraw' | 'house',
  hint: '',
};

// ---------- change notification ----------

type Listener = () => void;
const changeListeners: Listener[] = [];
const viewListeners: Listener[] = [];
const redrawListeners: Listener[] = [];
export const onChange = (f: Listener) => changeListeners.push(f);
/** Zoomed (the drawing and the selection are as they were). */
export const onViewChange = (f: Listener) => viewListeners.push(f);
export const onRedraw = (f: Listener) => redrawListeners.push(f);

let redrawQueued = false;
/** Schedule a canvas repaint. */
export function redraw() {
  if (pending) rev++; // part-way through a change (dragging): the drawing may have moved
  if (redrawQueued) return;
  redrawQueued = true;
  requestAnimationFrame(() => {
    redrawQueued = false;
    redrawListeners.forEach((f) => f());
  });
}
/** Document or selection changed: refresh panels and canvas. */
export function changed() {
  changeListeners.forEach((f) => f());
  redraw();
}
/** Only the zoom or position of the view changed. */
export function viewChanged() {
  viewListeners.forEach((f) => f());
  redraw();
}

export function setHint(h: string) {
  if (app.hint === h) return;
  app.hint = h;
  changeListeners.forEach((f) => f());
}

// ---------- history ----------

const undoStack: Snapshot[] = [];
const redoStack: Snapshot[] = [];
let pending: Snapshot | null = null;

let rev = 0;
/**
 * Goes up whenever the drawing's content may have changed, so anything worked out from it can be
 * kept until then. This relies on the drawing only being changed between begin() and commit()
 * (which is also what makes undo work). Switching the active layer or storey doesn't count.
 */
export const docRev = () => rev;

let snap: Snapshot | null = null;
let snapRev = -1;
/** A snapshot of the drawing as it is now; taken again only if it changed. */
function snapshotNow(): Snapshot {
  snap = snap && snapRev === rev ? withSettings(snap, app.doc, ['activeLayer', 'activeLevel']) : takeSnapshot(app.doc, snap);
  snapRev = rev;
  return snap;
}

/** Snapshot before a change. Pair with commit() (or cancel()). */
export function begin() {
  pending ??= snapshotNow();
}
export function commit() {
  syncDims(app.doc);
  rev++;
  if (pending === null) return changed();
  const before = pending;
  pending = null;
  if (snapshotNow() !== before && !sameContent(snapshotNow(), before, new Set())) {
    undoStack.push(before);
    if (undoStack.length > budget().undoSteps) undoStack.shift();
    redoStack.length = 0;
  }
  changed();
}
export function cancel() {
  if (pending !== null) {
    const before = pending;
    pending = null;
    rev++;
    goTo(before);
    changed();
  }
}
/** Put the drawing back to an earlier (or undone) state. */
function goTo(s: Snapshot) {
  restoreSnapshot(app.doc, s, snapshotNow());
  rev++;
  snap = s;
  snapRev = rev;
}
export function mutate(fn: () => void) {
  begin();
  fn();
  commit();
}
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;

export function undo() {
  const prev = undoStack.pop();
  if (!prev) return;
  redoStack.push(snapshotNow());
  goTo(prev);
  pruneSelection();
  changed();
}
export function redo() {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(snapshotNow());
  goTo(next);
  pruneSelection();
  changed();
}

function pruneSelection() {
  for (const id of [...app.sel]) if (!findShape(app.doc, id)) app.sel.delete(id);
}

/** The drawing as it is on disk; null = never saved. Which storey/layer is active doesn't count as a change. */
let saved: Snapshot | null = null;
const NOT_CONTENT: ReadonlySet<string> = new Set(['activeLayer', 'activeLevel']);
/** An untitled drawing with nothing in it has nothing to lose, whatever its settings. */
const isBlank = () => app.filePath === null && !app.doc.shapes.length && !app.doc.underlays.length;
export const isDirty = () => !isBlank() && !(saved && sameContent(snapshotNow(), saved, NOT_CONTENT));

/** The drawing now matches what's on disk (also: a fresh start). Drops the autosaved copy unless told not to. */
export function markSaved(path: string | null, name: string, clearAutosave = true) {
  if (clearAutosave) try { localStorage.removeItem('sdraw.autosave'); } catch { /* storage unavailable */ }
  app.filePath = path;
  app.fileName = name;
  saved = snapshotNow();
  changed();
}
/** The drawing isn't on disk as it is (restored after a crash, or just imported). */
export function markUnsaved() {
  saved = null;
  changed();
}

let loads = 0;
/** Goes up when another drawing is opened (whose shapes and layers may have the same ids as before). */
export const docLoads = () => loads;

export function loadDoc(doc: Doc, path: string | null, name: string) {
  app.doc = doc;
  app.sel.clear();
  undoStack.length = 0;
  redoStack.length = 0;
  forgetImages();
  pending = snap = null;
  rev++;
  loads++;
  setUnitDefaults(doc.units);
  markSaved(path, name);
}

/** Tool sizes that suit the unit system (metric round numbers vs. inches). */
export function setUnitDefaults(units: Units) {
  const imp = isImperial(units);
  app.wallThickness = imp ? 114.3 : 100; // 4½"
  app.doorWidth = imp ? 914.4 : 900; // 36"
  app.windowWidth = imp ? 1219.2 : 1200; // 48"
}

export function newDocument(units: Units = app.doc.units) {
  loadDoc(newDoc(units), null, 'Untitled');
  app.fileFormat = 'sdraw';
}

// ---------- shapes & selection ----------

export const shapeById = (id: string) => findShape(app.doc, id);
export const selectedShapes = () => (app.sel.size ? app.doc.shapes.filter((s) => app.sel.has(s.id)) : []);

type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type ShapeInit = DistOmit<Shape, 'id' | 'layer' | 'level' | 'style'> & { style?: Style };

export function addShape<T extends Shape = Shape>(partial: ShapeInit): T {
  const s = {
    ...partial,
    id: newId(),
    layer: app.doc.activeLayer,
    level: app.doc.activeLevel,
    style: partial.style ?? { ...app.styles[partial.type] },
  } as unknown as T;
  app.doc.shapes.push(s);
  return s;
}

export function select(ids: string[], additive = false) {
  if (!additive) app.sel.clear();
  for (const id of ids) {
    if (additive && app.sel.has(id)) app.sel.delete(id);
    else app.sel.add(id);
  }
  changed();
}

export function deleteSelection() {
  if (!app.sel.size) return;
  mutate(() => {
    app.doc.shapes = app.doc.shapes.filter((s) => !app.sel.has(s.id));
    app.sel.clear();
  });
}

export function selectAll() {
  app.sel = new Set(app.doc.shapes.filter((s) => isEditable(app.doc, s)).map((s) => s.id));
  changed();
}

export function moveSelection(d: Pt) {
  if (!app.sel.size) return;
  mutate(() => {
    const joins = captureJoins(app.doc, selectedWallIds(), app.sel);
    for (const s of selectedShapes()) moveShape(s, d, app.doc, app.sel);
    followJoins(app.doc, joins);
  });
}

const selectedWallIds = () => new Set(selectedShapes().filter((s) => s.type === 'wall').map((s) => s.id));

/** Change the selected shapes; walls joined to selected walls, and rooms on them, stay joined. */
export function editSelection(fn: (s: Shape) => void) {
  mutate(() => {
    const joins = captureJoins(app.doc, selectedWallIds(), app.sel);
    selectedShapes().forEach(fn);
    followJoins(app.doc, joins);
  });
}

let clipboard: Shape[] = [];
let pasteCount = 0;

/** The selection plus any doors/windows in selected walls, in drawing order. */
function selectionWithHosted(): Shape[] {
  const ids = new Set(app.sel);
  for (const s of app.doc.shapes) if (s.type === 'opening' && ids.has(s.wall)) ids.add(s.id);
  return app.doc.shapes.filter((s) => ids.has(s.id));
}

export function copySelection() {
  clipboard = selectionWithHosted().map(cloneShape);
  pasteCount = 0;
}
export function cutSelection() {
  copySelection();
  deleteSelection();
}

/** Insert copies of shapes, remapping dimension attachments among the copies. */
function insertCopies(src: Shape[], offset: Pt) {
  const idMap = new Map<string, string>();
  const copies = src.map((s) => {
    const c = cloneShape(s);
    c.id = newId();
    idMap.set(s.id, c.id);
    if (!app.doc.layers.some((l) => l.id === c.layer)) c.layer = app.doc.activeLayer;
    c.level = app.doc.activeLevel; // paste onto the storey being edited
    return c;
  });
  const moving = new Set(copies.map((c) => c.id));
  // A copied door/window can only stay in its original wall if that wall is on this storey.
  const wallIds = new Set(app.doc.shapes.filter((s) => s.type === 'wall' && s.level === app.doc.activeLevel).map((s) => s.id));
  for (const c of copies) {
    // A copied door/window goes in the copied wall, or stays in its original wall.
    if (c.type === 'opening' && idMap.has(c.wall)) c.wall = idMap.get(c.wall)!;
    if (c.type === 'dim') {
      for (const k of ['a', 'b'] as const) {
        const r = c[k].ref;
        if (r && idMap.has(r.id)) r.id = idMap.get(r.id)!;
        else delete c[k].ref;
      }
    }
  }
  app.doc.shapes.push(...copies.filter((c) => c.type !== 'opening' || wallIds.has(c.wall) || moving.has(c.wall)));
  for (const c of copies) moveShape(c, offset, app.doc, moving);
  app.sel = moving;
}

export const hasClipboard = () => clipboard.length > 0;

export function paste() {
  if (!clipboard.length) return;
  pasteCount++;
  const step = app.doc.grid * pasteCount;
  mutate(() => insertCopies(clipboard, { x: step, y: step }));
}
export function duplicate() {
  if (!app.sel.size) return;
  mutate(() => insertCopies(selectionWithHosted(), { x: app.doc.grid, y: app.doc.grid }));
}

/** Change the stacking order of the selection within its layer. */
export function arrange(where: 'front' | 'back') {
  if (!app.sel.size) return;
  mutate(() => {
    const sel = app.doc.shapes.filter((s) => app.sel.has(s.id));
    const rest = app.doc.shapes.filter((s) => !app.sel.has(s.id));
    app.doc.shapes = where === 'front' ? [...rest, ...sel] : [...sel, ...rest];
  });
}

export function docBounds(onlySelected = false): Box | null {
  let b = emptyBox();
  for (const s of app.doc.shapes) {
    if (!isVisible(app.doc, s)) continue;
    if (onlySelected && !app.sel.has(s.id)) continue;
    b = unionBox(b, bounds(s, app.doc));
  }
  return boxValid(b) ? b : null;
}

/** Add a room (a named floor) on the Rooms layer, if there is one, and select it. Returns its id. */
export function addRoom(pts: Pt[], name?: string): string {
  let id = '';
  mutate(() => {
    const n = app.doc.shapes.filter((x) => x.type === 'room' && x.level === app.doc.activeLevel).length + 1;
    const r = addShape({ type: 'room', pts: pts.map((p) => ({ x: p.x, y: p.y })), name: name ?? `Room ${n}` });
    const rooms = app.doc.layers.find((l) => l.name === 'Rooms');
    if (rooms) r.layer = rooms.id;
    app.sel = new Set([r.id]);
    id = r.id;
  });
  return id;
}

// ---------- layers ----------

export const activeLayer = (): Layer => app.doc.layers.find((l) => l.id === app.doc.activeLayer) ?? app.doc.layers[0];

export function addLayer() {
  mutate(() => {
    const n = app.doc.layers.length + 1;
    const l: Layer = { id: newId(), name: `Layer ${n}`, visible: true, locked: false };
    const i = app.doc.layers.findIndex((x) => x.id === app.doc.activeLayer);
    app.doc.layers.splice(i + 1, 0, l);
    app.doc.activeLayer = l.id;
  });
}

export function deleteLayer(id: string) {
  if (app.doc.layers.length <= 1) return;
  mutate(() => {
    app.doc.shapes = app.doc.shapes.filter((s) => s.layer !== id);
    const i = app.doc.layers.findIndex((l) => l.id === id);
    app.doc.layers.splice(i, 1);
    if (app.doc.activeLayer === id) app.doc.activeLayer = app.doc.layers[Math.max(0, i - 1)].id;
    pruneSelection();
  });
}

export function moveLayer(id: string, dir: 1 | -1) {
  const i = app.doc.layers.findIndex((l) => l.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= app.doc.layers.length) return;
  mutate(() => {
    const [l] = app.doc.layers.splice(i, 1);
    app.doc.layers.splice(j, 0, l);
  });
}

export function moveSelectionToLayer(layerId: string) {
  mutate(() => {
    for (const s of selectedShapes()) s.layer = layerId;
  });
}

// ---------- storeys ----------

/** Switch the storey being edited. The selection only ever holds shapes on that storey. */
export function setActiveLevel(id: string) {
  if (app.doc.activeLevel === id || !app.doc.levels.some((l) => l.id === id)) return;
  app.doc.activeLevel = id;
  app.sel.clear();
  changed();
}

/** Add a storey on top. Optionally copy the walls (and their doors/windows) of the top storey. */
export function addLevel(copyWalls: boolean) {
  mutate(() => {
    const d = app.doc;
    const below = d.levels[d.levels.length - 1];
    const lv = newLevel(d.units, `Level ${d.levels.length + 1}`, below ? below.elevation + below.height : 0);
    if (below) { lv.height = below.height; lv.slab = below.slab; }
    if (d.levels.length === 1 && d.levels[0].name === 'Ground floor') lv.name = 'First floor';
    d.levels.push(lv);
    if (copyWalls && below) {
      const src = d.shapes.filter((s) => s.level === below.id && (s.type === 'wall' || s.type === 'opening'));
      const idMap = new Map(src.map((s) => [s.id, newId()]));
      for (const s of src) {
        const c = cloneShape(s);
        c.id = idMap.get(s.id)!;
        c.level = lv.id;
        if (c.type === 'opening') c.wall = idMap.get(c.wall) ?? c.wall;
        d.shapes.push(c);
      }
    }
    d.activeLevel = lv.id;
    app.sel.clear();
  });
}

/** Delete a storey and everything on it (never the last one). */
export function deleteLevel(id: string) {
  const d = app.doc;
  if (d.levels.length <= 1) return;
  mutate(() => {
    const i = d.levels.findIndex((l) => l.id === id);
    d.levels.splice(i, 1);
    d.shapes = d.shapes.filter((s) => s.level !== id);
    d.underlays = d.underlays.filter((u) => u.level !== id);
    if (d.activeLevel === id) d.activeLevel = d.levels[Math.max(0, i - 1)].id;
    app.sel.clear();
  });
}

/** Shift everything on a storey (shapes and underlays) by d, e.g. to line up an imported floor. */
export function translateLevel(id: string, dx: number, dy: number) {
  mutate(() => {
    const ids = new Set(app.doc.shapes.filter((s) => s.level === id).map((s) => s.id));
    for (const s of app.doc.shapes) if (ids.has(s.id)) moveShape(s, { x: dx, y: dy }, app.doc, ids);
    for (const u of app.doc.underlays) if (u.level === id) { u.x += dx; u.y += dy; }
  });
}

/** Move the selection to another storey (doors/windows go with their walls). */
export function moveSelectionToLevel(levelId: string) {
  const n = app.sel.size;
  mutate(() => {
    const ids = new Set(app.sel);
    for (const s of app.doc.shapes) if (s.type === 'opening' && ids.has(s.wall)) ids.add(s.id);
    for (const s of app.doc.shapes) if (ids.has(s.id)) s.level = levelId;
    app.sel.clear();
  });
  // They vanish from this storey's plan, so say where they went.
  const to = app.doc.levels.find((l) => l.id === levelId)?.name ?? 'another storey';
  toast(`Moved ${n === 1 ? '1 shape' : `${n} shapes`} to ${to}. Click the storey in the Storeys list to see ${n === 1 ? 'it' : 'them'}.`);
}
