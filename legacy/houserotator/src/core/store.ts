import { create } from 'zustand';
import { produce } from 'immer';
import type { FenceSpec, ID, Level, LowerRoofSettings, Material, Opening, Project, Room, RoofSettings, SiteSettings, Underlay, Vec2, Wall } from './model';
import {
  DEFAULT_FLOOR_MATERIAL_ID,
  createEmptyProject,
  openingDefaults,
  wallDefaults,
} from './defaults';
import { newId } from './ids';
import { DEFAULT_FENCE, boundaryAround } from './site';
import { clamp, dist, ensureCCW, wallDirection, wallLength, JOIN_TOLERANCE } from './geometry';

export const HISTORY_LIMIT = 200;

export type Tool = 'select' | 'wall' | 'door' | 'window' | 'room' | 'boundary' | 'calibrate';
export type ViewMode = '2d' | '3d' | 'split';
/** For 'boundary' the selection id is the side's index in site.boundary. */
export type SelectionKind = 'wall' | 'opening' | 'room' | 'boundary';
export interface Selection { kind: SelectionKind | null; id: ID | null }

export interface DocState {
  project: Project;
  history: { past: Project[]; future: Project[] };
  /** true when project differs from the last saved/loaded snapshot */
  dirty: boolean;
  filePath?: string;
  /** snapshot considered "saved" (internal) */
  savedProject: Project;
  /** when non-null, edits are grouped; value is the snapshot before the transaction */
  transactionBase: Project | null;
}

export interface UiState {
  activeTool: Tool;
  selection: Selection;
  activeLevelId: ID;
  viewMode: ViewMode;
  /** index of the highest visible level (dollhouse cutaway) or null = show all */
  levelCutaway: number | null;
  showRoof: boolean;
  /** show the land boundary and fences in 3D */
  showSite: boolean;
  autoRotate: boolean;
  walkMode: boolean;
  snapEnabled: boolean;
  cursor: Vec2 | null;
  welcomeOpen: boolean;
  /** underlay being calibrated (tool 'calibrate'), or null */
  calibrationUnderlayId: ID | null;
}

export type WallInput = { start: Vec2; end: Vec2 } & Partial<Omit<Wall, 'id' | 'start' | 'end'>>;
export type OpeningInput = { wallId: ID; kind: Opening['kind']; offset: number } & Partial<Pick<Opening, 'width' | 'height' | 'sillHeight'>>;
export type RoomInput = { polygon: Vec2[]; name?: string; floorMaterialId?: ID };

