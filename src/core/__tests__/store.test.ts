import { beforeEach, describe, expect, it } from 'vitest';
import { HISTORY_LIMIT, useStore, canUndo, findWall } from '../store';
import { getViewer, registerViewer } from '../bridge';

const S = () => useStore.getState();
const level = () => S().doc.project.levels.find((l) => l.id === S().ui.activeLevelId)!;

beforeEach(() => S().newProject('t'));

describe('walls', () => {
  it('addWall uses defaults, marks dirty, undo/redo', () => {
    expect(S().doc.dirty).toBe(false);
    const id = S().addWall({ start: { x: 0, y: 0 }, end: { x: 4, y: 0 } });
    expect(level().walls).toHaveLength(1);
    expect(level().walls[0].id).toBe(id);
    expect(level().walls[0].height).toBe(level().height);
    expect(S().doc.dirty).toBe(true);
    S().undo();
    expect(level().walls).toHaveLength(0);
    expect(S().doc.dirty).toBe(false);
    S().redo();
    expect(level().walls).toHaveLength(1);
    expect(S().doc.dirty).toBe(true);
  });
  it('moveWallEndpoint moves coincident endpoints', () => {
    const a = S().addWall({ start: { x: 0, y: 0 }, end: { x: 4, y: 0 } });
    const b = S().addWall({ start: { x: 4.005, y: 0 }, end: { x: 4, y: 4 } });
    const c = S().addWall({ start: { x: 9, y: 9 }, end: { x: 10, y: 9 } });
    S().moveWallEndpoint(a, 'end', { x: 5, y: 1 });
    const p = S().doc.project;
    expect(findWall(p, a)!.wall.end).toEqual({ x: 5, y: 1 });
    expect(findWall(p, b)!.wall.start).toEqual({ x: 5, y: 1 });
    expect(findWall(p, b)!.wall.end).toEqual({ x: 4, y: 4 });
    expect(findWall(p, c)!.wall.start).toEqual({ x: 9, y: 9 });
  });
  it('moveWall stretches connected walls', () => {
    const a = S().addWall({ start: { x: 0, y: 0 }, end: { x: 4, y: 0 } });
    const b = S().addWall({ start: { x: 4, y: 0 }, end: { x: 4, y: 4 } });
    S().moveWall(a, { x: 0, y: 1 });
    const p = S().doc.project;
    expect(findWall(p, a)!.wall.start).toEqual({ x: 0, y: 1 });
    expect(findWall(p, b)!.wall.start).toEqual({ x: 4, y: 1 });
    expect(findWall(p, b)!.wall.end).toEqual({ x: 4, y: 4 });
  });
  it('deleting a wall deletes its openings', () => {
    const a = S().addWall({ start: { x: 0, y: 0 }, end: { x: 4, y: 0 } });
    S().addOpening({ wallId: a, kind: 'door', offset: 2 });
    expect(level().openings).toHaveLength(1);
    S().select('wall', a);
    S().deleteSelection();
    expect(level().walls).toHaveLength(0);
    expect(level().openings).toHaveLength(0);
    expect(S().ui.selection.kind).toBeNull();
    S().undo();
    expect(level().openings).toHaveLength(1);
  });
  it('splitWall redistributes openings', () => {
    const a = S().addWall({ start: { x: 0, y: 0 }, end: { x: 10, y: 0 } });
    S().addOpening({ wallId: a, kind: 'window', offset: 2 });
    S().addOpening({ wallId: a, kind: 'window', offset: 8 });
    const n = S().splitWall(a, 5)!;
    expect(level().walls).toHaveLength(2);
    const second = findWall(S().doc.project, n)!.wall;
    expect(second.start).toEqual({ x: 5, y: 0 });
    expect(findWall(S().doc.project, a)!.wall.end).toEqual({ x: 5, y: 0 });
    const o2 = level().openings.find((o) => o.wallId === n)!;
    expect(o2.offset).toBeCloseTo(3);
    expect(S().splitWall(a, 99)).toBeNull();
  });
});

describe('openings & rooms', () => {
  it('clamps opening to wall and applies defaults', () => {
    const a = S().addWall({ start: { x: 0, y: 0 }, end: { x: 2, y: 0 } });
    const o = S().addOpening({ wallId: a, kind: 'window', offset: 100 })!;
    const op = level().openings.find((x) => x.id === o)!;
    expect(op.width).toBe(1.2);
    expect(op.sillHeight).toBe(0.9);
    expect(op.offset).toBeCloseTo(1.4);
    expect(S().addOpening({ wallId: 'nope', kind: 'door', offset: 0 })).toBeNull();
  });
  it('addRoom makes polygon CCW', () => {
    const id = S().addRoom({ polygon: [{ x: 0, y: 0 }, { x: 0, y: 3 }, { x: 4, y: 3 }, { x: 4, y: 0 }] });
    const r = level().rooms.find((x) => x.id === id)!;
    expect(r.polygon[1]).toEqual({ x: 4, y: 3 });
  });
});

