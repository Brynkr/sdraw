import { beforeAll, describe, expect, it } from 'vitest';
import type * as AppModule from '../app';

// app.ts schedules repaints; in Node there is nothing to paint.
let A: typeof AppModule;
beforeAll(async () => {
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 0;
  A = await import('../app');
});

describe('undo history', () => {
  it('undoes and redoes changes, keeping underlay images without copying them', () => {
    A.newDocument();
    const d = () => A.app.doc;
    const big = `data:image/png;base64,${'A'.repeat(200_000)}`;
    A.mutate(() => {
      d().underlays.push({
        id: 'u1', level: d().activeLevel, name: 'plan', dataUrl: big, pixelWidth: 100, pixelHeight: 100,
        mmPerPixel: 10, x: 0, y: 0, rotation: 0, opacity: 0.5, visible: true,
      });
    });
    A.mutate(() => { d().underlays[0].opacity = 0.8; });
    A.mutate(() => { d().roof.pitch = 40; });
    expect(A.isDirty()).toBe(true);

    A.undo();
    expect(d().roof.pitch).toBe(25);
    expect(d().underlays[0]).toMatchObject({ opacity: 0.8, dataUrl: big });
    A.undo();
    expect(d().underlays[0]).toMatchObject({ opacity: 0.5, dataUrl: big });
    A.undo();
    expect(d().underlays).toHaveLength(0);
    expect(A.isDirty()).toBe(false);
    A.redo();
    A.redo();
    expect(d().underlays[0]).toMatchObject({ opacity: 0.8, dataUrl: big });
  });

  it('does not count switching storey or layer as a change', () => {
    A.newDocument();
    A.addLevel(false);
    A.markSaved(null, 'x.sdraw');
    A.setActiveLevel(A.app.doc.levels[0].id);
    A.app.doc.activeLayer = A.app.doc.layers[0].id;
    expect(A.isDirty()).toBe(false);
  });
});
