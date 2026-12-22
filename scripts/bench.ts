// Speed check on a big made-up plan. With `npm run dev` open in a browser, run in its console:
//   (await import('/scripts/bench.ts')).bench()
// It replaces the open drawing. Times are milliseconds of script per frame (median / worst).

import { app, loadDoc, moveSelection, mutate, select, undo } from '../src/app';
import { newDoc, newId, newLevel, defaultStyles, type Doc, type Shape } from '../src/model';
import { zoomToFit } from '../src/canvas';
import { setTool, shapeAt } from '../src/tools';
import { setView3d } from '../src/commands';

/** cols x rows rooms per storey: walls in one-bay lengths, doors, windows, room shapes, dimensions, labels. */
export function bigPlan(cols: number, rows: number, storeys = 2): Doc {
  const d = newDoc('mm');
  const st = defaultStyles();
  const layer = (n: string) => d.layers.find((l) => l.name === n)!.id;
  const W = 4000, H = 3500;
  while (d.levels.length < storeys) {
    const b = d.levels[d.levels.length - 1];
    d.levels.push(newLevel('mm', `Level ${d.levels.length + 1}`, b.elevation + b.height));
  }
  for (const lv of d.levels) {
    const put = (s: object, on: string) => {
      const o = { id: newId(), level: lv.id, layer: layer(on), ...s } as Shape;
      o.style = { ...st[o.type] };
      d.shapes.push(o);
      return o.id;
    };
    const wall = (x0: number, y0: number, x1: number, y1: number, kind: 'door' | 'window') => {
      const id = put({ type: 'wall', a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 100 }, 'Walls');
      put({ type: 'opening', kind, wall: id, t: 1700, width: kind === 'door' ? 820 : 1200, hinge: 'start', side: 1 }, 'Walls');
      return id;
    };
    for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
      const id = wall(c * W, r * H, (c + 1) * W, r * H, r % rows ? 'door' : 'window');
      if (r === 0) put({ type: 'dim', a: { x: c * W, y: 0, ref: { id, key: 'a' } }, b: { x: (c + 1) * W, y: 0, ref: { id, key: 'b' } }, offset: 600, mode: 'aligned' }, 'Dimensions');
    }
    for (let c = 0; c <= cols; c++) for (let r = 0; r < rows; r++) {
      const id = wall(c * W, r * H, c * W, (r + 1) * H, c % cols ? 'door' : 'window');
      if (c === 0) put({ type: 'dim', a: { x: 0, y: r * H, ref: { id, key: 'a' } }, b: { x: 0, y: (r + 1) * H, ref: { id, key: 'b' } }, offset: 600, mode: 'aligned' }, 'Dimensions');
    }
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = c * W, y = r * H;
      put({ type: 'room', name: `Room ${r}.${c}`, pts: [{ x, y }, { x: x + W, y }, { x: x + W, y: y + H }, { x, y: y + H }] }, 'Rooms');
      put({ type: 'text', x: x + 500, y: y + 2600, text: `Note ${r}-${c}`, size: 8 }, 'Notes');
      put({ type: 'rect', x: x + 300, y: y + 300, w: 900, h: 600 }, 'Furniture');
    }
  }
  return d;
}

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