describe('levels', () => {
  it('addLevel stacks and can copy walls; deleteLevel keeps >=1', () => {
    S().addWall({ start: { x: 0, y: 0 }, end: { x: 4, y: 0 } });
    const l2 = S().addLevel({ copyWallsFromBelow: true });
    expect(S().ui.activeLevelId).toBe(l2);
    const p = S().doc.project;
    expect(p.levels).toHaveLength(2);
    expect(p.levels[1].elevation).toBeCloseTo(p.levels[0].height);
    expect(p.levels[1].walls).toHaveLength(1);
    expect(p.levels[1].walls[0].id).not.toBe(p.levels[0].walls[0].id);
    S().deleteLevel(l2);
    expect(S().doc.project.levels).toHaveLength(1);
    expect(S().ui.activeLevelId).toBe(S().doc.project.levels[0].id);
    S().deleteLevel(S().doc.project.levels[0].id);
    expect(S().doc.project.levels).toHaveLength(1);
  });
});

describe('moveLevel', () => {
  it('moves walls, rooms and underlays of that level only, as one undo step', () => {
    const l1 = S().doc.project.levels[0].id;
    S().addWall({ start: { x: 0, y: 0 }, end: { x: 4, y: 0 } });
    S().addRoom({ polygon: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }] });
    const u = S().addUnderlay({ name: 'u', dataUrl: 'data:,', pixelWidth: 1, pixelHeight: 1, metersPerPixel: 1, position: { x: 1, y: 1 }, rotationDeg: 0, opacity: 1, visible: true });
    const l2 = S().addLevel({ copyWallsFromBelow: true });
    const before = S().doc.history.past.length;
    S().moveLevel(l1, 0.5, -0.25);
    expect(S().doc.history.past.length).toBe(before + 1);
    const p = S().doc.project;
    expect(p.levels[0].walls[0].start).toEqual({ x: 0.5, y: -0.25 });
    expect(p.levels[0].walls[0].end).toEqual({ x: 4.5, y: -0.25 });
    expect(p.levels[0].rooms[0].polygon[2]).toEqual({ x: 4.5, y: 2.75 });
    expect(p.underlays.find((x) => x.id === u)!.position).toEqual({ x: 1.5, y: 0.75 });
    expect(p.levels.find((l) => l.id === l2)!.walls[0].start).toEqual({ x: 0, y: 0 });
    S().undo();
    expect(S().doc.project.levels[0].walls[0].start).toEqual({ x: 0, y: 0 });
  });
});

describe('history', () => {
  it('transactions produce one history entry', () => {
    const a = S().addWall({ start: { x: 0, y: 0 }, end: { x: 4, y: 0 } });
    const before = S().doc.history.past.length;
    S().beginTransaction();
    for (let i = 1; i <= 10; i++) S().moveWallEndpoint(a, 'end', { x: 4 + i, y: 0 });
    S().commitTransaction();
    expect(S().doc.history.past.length).toBe(before + 1);
    expect(findWall(S().doc.project, a)!.wall.end.x).toBe(14);
    S().undo();
    expect(findWall(S().doc.project, a)!.wall.end.x).toBe(4);
  });
  it('empty transaction adds nothing; cancel restores', () => {
    const a = S().addWall({ start: { x: 0, y: 0 }, end: { x: 4, y: 0 } });
    const n = S().doc.history.past.length;
    S().beginTransaction();
    S().commitTransaction();
    expect(S().doc.history.past.length).toBe(n);
    S().beginTransaction();
    S().moveWallEndpoint(a, 'end', { x: 9, y: 9 });
    S().cancelTransaction();
    expect(findWall(S().doc.project, a)!.wall.end).toEqual({ x: 4, y: 0 });
  });
  it('new edit clears redo; history is capped', () => {
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) S().addWall({ start: { x: i, y: 0 }, end: { x: i, y: 1 } });
    expect(S().doc.history.past.length).toBe(HISTORY_LIMIT);
    S().undo();
    expect(canUndo(S())).toBe(true);
    S().addWall({ start: { x: 0, y: 5 }, end: { x: 1, y: 5 } });
    expect(S().doc.history.future).toHaveLength(0);
  });
  it('undo drops selection of vanished entity', () => {
    const a = S().addWall({ start: { x: 0, y: 0 }, end: { x: 4, y: 0 } });
    S().select('wall', a);
    S().undo();
    expect(S().ui.selection.kind).toBeNull();
  });
  it('markSaved clears dirty and remembers path; loadProject resets history', () => {
    S().addWall({ start: { x: 0, y: 0 }, end: { x: 4, y: 0 } });
    S().markSaved('C:/x.house.json');
    expect(S().doc.dirty).toBe(false);
    expect(S().doc.filePath).toBe('C:/x.house.json');
    S().addWall({ start: { x: 0, y: 1 }, end: { x: 4, y: 1 } });
    expect(S().doc.dirty).toBe(true);
    S().undo();
    expect(S().doc.dirty).toBe(false);
    const p = S().doc.project;
    S().loadProject(p, 'a');
    expect(S().doc.history.past).toHaveLength(0);
    expect(S().doc.filePath).toBe('a');
  });
});