export interface Actions {
  /* document lifecycle */
  newProject(name?: string): void;
  /** Replace the project (clears history, dirty=false). */
  loadProject(project: Project, filePath?: string): void;
  /** Mark the current project as saved; optionally remember the path. */
  markSaved(filePath?: string): void;
  setProjectName(name: string): void;
  /* walls */
  addWall(input: WallInput, levelId?: ID): ID;
  addWalls(inputs: WallInput[], levelId?: ID): ID[];
  updateWall(id: ID, patch: Partial<Omit<Wall, 'id'>>): void;
  /** Moves the endpoint and every endpoint on the level coincident (≤1 cm) with its old position. */
  moveWallEndpoint(wallId: ID, which: 'start' | 'end', to: Vec2): void;
  /** Translate a wall; connected endpoints of other walls follow (they stretch). */
  moveWall(wallId: ID, delta: Vec2): void;
  /** Split at distance `offset` (m) from start. Returns the id of the new second wall; openings are redistributed. */
  splitWall(wallId: ID, offset: number): ID | null;
  deleteWall(id: ID): void;
  /* openings */
  addOpening(input: OpeningInput): ID | null;
  updateOpening(id: ID, patch: Partial<Omit<Opening, 'id' | 'wallId'>>): void;
  deleteOpening(id: ID): void;
  /* rooms */
  addRoom(input: RoomInput, levelId?: ID): ID;
  updateRoom(id: ID, patch: Partial<Omit<Room, 'id'>>): void;
  deleteRoom(id: ID): void;
  /** Deletes the selected wall (with its openings) / opening / room and clears the selection. */
  deleteSelection(): void;
  /* levels */
  addLevel(opts?: { name?: string; copyWallsFromBelow?: boolean }): ID;
  updateLevel(id: ID, patch: Partial<Pick<Level, 'name' | 'elevation' | 'height' | 'slabThickness'>>): void;
  /** No-op if it is the last level. */
  deleteLevel(id: ID): void;
  setActiveLevel(id: ID): void;
  /** Translate a whole level (walls, rooms, underlays) by (dx, dy) metres. One undo step. */
  moveLevel(levelId: ID, dx: number, dy: number): void;
  /* underlays / materials / roof */
  addUnderlay(u: Omit<Underlay, 'id' | 'levelId'> & { levelId?: ID }): ID;
  updateUnderlay(id: ID, patch: Partial<Omit<Underlay, 'id'>>): void;
  deleteUnderlay(id: ID): void;
  upsertMaterial(m: Material): void;
  setRoof(patch: Partial<RoofSettings>): void;
  /** Drop the roof outlines read from drawings, so roofs follow the walls. One undo step. */
  clearRoofOutlines(): void;
  /** Patch a level's lower roof (created from defaults when missing). One undo step. */
  setLevelLowerRoof(levelId: ID, patch: Partial<LowerRoofSettings>): void;
  /* land boundary */
  /** Set the boundary corners (3 or more), keeping the fence settings. Without points: a rectangle around the house. */
  addBoundary(points?: Vec2[]): void;
  removeBoundary(): void;
  setSite(patch: Partial<Pick<SiteSettings, 'showLine' | 'fence'>>): void;
  /** Override the fence on one side (null = use the default). */
  setSideFence(index: number, fence: FenceSpec | null): void;
  moveBoundaryPoint(index: number, to: Vec2): void;
  /** Add a corner in the middle of a side. */
  splitBoundarySide(index: number): void;
  /** No-op when only three corners are left. */
  deleteBoundaryPoint(index: number): void;
  /* history */
  undo(): void;
  redo(): void;
  /** Group subsequent edits into one history entry until commitTransaction(). */
  beginTransaction(): void;
  commitTransaction(): void;
  /** Abort: restore the project as it was at beginTransaction(). */
  cancelTransaction(): void;
  /* ui */
  select(kind: SelectionKind | null, id?: ID | null): void;
  clearSelection(): void;
  setTool(tool: Tool): void;
  setViewMode(mode: ViewMode): void;
  setLevelCutaway(index: number | null): void;
  setShowRoof(v: boolean): void;
  setShowSite(v: boolean): void;
  setAutoRotate(v: boolean): void;
  setWalkMode(v: boolean): void;
  setSnapEnabled(v: boolean): void;
  setCursor(p: Vec2 | null): void;
  /** Switch to the 'calibrate' tool for an underlay (null = stop and return to 'select'). */
  startCalibration(underlayId: ID | null): void;
  setWelcomeOpen(v: boolean): void;
}

export type Store = { doc: DocState; ui: UiState } & Actions;

/* ------------------------- helpers (also exported) ------------------------- */

export function findLevelOfWall(project: Project, wallId: ID): Level | undefined {
  return project.levels.find((l) => l.walls.some((w) => w.id === wallId));
}
export function findWall(project: Project, wallId: ID): { level: Level; wall: Wall } | undefined {
  for (const level of project.levels) {
    const wall = level.walls.find((w) => w.id === wallId);
    if (wall) return { level, wall };
  }
}
export function findOpening(project: Project, id: ID): { level: Level; opening: Opening } | undefined {
  for (const level of project.levels) {
    const opening = level.openings.find((o) => o.id === id);
    if (opening) return { level, opening };
  }
}
export function findRoom(project: Project, id: ID): { level: Level; room: Room } | undefined {
  for (const level of project.levels) {
    const room = level.rooms.find((r) => r.id === id);
    if (room) return { level, room };
  }
}
export function getActiveLevel(s: Pick<Store, 'doc' | 'ui'>): Level {
  return s.doc.project.levels.find((l) => l.id === s.ui.activeLevelId) ?? s.doc.project.levels[0];
}
export const canUndo = (s: Pick<Store, 'doc'>): boolean => s.doc.history.past.length > 0 || s.doc.transactionBase !== null;
export const canRedo = (s: Pick<Store, 'doc'>): boolean => s.doc.history.future.length > 0;