export async function bench(cols = 16, rows = 12, frames = 40) {
  // Time everything the app does in its own frame callbacks, and drive frames ourselves.
  // A hidden page gets no frames: the app would wait for one for ever, and we'd time nothing.
  const real = window.requestAnimationFrame;
  const realFrame = () => new Promise<void>((ok, no) => {
    const t = setTimeout(() => no(new Error('The page is hidden, so nothing would be drawn. Show it and try again.')), 2000);
    real(() => { clearTimeout(t); ok(); });
  });
  await realFrame(); await realFrame();
  let queue: FrameRequestCallback[] = [];
  window.requestAnimationFrame = (f) => queue.push(f);
  /** Run what the app queued for the next frame; false if there was nothing. */
  const flush = () => { const q = queue; queue = []; q.forEach((f) => f(performance.now())); return q.length > 0; };
  const out: Record<string, string> = {};
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  canvas.setPointerCapture = () => {};
  const at = (type: string, x: number, y: number, extra: PointerEventInit = {}) => {
    const r = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent(type, { clientX: r.left + x, clientY: r.top + y, pointerId: 1, bubbles: true, cancelable: true, ...extra }));
  };
  const run = async (name: string, step: (i: number) => void, n = frames, after?: () => void) => {
    const t: number[] = [];
    let drawn = 0;
    const started = performance.now();
    // At least 10 frames for a fair median, but no more than about 3 s on something slow.
    for (let i = 0; i < n && (i < 10 || performance.now() - started < 3000); i++) {
      const t0 = performance.now();
      step(i);
      if (flush()) drawn++;
      after?.();
      t.push(performance.now() - t0);
      await nextFrame();
    }
    t.sort((a, b) => a - b);
    out[name] = `${t[t.length >> 1].toFixed(1)} / ${t[t.length - 1].toFixed(1)}${drawn < t.length ? ` (only ${drawn} of ${t.length} drawn)` : ''}`;
  };
  const heap = () => Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1e6);
  const r = canvas.getBoundingClientRect();
  const X = (i: number) => r.width * 0.3 + i * 3.1, Y = (i: number) => r.height * 0.4 + i * 1.7;
  const wheel = (i: number) => canvas.dispatchEvent(new WheelEvent('wheel', { clientX: r.left + 300, clientY: r.top + 300, deltaY: i % 2 ? 100 : -100, cancelable: true }));
  try {
    await setView3d('off');
    loadDoc(bigPlan(cols, rows), null, 'Bench');
    setTool('select'); zoomToFit(); flush();
    out.shapes = String(app.doc.shapes.length);
    await run('hover', (i) => at('pointermove', X(i), Y(i)));
    setTool('wall');
    await run('draw a wall (snapping)', (i) => at('pointermove', X(i), Y(i)));
    setTool('door');
    await run('place a door', (i) => at('pointermove', X(i), Y(i)));
    setTool('select');
    await run('zoom', wheel);
    zoomToFit(); flush();
    at('pointerdown', 200, 200, { button: 1 });
    await run('pan', (i) => at('pointermove', 200 + i, 200 + i));
    at('pointerup', 200, 200, { button: 1 });
    zoomToFit(); flush();
    const id = app.doc.shapes.find((s) => s.type === 'wall')!.id;
    select([id]); flush();
    await run('nudge a wall (an undo step)', () => moveSelection({ x: 10, y: 0 }));
    await run('undo', () => undo(), 20);
    // Dimensions and rooms lie over the walls: lock the other layers so the drag takes the wall.
    // Alt: no snapping, so every frame moves it.
    const wallLayer = app.doc.shapes.find((s) => s.id === id)!.layer;
    mutate(() => {
      for (const l of app.doc.layers) l.locked = l.id !== wallLayer;
      // Nor should its own doors and windows be in the way.
      app.doc.shapes = app.doc.shapes.filter((s) => s.type !== 'opening' || s.wall !== id);
    });
    const alt = { altKey: true };
    const drag = async (name: string) => {
      select([]); flush();
      const w = app.doc.shapes.find((s) => s.id === id)!; // undo may have replaced it
if (w.type !== 'wall') return;
      // Somewhere along it that isn't under a door or window.
      const clear = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]
        .map((k) => ({ x: w.a.x + (w.b.x - w.a.x) * k, y: w.a.y + (w.b.y - w.a.y) * k }))
        .find((p) => shapeAt(p)?.id === id) ?? w.a;
      const g = { x: clear.x * app.view.z + app.view.tx, y: clear.y * app.view.z + app.view.ty };
      const w0 = w.a.y;
      at('pointerdown', g.x, g.y);
      at('pointermove', g.x, g.y + 5, alt);
      await run(name, (i) => at('pointermove', g.x, g.y + 5 + i * 2, alt));
      const now = app.doc.shapes.find((s) => s.id === id)!;
      if (now.type === 'wall' && w0 === now.a.y) out[name] += ' (missed the wall!)';
      at('pointerup', g.x, g.y + 90, alt);
      flush();
    };
    await drag('drag a wall');
    const h0 = heap();
    select([id]); flush();
    for (let i = 0; i < 100; i++) { moveSelection({ x: 10, y: 0 }); flush(); }
    out['heap after 100 more steps (MB)'] = `${h0} -> ${heap()}`;
    const t0 = performance.now();
    await setView3d('split');
    out['open 3D'] = (performance.now() - t0).toFixed(0);
    flush();
    await new Promise((r) => setTimeout(r, 500)); // the panes settle at their new sizes
    zoomToFit(); flush();
    await run('hover, 3D open', (i) => at('pointermove', X(i) / 2, Y(i)));
    await run('select, 3D open', (i) => select([app.doc.shapes[i * 7].id]), 15);
    zoomToFit(); flush();
    await drag('drag a wall, 3D open');
    const c3 = document.querySelector<HTMLCanvasElement>('#view3d canvas')!;
    const gl = (c3.getContext('webgl2') ?? c3.getContext('webgl')) as WebGLRenderingContext;
    const px = new Uint8Array(4);
    await run('orbit 3D (drawn)', () => c3.dispatchEvent(new WheelEvent('wheel', { deltaY: 5, cancelable: true })), 20,
      () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)); // wait for the graphics card
  } finally {
    window.requestAnimationFrame = real;
    queue.forEach((f) => real(f));
    await realFrame(); // so the next run starts with nothing waiting
  }
  return out;
}