describe('roof, materials, underlays, bridge', () => {
  it('setRoof / upsertMaterial / underlays', () => {
    S().setRoof({ type: 'gable', pitchDeg: 40 });
    expect(S().doc.project.roof.pitchDeg).toBe(40);
    S().upsertMaterial({ id: 'm1', name: 'M', color: '#ff0000', roughness: 0.5, kind: 'any' });
    expect(S().doc.project.materials.m1.color).toBe('#ff0000');
    const u = S().addUnderlay({ name: 'u', dataUrl: 'data:,', pixelWidth: 10, pixelHeight: 10, metersPerPixel: 0.01, position: { x: 0, y: 0 }, rotationDeg: 0, opacity: 0.5, visible: true });
    S().updateUnderlay(u, { opacity: 0.8 });
    expect(S().doc.project.underlays[0].opacity).toBe(0.8);
    expect(S().doc.project.underlays[0].levelId).toBe(S().ui.activeLevelId);
    S().deleteUnderlay(u);
    expect(S().doc.project.underlays).toHaveLength(0);
  });
  it('bridge registry', () => {
    expect(getViewer()).toBeNull();
    const api = { screenshot: async () => new Blob(), exportGLB: async () => new ArrayBuffer(0), setPreset() {}, fit() {} };
    const un = registerViewer(api);
    expect(getViewer()).toBe(api);
    un();
    expect(getViewer()).toBeNull();
  });
});

describe('integration seams', () => {
  it('leaving calibrate clears calibrationUnderlayId', () => {
    S().startCalibration('u1');
    expect(S().ui.activeTool).toBe('calibrate');
    S().setTool('wall');
    expect(S().ui.calibrationUnderlayId).toBeNull();
  });
  it('selecting an entity on another level activates that level', () => {
    const l0 = S().ui.activeLevelId;
    const w = S().addWall({ start: { x: 0, y: 0 }, end: { x: 3, y: 0 } });
    S().addLevel({ name: 'Up' });
    expect(S().ui.activeLevelId).not.toBe(l0);
    S().select('wall', w);
    expect(S().ui.activeLevelId).toBe(l0);
    S().select('wall', 'nope');
    expect(S().ui.selection.id).toBeNull();
  });
  it('loadProject resets selection, tool, cutaway, history', () => {
    S().addWall({ start: { x: 0, y: 0 }, end: { x: 3, y: 0 } });
    S().setTool('wall');
    S().setLevelCutaway(0);
    S().setWalkMode(true);
    S().loadProject(S().doc.project);
    expect(S().ui.activeTool).toBe('select');
    expect(S().ui.levelCutaway).toBeNull();
    expect(S().ui.walkMode).toBe(false);
    expect(S().doc.history.past).toHaveLength(0);
  });
  it('wall height/thickness/material edits undo and redo', () => {
    const w = S().addWall({ start: { x: 0, y: 0 }, end: { x: 3, y: 0 } });
    S().updateWall(w, { height: 4 });
    S().updateWall(w, { thickness: 0.4 });
    S().updateWall(w, { materialId: 'mat-brick' });
    const get = () => findWall(S().doc.project, w)!.wall;
    expect([get().height, get().thickness, get().materialId]).toEqual([4, 0.4, 'mat-brick']);
    S().undo(); expect(get().materialId).not.toBe('mat-brick');
    S().undo(); expect(get().thickness).not.toBe(0.4);
    S().undo(); expect(get().height).not.toBe(4);
    S().redo(); S().redo(); S().redo();
    expect([get().height, get().thickness, get().materialId]).toEqual([4, 0.4, 'mat-brick']);
  });
  it('addLevel with copyWallsFromBelow makes a new storey with walls', () => {
    S().addWall({ start: { x: 0, y: 0 }, end: { x: 3, y: 0 } });
    const id = S().addLevel({ name: 'Up', copyWallsFromBelow: true });
    const lv = S().doc.project.levels.find((l) => l.id === id)!;
    expect(lv.walls).toHaveLength(1);
    expect(lv.elevation).toBeGreaterThan(0);
  });
});

describe('setLevelLowerRoof', () => {
  it('creates and patches the lower roof, one undo step each', () => {
    const id = level().id;
    expect(level().lowerRoof).toBeUndefined();
    S().setLevelLowerRoof(id, { type: 'gable' });
    expect(level().lowerRoof).toEqual({ type: 'gable', pitchDeg: S().doc.project.roof.pitchDeg });
    S().setLevelLowerRoof(id, { pitchDeg: 12 });
    expect(level().lowerRoof).toEqual({ type: 'gable', pitchDeg: 12 });
    S().undo();
    expect(level().lowerRoof!.pitchDeg).toBe(S().doc.project.roof.pitchDeg);
    S().undo();
    expect(level().lowerRoof).toBeUndefined();
  });
  it('ignores unknown levels', () => {
    S().setLevelLowerRoof('nope', { type: 'flat' });
    expect(canUndo(S())).toBe(false);
  });
});