function initialUi(project: Project): UiState {
  return {
    activeTool: 'select',
    selection: { kind: null, id: null },
    activeLevelId: project.levels[0].id,
    viewMode: 'split',
    levelCutaway: null,
    showRoof: true,
    showSite: true,
    autoRotate: false,
    walkMode: false,
    snapEnabled: true,
    cursor: null,
    welcomeOpen: false,
    calibrationUnderlayId: null,
  };
}

function initialDoc(project: Project): DocState {
  return {
    project,
    history: { past: [], future: [] },
    dirty: false,
    filePath: undefined,
    savedProject: project,
    transactionBase: null,
  };
}

function selectionExists(project: Project, sel: Selection): boolean {
  if (!sel.kind || !sel.id) return true;
  if (sel.kind === 'wall') return !!findWall(project, sel.id);
  if (sel.kind === 'opening') return !!findOpening(project, sel.id);
  if (sel.kind === 'boundary') return !!project.site && Number(sel.id) < project.site.boundary.length;
  return !!findRoom(project, sel.id);
}

/** Keep ui consistent with a (possibly different) project after undo/redo/load. */
function reconcileUi(project: Project, ui: UiState): UiState {
  let next = ui;
  if (!project.levels.some((l) => l.id === ui.activeLevelId)) next = { ...next, activeLevelId: project.levels[0].id };
  if (!selectionExists(project, ui.selection)) next = { ...next, selection: { kind: null, id: null } };
  if (next.levelCutaway !== null && next.levelCutaway >= project.levels.length) next = { ...next, levelCutaway: null };
  return next;
}

const touch = (d: Project) => {
  d.meta.modifiedAt = new Date().toISOString();
};

const sameEnd = (a: Vec2, b: Vec2) => dist(a, b) <= JOIN_TOLERANCE;

/* ------------------------------- the store -------------------------------- */

export const useStore = create<Store>()((set, get) => {
  /** Apply a recipe to the project, handling history/transaction/dirty. */
  const mutate = (recipe: (draft: Project) => void) => {
    const { doc } = get();
    const next = produce(doc.project, (d) => {
      recipe(d);
    });
    if (next === doc.project) return;
    const stamped = produce(next, touch);
    set((s) => {
      const inTx = s.doc.transactionBase !== null;
      const past = inTx ? s.doc.history.past : [...s.doc.history.past, s.doc.project].slice(-HISTORY_LIMIT);
      return {
        doc: {
          ...s.doc,
          project: stamped,
          history: { past, future: [] },
          dirty: stamped !== s.doc.savedProject,
        },
        ui: reconcileUi(stamped, s.ui),
      };
    });
  };

  const levelOrActive = (project: Project, levelId?: ID): Level =>
    project.levels.find((l) => l.id === (levelId ?? get().ui.activeLevelId)) ?? project.levels[0];

  const makeWall = (level: Level, input: WallInput): Wall => ({
    ...wallDefaults(level.height),
    ...stripUndefined(input),
    id: newId('w'),
    start: { ...input.start },
    end: { ...input.end },
  });

  const proj0 = createEmptyProject();

  return {
    doc: initialDoc(proj0),
    ui: initialUi(proj0),

    newProject(name) {
      const p = createEmptyProject(name);
      set({ doc: initialDoc(p), ui: { ...initialUi(p), viewMode: get().ui.viewMode } });
    },
    loadProject(project, filePath) {
      set({ doc: { ...initialDoc(project), filePath }, ui: { ...initialUi(project), viewMode: get().ui.viewMode } });
    },
    markSaved(filePath) {
      set((s) => ({ doc: { ...s.doc, dirty: false, savedProject: s.doc.project, filePath: filePath ?? s.doc.filePath } }));
    },
    setProjectName(name) {
      mutate((d) => { d.name = name; });
    },

    addWall(input, levelId) {
      const ids = get().addWalls([input], levelId);
      return ids[0];
    },
    addWalls(inputs, levelId) {
      const ids: ID[] = [];
      mutate((d) => {
        const level = levelOrActive(d, levelId);
        for (const input of inputs) {
          const w = makeWall(level, input);
          level.walls.push(w);
          ids.push(w.id);
        }
      });
      return ids;
    },
    updateWall(id, patch) {
      mutate((d) => {
        const f = findWall(d, id);
        if (f) Object.assign(f.wall, stripUndefined(patch));
      });
    },
    moveWallEndpoint(wallId, which, to) {
      mutate((d) => {
        const f = findWall(d, wallId);
        if (!f) return;
        const old = { ...f.wall[which] };
        for (const w of f.level.walls) {
          if (sameEnd(w.start, old)) w.start = { ...to };
          if (sameEnd(w.end, old)) w.end = { ...to };
        }
        f.wall[which] = { ...to };
      });
    },
    moveWall(wallId, delta) {
      mutate((d) => {
        const f = findWall(d, wallId);
        if (!f) return;
        const oldStart = { ...f.wall.start };
        const oldEnd = { ...f.wall.end };
        const mv = (p: Vec2): Vec2 => ({ x: p.x + delta.x, y: p.y + delta.y });
        for (const w of f.level.walls) {
          if (w.id === wallId) continue;
          if (sameEnd(w.start, oldStart) || sameEnd(w.start, oldEnd)) w.start = mv(w.start);
          if (sameEnd(w.end, oldStart) || sameEnd(w.end, oldEnd)) w.end = mv(w.end);
        }
        f.wall.start = mv(oldStart);
        f.wall.end = mv(oldEnd);
      });
    },
    splitWall(wallId, offset) {
      let newWallId: ID | null = null;
      mutate((d) => {
        const f = findWall(d, wallId);
        if (!f) return;
        const len = wallLength(f.wall);
        if (offset <= 0.01 || offset >= len - 0.01) return;
        const dir = wallDirection(f.wall);
        const mid = { x: f.wall.start.x + dir.x * offset, y: f.wall.start.y + dir.y * offset };
        const second: Wall = { ...f.wall, id: newId('w'), start: mid, end: { ...f.wall.end } };
        f.wall.end = { ...mid };
        const idx = f.level.walls.findIndex((w) => w.id === wallId);
        f.level.walls.splice(idx + 1, 0, second);
        newWallId = second.id;
        for (const o of f.level.openings) {
          if (o.wallId !== wallId) continue;
          if (o.offset > offset) {
            o.wallId = second.id;
            o.offset -= offset;
          }
        }
      });
      return newWallId;
    },
    deleteWall(id) {
      mutate((d) => {
        const f = findWall(d, id);
        if (!f) return;
        f.level.walls = f.level.walls.filter((w) => w.id !== id);
        f.level.openings = f.level.openings.filter((o) => o.wallId !== id);
      });
    },

    addOpening(input) {
      let id: ID | null = null;
      mutate((d) => {
        const f = findWall(d, input.wallId);
        if (!f) return;
        const len = wallLength(f.wall);
        const def = openingDefaults(input.kind);
        const width = clamp(input.width ?? def.width, 0.1, Math.max(0.1, len));
        const o: Opening = {
          id: newId('o'),
          wallId: input.wallId,
          kind: input.kind,
          offset: clamp(input.offset, width / 2, Math.max(width / 2, len - width / 2)),
          width,
          height: input.height ?? def.height,
          sillHeight: input.sillHeight ?? def.sillHeight,
        };
        f.level.openings.push(o);
        id = o.id;
      });
      return id;
    },
    updateOpening(id, patch) {
      mutate((d) => {
        const f = findOpening(d, id);
        if (f) Object.assign(f.opening, stripUndefined(patch));
      });
    },
    deleteOpening(id) {
      mutate((d) => {
        const f = findOpening(d, id);
        if (f) f.level.openings = f.level.openings.filter((o) => o.id !== id);
      });
    },

    addRoom(input, levelId) {
      const id = newId('r');
      mutate((d) => {
        const level = levelOrActive(d, levelId);
        level.rooms.push({
          id,
          name: input.name ?? `Room ${level.rooms.length + 1}`,
          polygon: ensureCCW(input.polygon),
          floorMaterialId: input.floorMaterialId ?? DEFAULT_FLOOR_MATERIAL_ID,
        });
      });
      return id;
    },
    updateRoom(id, patch) {
      mutate((d) => {
        const f = findRoom(d, id);
        if (!f) return;
        const p = stripUndefined(patch);
        if (p.polygon) p.polygon = ensureCCW(p.polygon);
        Object.assign(f.room, p);
      });
    },
    deleteRoom(id) {
      mutate((d) => {
        const f = findRoom(d, id);
        if (f) f.level.rooms = f.level.rooms.filter((r) => r.id !== id);
      });
    },
    deleteSelection() {
      const { selection } = get().ui;
      if (!selection.kind || !selection.id) return;
      if (selection.kind === 'wall') get().deleteWall(selection.id);
      else if (selection.kind === 'opening') get().deleteOpening(selection.id);
      else if (selection.kind === 'room') get().deleteRoom(selection.id);
      // Delete on a boundary side takes its fence away; the boundary itself stays
      else get().setSideFence(Number(selection.id), { type: 'none', height: DEFAULT_FENCE.height });
      set((s) => ({ ui: { ...s.ui, selection: { kind: null, id: null } } }));
    },

    addLevel(opts) {
      const id = newId('lvl');
      mutate((d) => {
        const below = d.levels[d.levels.length - 1];
        const level: Level = {
          id,
          name: opts?.name ?? (d.levels.length === 0 ? 'Ground floor' : `Level ${d.levels.length + 1}`),
          elevation: below ? below.elevation + below.height : 0,
          height: below?.height ?? 2.7,
          slabThickness: below?.slabThickness ?? 0.2,
          walls: [],
          openings: [],
          rooms: [],
        };
        if (opts?.copyWallsFromBelow && below) {
          for (const w of below.walls) level.walls.push({ ...w, id: newId('w'), start: { ...w.start }, end: { ...w.end } });
        }
        d.levels.push(level);
      });
      set((s) => ({ ui: { ...s.ui, activeLevelId: id, levelCutaway: null } }));
      return id;
    },
    updateLevel(id, patch) {
      mutate((d) => {
        const l = d.levels.find((x) => x.id === id);
        if (l) Object.assign(l, stripUndefined(patch));
      });
    },
    deleteLevel(id) {
      mutate((d) => {
        if (d.levels.length <= 1) return;
        d.levels = d.levels.filter((l) => l.id !== id);
        d.underlays = d.underlays.filter((u) => u.levelId !== id);
      });
    },
    moveLevel(levelId, dx, dy) {
      if (!isFinite(dx) || !isFinite(dy) || (dx === 0 && dy === 0)) return;
      mutate((d) => {
        const l = d.levels.find((x) => x.id === levelId);
        if (!l) return;
        for (const w of l.walls) {
          w.start.x += dx; w.start.y += dy;
          w.end.x += dx; w.end.y += dy;
        }
        for (const r of l.rooms) for (const p of r.polygon) { p.x += dx; p.y += dy; }
        for (const r of l.roofOutline?.rects ?? []) { r.x0 += dx; r.x1 += dx; r.y0 += dy; r.y1 += dy; }
        for (const u of d.underlays) if (u.levelId === levelId) { u.position.x += dx; u.position.y += dy; }
      });
    },
    setActiveLevel(id) {
      set((s) => (s.doc.project.levels.some((l) => l.id === id) ? { ui: { ...s.ui, activeLevelId: id } } : s));
    },

    addUnderlay(u) {
      const id = newId('u');
      mutate((d) => {
        d.underlays.push({ ...u, id, levelId: u.levelId ?? get().ui.activeLevelId });
      });
      return id;
    },
    updateUnderlay(id, patch) {
      mutate((d) => {
        const u = d.underlays.find((x) => x.id === id);
        if (u) Object.assign(u, stripUndefined(patch));
      });
    },
    deleteUnderlay(id) {
      mutate((d) => {
        d.underlays = d.underlays.filter((u) => u.id !== id);
      });
    },
    upsertMaterial(m) {
      mutate((d) => {
        d.materials[m.id] = { ...m };
      });
    },
    setRoof(patch) {
      mutate((d) => {
        Object.assign(d.roof, stripUndefined(patch));
      });
    },

    clearRoofOutlines() {
      mutate((d) => {
        for (const l of d.levels) if (l.roofOutline) delete l.roofOutline;
      });
    },

    setLevelLowerRoof(levelId, patch) {
      mutate((d) => {
        const l = d.levels.find((x) => x.id === levelId);
        if (!l) return;
        const p = stripUndefined(patch);
        const type = p.type ?? l.lowerRoof?.type ?? 'auto';
        const likeMain = type === 'gable' || type === 'hip' || (type === 'auto' && d.roof.type === 'hip');
        const base: LowerRoofSettings = l.lowerRoof ?? { type: 'auto', pitchDeg: likeMain ? d.roof.pitchDeg : 15 };
        l.lowerRoof = { ...base, ...p };
      });
    },

    addBoundary(points) {
      if (points && points.length < 3) return;
      mutate((d) => {
        const boundary = points ? points.map((p) => ({ x: p.x, y: p.y })) : boundaryAround(d);
        d.site = { boundary, showLine: d.site?.showLine ?? true, fence: d.site?.fence ?? { ...DEFAULT_FENCE } };
      });
      set((s) => ({ ui: { ...s.ui, showSite: true, selection: { kind: null, id: null } } }));
    },
    removeBoundary() {
      mutate((d) => { delete d.site; });
    },
    setSite(patch) {
      mutate((d) => {
        if (d.site) Object.assign(d.site, stripUndefined(patch));
      });
    },
    setSideFence(index, fence) {
      mutate((d) => {
        const p = d.site?.boundary[index];
        if (!p) return;
        if (fence) p.fence = { ...fence };
        else delete p.fence;
      });
    },
    moveBoundaryPoint(index, to) {
      mutate((d) => {
        const p = d.site?.boundary[index];
        if (p) { p.x = to.x; p.y = to.y; }
      });
    },
    splitBoundarySide(index) {
      mutate((d) => {
        const pts = d.site?.boundary;
        const a = pts?.[index];
        if (!pts || !a) return;
        const b = pts[(index + 1) % pts.length];
        pts.splice(index + 1, 0, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, ...(a.fence ? { fence: { ...a.fence } } : {}) });
      });
    },
    deleteBoundaryPoint(index) {
      mutate((d) => {
        const pts = d.site?.boundary;
        if (pts && pts.length > 3 && pts[index]) pts.splice(index, 1);
      });
    },

    undo() {
      const { doc } = get();
      if (doc.transactionBase) get().cancelTransaction();
      else {
        const past = doc.history.past;
        if (past.length === 0) return;
        const prev = past[past.length - 1];
        set((s) => ({
          doc: {
            ...s.doc,
            project: prev,
            history: { past: past.slice(0, -1), future: [s.doc.project, ...s.doc.history.future] },
            dirty: prev !== s.doc.savedProject,
          },
          ui: reconcileUi(prev, s.ui),
        }));
      }
    },
    redo() {
      const { doc } = get();
      const [next, ...rest] = doc.history.future;
      if (!next || doc.transactionBase) return;
      set((s) => ({
        doc: {
          ...s.doc,
          project: next,
          history: { past: [...s.doc.history.past, s.doc.project].slice(-HISTORY_LIMIT), future: rest },
          dirty: next !== s.doc.savedProject,
        },
        ui: reconcileUi(next, s.ui),
      }));
    },
    beginTransaction() {
      set((s) => (s.doc.transactionBase ? s : { doc: { ...s.doc, transactionBase: s.doc.project } }));
    },
    commitTransaction() {
      set((s) => {
        const base = s.doc.transactionBase;
        if (!base) return s;
        const changed = base !== s.doc.project;
        return {
          doc: {
            ...s.doc,
            transactionBase: null,
            history: changed
              ? { past: [...s.doc.history.past, base].slice(-HISTORY_LIMIT), future: [] }
              : s.doc.history,
          },
        };
      });
    },
    cancelTransaction() {
      set((s) => {
        const base = s.doc.transactionBase;
        if (!base) return s;
        return {
          doc: { ...s.doc, project: base, transactionBase: null, dirty: base !== s.doc.savedProject },
          ui: reconcileUi(base, s.ui),
        };
      });
    },

    select(kind, id = null) {
      set((s) => {
        if (!kind || !id) return { ui: { ...s.ui, selection: { kind: null, id: null } } };
        if (kind === 'boundary') {
          const sel: Selection = { kind, id };
          return { ui: { ...s.ui, selection: selectionExists(s.doc.project, sel) ? sel : { kind: null, id: null } } };
        }
        const lvl =
          kind === 'wall' ? findWall(s.doc.project, id)?.level
          : kind === 'opening' ? findOpening(s.doc.project, id)?.level
          : findRoom(s.doc.project, id)?.level;
        if (!lvl) return { ui: { ...s.ui, selection: { kind: null, id: null } } };
        // selecting something on another level (e.g. from 3D) makes that level active
        return { ui: { ...s.ui, selection: { kind, id }, activeLevelId: lvl.id } };
      });
    },
    clearSelection() {
      set((s) => ({ ui: { ...s.ui, selection: { kind: null, id: null } } }));
    },
    setTool(tool) {
      set((s) => ({
        ui: {
          ...s.ui,
          activeTool: tool,
          calibrationUnderlayId: tool === 'calibrate' ? s.ui.calibrationUnderlayId : null,
        },
      }));
    },
    setViewMode(mode) {
      set((s) => ({ ui: { ...s.ui, viewMode: mode, walkMode: mode === '2d' ? false : s.ui.walkMode } }));
    },
    setLevelCutaway(index) {
      set((s) => ({ ui: { ...s.ui, levelCutaway: index } }));
    },
    setShowRoof(v) {
      set((s) => ({ ui: { ...s.ui, showRoof: v } }));
    },
    setShowSite(v) {
      set((s) => ({ ui: { ...s.ui, showSite: v } }));
    },
    setAutoRotate(v) {
      set((s) => ({ ui: { ...s.ui, autoRotate: v } }));
    },
    setWalkMode(v) {
      set((s) => ({ ui: { ...s.ui, walkMode: v } }));
    },
    setSnapEnabled(v) {
      set((s) => ({ ui: { ...s.ui, snapEnabled: v } }));
    },
    setCursor(p) {
      set((s) => ({ ui: { ...s.ui, cursor: p } }));
    },
    setWelcomeOpen(v) {
      set((s) => ({ ui: { ...s.ui, welcomeOpen: v } }));
    },
    startCalibration(underlayId) {
      set((s) => ({ ui: { ...s.ui, calibrationUnderlayId: underlayId, activeTool: underlayId ? 'calibrate' : 'select' } }));
    },
  };
});

function stripUndefined<T extends object>(o: T): T {
  const out = { ...o } as Record<string, unknown>;
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out as T;
}
