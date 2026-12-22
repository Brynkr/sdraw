// The drawing canvas: painting (grid, document, overlays) and pointer/zoom input.

import { Pt, Box, add, mul, norm, sub } from './geom';
import { Shape, handles, dimGeometry, textBox, isEditable, levelBelow } from './model';
import { app, onRedraw, redraw, docBounds, viewChanged, docRev, selectedShapes } from './app';
import { renderDoc, drawShape, drawnBox, dimParts, openingParts, RenderOpts } from './render';
import { effectiveGrid, SnapResult } from './snap';
import { currentTool, Overlay, PEvent, editingId } from './tools';

const ACCENT = '#0a84ff';
/** Snapping to another shape's point, an intersection or a wall: magenta, like the guides. */
const SNAP = '#d63384';
const SNAP_TAG = '#c2255c';
const LABEL_TAG = '#26262a';
/** The top layer: selection, handles and previews. It also takes the pointer. */
let canvas: HTMLCanvasElement;
let ctx: CanvasRenderingContext2D;
/** Underneath: the grid and the drawing itself, repainted only when they look different. */
let paper: HTMLCanvasElement;
let pctx: CanvasRenderingContext2D;
let paperKey = '';
let W = 0, H = 0, dpr = 1;
let spaceDown = false;
let cursorListener: ((p: Pt | null) => void) | null = null;

export const setSpaceDown = (v: boolean) => {
  spaceDown = v;
  updateCursor();
};
export const onCursorMove = (f: (p: Pt | null) => void) => { cursorListener = f; };
let contextMenuHandler: ((e: PEvent, client: Pt) => void) | null = null;
/** What a right-click on the canvas does when no tool is busy (the context menu). */
export const onContextMenu = (f: (e: PEvent, client: Pt) => void) => { contextMenuHandler = f; };

export const toScreen = (p: Pt): Pt => ({ x: p.x * app.view.z + app.view.tx, y: p.y * app.view.z + app.view.ty });
export const toModel = (s: Pt): Pt => ({ x: (s.x - app.view.tx) / app.view.z, y: (s.y - app.view.ty) / app.view.z });

export function zoomAt(s: Pt, factor: number) {
  const v = app.view;
  const z = Math.min(50, Math.max(0.002, v.z * factor));
  v.tx = s.x - ((s.x - v.tx) * z) / v.z;
  v.ty = s.y - ((s.y - v.ty) * z) / v.z;
  v.z = z;
  viewChanged();
}
export const zoomBy = (factor: number) => zoomAt({ x: W / 2, y: H / 2 }, factor);

export function zoomToFit(onlySelected = false) {
  const b = docBounds(onlySelected) ?? (onlySelected ? null : { x0: 0, y0: 0, x1: 10000, y1: 7000 });
  if (!b || !W || !H) return;
  const pad = 48;
  const bw = Math.max(b.x1 - b.x0, 100), bh = Math.max(b.y1 - b.y0, 100);
  const z = Math.min((W - pad * 2) / bw, (H - pad * 2) / bh, 5);
  app.view.z = z;
  app.view.tx = W / 2 - ((b.x0 + b.x1) / 2) * z;
  app.view.ty = H / 2 - ((b.y0 + b.y1) / 2) * z;
  viewChanged();
}

/** Zoom so the drawing is shown at true paper size (1:scale) on a ~96 dpi screen. */
export function zoomActualSize() {
  zoomAt({ x: W / 2, y: H / 2 }, ((96 / 25.4) / app.doc.scale) / app.view.z);
}

function updateCursor() {
  if (!canvas) return;
  canvas.style.cursor = panning ? 'grabbing' : spaceDown || app.tool === 'pan' ? 'grab' : currentTool().cursor;
}

// ---------------------------------------------------------------- painting

function paint() {
  const v = app.view;
  const key = [docRev(), v.z, v.tx, v.ty, W, H, dpr, app.showGrid, app.doc.activeLevel, editingId, imagesLoaded].join(' ');
  if (key !== paperKey) {
    paperKey = key;
    paintPaper();
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const ov = makeOverlay();
  const selected = selectedShapes();
  for (const s of selected) ov.highlight(s, ACCENT);
  if (selected.length <= 4) {
    for (const s of selected) {
      if (!isEditable(app.doc, s)) continue;
      for (const h of handles(s, app.doc)) ov.handle(h.p);
    }
  }
  currentTool().draw(ov);
  updateCursor();
}

/** drawnBox() of every shape, worked out again when the drawing changes. */
let boxes: Box[] = [];
let boxesRev = -1;

function paintPaper() {
  const { z, tx, ty } = app.view;
  pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  pctx.fillStyle = '#ffffff';
  pctx.fillRect(0, 0, W, H);
  if (app.showGrid) drawGrid(pctx);
  if (boxesRev !== docRev()) {
    boxesRev = docRev();
    boxes = app.doc.shapes.map((s) => drawnBox(s, app.doc));
  }
  const a = toModel({ x: -2, y: -2 }), b = toModel({ x: W + 2, y: H + 2 });
  const opts: RenderOpts = {
    z: z * dpr, tx: tx * dpr, ty: ty * dpr, minPx: dpr, minText: 2 * dpr,
    within: { box: { x0: a.x, y0: a.y, x1: b.x, y1: b.y }, boxes },
  };
  if (editingId) opts.skip = new Set([editingId]);
  drawUnderlays(pctx);
  // The storey below shows faintly so the next floor can be lined up with it.
  const below = levelBelow(app.doc);
  if (below) {
    pctx.save();
    pctx.globalAlpha = 0.22;
    renderDoc(pctx, app.doc, { ...opts, level: below.id });
    pctx.restore();
  }
  renderDoc(pctx, app.doc, opts);
}

const underlayImages = new Map<string, HTMLImageElement>();
/** Counts images as they finish loading, so the paper is repainted with them. */
let imagesLoaded = 0;

/** Tracing images for the active storey, under everything else (screen only, never exported). */
function drawUnderlays(ctx: CanvasRenderingContext2D) {
  // Let go of images that are no longer in the drawing (they can be many megabytes each).
  for (const id of underlayImages.keys()) if (!app.doc.underlays.some((u) => u.id === id)) underlayImages.delete(id);
  for (const u of app.doc.underlays) {
    if (u.level !== app.doc.activeLevel || !u.visible) continue;
    let img = underlayImages.get(u.id);
    if (!img || img.src !== u.dataUrl) {
      img = new Image();
      img.onload = () => { imagesLoaded++; redraw(); };
      img.src = u.dataUrl;
      underlayImages.set(u.id, img);
    }
    if (!img.complete || !img.naturalWidth) continue;
    ctx.save();
    ctx.setTransform(app.view.z * dpr, 0, 0, app.view.z * dpr, app.view.tx * dpr, app.view.ty * dpr);
    ctx.translate(u.x, u.y);
    ctx.rotate((u.rotation * Math.PI) / 180);
    ctx.globalAlpha = u.opacity;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, u.pixelWidth * u.mmPerPixel, u.pixelHeight * u.mmPerPixel);
    ctx.restore();
  }
}

function drawGrid(ctx: CanvasRenderingContext2D) {
  const { z, tx, ty } = app.view;
  const g = effectiveGrid(z);
  const majorEvery = app.doc.gridMajor > 1 ? app.doc.gridMajor : 10;
  const x0 = Math.floor(-tx / z / g), x1 = Math.ceil((W - tx) / z / g);
  const y0 = Math.floor(-ty / z / g), y1 = Math.ceil((H - ty) / z / g);
  const isMajor = (i: number) => Math.round((i * g) / app.doc.grid) % majorEvery === 0 && g < app.doc.grid * majorEvery;
  ctx.lineWidth = 1;
  // Minor lines fade out as they get close together, so a zoomed-out grid stays quiet.
  const px = g * z;
  const minorAlpha = Math.max(0.35, Math.min(1, (px - 6) / 14));
  for (const major of [false, true]) {
    ctx.strokeStyle = major ? '#dde3ea' : `rgba(226, 231, 237, ${minorAlpha})`;
    ctx.beginPath();
    for (let i = x0; i <= x1; i++) {
      if (isMajor(i) !== major) continue;
      const x = Math.round(i * g * z + tx) + 0.5;
      ctx.moveTo(x, 0); ctx.lineTo(x, H);
    }
    for (let i = y0; i <= y1; i++) {
      if (isMajor(i) !== major) continue;
      const y = Math.round(i * g * z + ty) + 0.5;
      ctx.moveTo(0, y); ctx.lineTo(W, y);
    }
    ctx.stroke();
  }
  // Origin cross.
  ctx.strokeStyle = '#c3ccd6';
  ctx.beginPath();
  ctx.moveTo(tx - 8, ty + 0.5); ctx.lineTo(tx + 8, ty + 0.5);
  ctx.moveTo(tx + 0.5, ty - 8); ctx.lineTo(tx + 0.5, ty + 8);
  ctx.stroke();
}

function makeOverlay(): Overlay {
  const S = toScreen;
  const o: Overlay = {
    z: app.view.z,
    shape(s: Shape, gap = false) {
      ctx.save();
      ctx.globalAlpha = gap ? 1 : 0.75;
      ctx.setTransform(app.view.z * dpr, 0, 0, app.view.z * dpr, app.view.tx * dpr, app.view.ty * dpr);
      drawShape(ctx, app.doc, s, { z: app.view.z * dpr, tx: 0, ty: 0, minPx: dpr, previewGap: gap });
      ctx.restore();
    },
    line(a, b, color, dash = [], w = 1) {
      const p = S(a), q = S(b);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
      ctx.restore();
    },
    marker(r: SnapResult) {
      for (const [a, b] of r.guides) o.line(a, b, 'rgba(214,51,132,0.65)', [3, 4]);
      const p = S(r.p);
      ctx.save();
      ctx.strokeStyle = r.ref || r.kind === 'intersection' || r.kind === 'on' ? SNAP : ACCENT;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const k = 5;
      switch (r.kind) {
        case 'end': case 'corner': case 'origin':
          ctx.rect(p.x - k, p.y - k, 2 * k, 2 * k); break;
        case 'mid':
          ctx.moveTo(p.x, p.y - k - 1); ctx.lineTo(p.x + k + 1, p.y + k); ctx.lineTo(p.x - k - 1, p.y + k); ctx.closePath(); break;
        case 'center':
          ctx.arc(p.x, p.y, k, 0, Math.PI * 2); break;
        case 'quad':
          ctx.moveTo(p.x, p.y - k - 1); ctx.lineTo(p.x + k + 1, p.y); ctx.lineTo(p.x, p.y + k + 1); ctx.lineTo(p.x - k - 1, p.y); ctx.closePath(); break;
        case 'intersection':
          ctx.moveTo(p.x - k, p.y - k); ctx.lineTo(p.x + k, p.y + k); ctx.moveTo(p.x + k, p.y - k); ctx.lineTo(p.x - k, p.y + k); break;
        case 'on': // an hourglass: on a line
          ctx.moveTo(p.x - k, p.y - k); ctx.lineTo(p.x + k, p.y - k); ctx.lineTo(p.x - k, p.y + k); ctx.lineTo(p.x + k, p.y + k); ctx.closePath(); break;
        default:
          ctx.moveTo(p.x - 4, p.y); ctx.lineTo(p.x + 4, p.y); ctx.moveTo(p.x, p.y - 4); ctx.lineTo(p.x, p.y + 4);
      }
      if (r.kind !== 'intersection' && r.kind !== 'grid' && r.kind !== 'none' && r.kind !== 'angle' && r.kind !== 'align') ctx.fill();
      ctx.stroke();
      ctx.restore();
      if (r.label) tag(p.x + 10, p.y - 28, r.label, SNAP_TAG);
    },
    label(at, text) {
      const p = S(at);
      tag(p.x + 14, p.y + 14, text, LABEL_TAG);
    },
    box(a, b, crossing) {
      const p = S(a), q = S(b);
      ctx.save();
      ctx.fillStyle = crossing ? 'rgba(48,180,90,0.08)' : 'rgba(10,132,255,0.08)';
      ctx.strokeStyle = crossing ? '#30b45a' : ACCENT;
      ctx.setLineDash(crossing ? [5, 4] : []);
      ctx.fillRect(p.x, p.y, q.x - p.x, q.y - p.y);
      ctx.strokeRect(p.x + 0.5, p.y + 0.5, q.x - p.x, q.y - p.y);
      ctx.restore();
    },
    handle(at, active = false) {
      const p = S(at);
      const x = Math.round(p.x) - 3.5, y = Math.round(p.y) - 3.5;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, .25)';
      ctx.shadowBlur = 2;
      ctx.fillStyle = active ? ACCENT : '#fff';
      ctx.fillRect(x, y, 7, 7);
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.25;
      ctx.strokeRect(x, y, 7, 7);
      ctx.restore();
    },
    highlight(s, color) {
      ctx.save();
      ctx.beginPath();
      outline(s);
      ctx.lineJoin = 'round';
      if (color === ACCENT) {
        // A soft halo under the line keeps the selection visible on dark, thick walls.
        ctx.strokeStyle = 'rgba(10, 132, 255, .2)';
        ctx.lineWidth = 5;
        ctx.stroke();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    },
  };
  return o;
}

/** Trace a shape's outline in screen space (for selection/hover highlight). */
function outline(s: Shape) {
  const S = toScreen;
  const seg = (a: Pt, b: Pt) => { const p = S(a), q = S(b); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); };
  switch (s.type) {
    case 'line': seg(s.a, s.b); break;
    case 'wall': {
      const d = norm(sub(s.b, s.a));
      const n = mul({ x: -d.y, y: d.x }, s.thickness / 2);
      const e = mul(d, s.thickness / 2);
      const c = [add(sub(s.a, e), n), add(add(s.b, e), n), sub(add(s.b, e), n), sub(sub(s.a, e), n)].map(S);
      ctx.moveTo(c[0].x, c[0].y);
      for (const p of c.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.closePath();
      break;
    }
    case 'rect': { const p = S({ x: s.x, y: s.y }); ctx.rect(p.x, p.y, s.w * app.view.z, s.h * app.view.z); break; }
    case 'ellipse': {
      const c = S({ x: s.cx, y: s.cy });
      ctx.ellipse(c.x, c.y, Math.max(s.rx * app.view.z, 0.5), Math.max(s.ry * app.view.z, 0.5), 0, 0, Math.PI * 2);
      break;
    }
    case 'room':
    case 'boundary':
    case 'poly': {
      if (!s.pts.length) break;
      const p0 = S(s.pts[0]);
      ctx.moveTo(p0.x, p0.y);
      for (const q of s.pts.slice(1)) { const p = S(q); ctx.lineTo(p.x, p.y); }
      if (s.type !== 'poly' || s.closed) ctx.closePath();
      break;
    }
    case 'text': {
      const b = textBox(s, app.doc);
      const p = S({ x: b.x0, y: b.y0 }), q = S({ x: b.x1, y: b.y1 });
      ctx.rect(p.x - 2, p.y - 2, q.x - p.x + 4, q.y - p.y + 4);
      break;
    }
    case 'opening': {
      const p = openingParts(app.doc, s);
      if (!p) break;
      const g = p.gap.map(S);
      ctx.moveTo(g[0].x, g[0].y);
      for (const q of g.slice(1)) ctx.lineTo(q.x, q.y);
      ctx.closePath();
      for (const a of p.arcs) {
        const c = S({ x: a.cx, y: a.cy });
        const t = S({ x: a.x0, y: a.y0 });
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(t.x, t.y);
        ctx.arc(c.x, c.y, a.r * app.view.z, a.a0, a.a1, a.ccw);
        ctx.closePath();
      }
      break;
    }
    case 'dim': {
      for (const [x0, y0, x1, y1] of dimParts(app.doc, s).lines) seg({ x: x0, y: y0 }, { x: x1, y: y1 });
      const g = dimGeometry(app.doc, s);
      seg(g.a2, g.b2);
      break;
    }
  }
}

/** A small rounded label (lengths, angles, snap names) near the cursor, kept on screen. */
function tag(x: number, y: number, text: string, bg: string) {
  ctx.save();
  ctx.font = '500 11.5px system-ui, -apple-system, "Segoe UI", sans-serif';
  const w = Math.ceil(ctx.measureText(text).width) + 14, hgt = 21;
  const px = Math.round(Math.max(4, Math.min(x, W - w - 4))), py = Math.round(Math.max(4, Math.min(y, H - hgt - 4)));
  ctx.shadowColor = 'rgba(0, 0, 0, .18)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = bg;
  ctx.globalAlpha = 0.94;
  ctx.beginPath();
  ctx.roundRect(px, py, w, hgt, 5);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, px + 7, py + hgt / 2 + 0.5);
  ctx.restore();
}

// ---------------------------------------------------------------- input

let panning: { s: Pt; tx: number; ty: number } | null = null;
let lastDown = { t: 0, s: { x: 0, y: 0 }, clicks: 0 };

function pevent(e: PointerEvent | MouseEvent, clicks = 1): PEvent {
  const r = canvas.getBoundingClientRect();
  const s = { x: e.clientX - r.left, y: e.clientY - r.top };
  return { s, p: toModel(s), shift: e.shiftKey, alt: e.altKey, button: e.button, clicks };
}

/** Rough guess whether a wheel event came from a mouse wheel (zoom) rather than a trackpad (pan). */
function looksLikeMouseWheel(e: WheelEvent) {
  if (e.deltaMode !== 0) return true;
  return e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Math.abs(e.deltaY) % 1 === 0;
}

export function initCanvas() {
  canvas = document.getElementById('canvas') as HTMLCanvasElement;
  ctx = canvas.getContext('2d')!;
  paper = document.getElementById('paper') as HTMLCanvasElement;
  pctx = paper.getContext('2d', { alpha: false })!;
  const stage = document.getElementById('stage')!;

  const resize = () => {
    const r = stage.getBoundingClientRect();
    const firstSize = !W;
    // Keep the middle of the view where it was (e.g. when the 3D view opens beside the plan).
    if (W && r.width) {
      app.view.tx += (r.width - W) / 2;
      app.view.ty += (r.height - H) / 2;
    }
    W = r.width; H = r.height; dpr = window.devicePixelRatio || 1;
    for (const c of [paper, canvas]) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      c.style.width = `${W}px`;
      c.style.height = `${H}px`;
    }
    if (firstSize && W) zoomToFit();
    // Resizing wiped both. Paint now: by the next frame the user would have seen a black plan.
    paperKey = '';
    paint();
  };
  new ResizeObserver(resize).observe(stage);
  // Moving a window between monitors with different scaling changes devicePixelRatio.
  const watchDpr = () => {
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => { resize(); watchDpr(); }, { once: true });
  };
  watchDpr();
  onRedraw(paint);

  canvas.addEventListener('pointerdown', (e) => {
    // Stops the browser's own mousedown focus handling, which would steal focus
    // back from the in-place text editor a tool may open below.
    e.preventDefault();
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    const ev = pevent(e);
    if (e.button === 1 || (e.button === 0 && (spaceDown || app.tool === 'pan'))) {
      e.preventDefault();
      panning = { s: ev.s, tx: app.view.tx, ty: app.view.ty };
      updateCursor();
      return;
    }
    const now = performance.now();
    const again = now - lastDown.t < 450 && Math.hypot(ev.s.x - lastDown.s.x, ev.s.y - lastDown.s.y) < 6;
    lastDown = { t: now, s: ev.s, clicks: again ? lastDown.clicks + 1 : 1 };
    ev.clicks = lastDown.clicks;
    currentTool().down(ev);
    redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    const ev = pevent(e);
    cursorListener?.(ev.p);
    if (panning) {
      app.view.tx = panning.tx + ev.s.x - panning.s.x;
      app.view.ty = panning.ty + ev.s.y - panning.s.y;
      redraw();
      return;
    }
    currentTool().move(ev);
  });
  const end = (e: PointerEvent) => {
    if (panning) {
      panning = null;
      updateCursor();
      redraw();
      return;
    }
    currentTool().up(pevent(e));
    redraw();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => cursorListener?.(null));
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (panning) return;
    // Right-click finishes (or drops) what a tool is drawing; otherwise it opens the menu.
    if (currentTool().rightClick?.()) { redraw(); return; }
    contextMenuHandler?.(pevent(e), { x: e.clientX, y: e.clientY });
  });
  canvas.addEventListener('auxclick', (e) => e.preventDefault());

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const ev = pevent(e);
    if (e.ctrlKey || e.metaKey || looksLikeMouseWheel(e)) {
      // Pinch gestures arrive as ctrl+wheel with small deltas; mouse wheels with large ones.
      const dy = Math.max(-60, Math.min(60, e.deltaMode === 1 ? e.deltaY * 20 : e.deltaY));
      zoomAt(ev.s, Math.exp(-dy * (e.ctrlKey && !looksLikeMouseWheel(e) ? 0.012 : 0.004)));
    } else {
      app.view.tx -= e.deltaX;
      app.view.ty -= e.deltaY;
      redraw();
    }
    currentTool().move(pevent(e));
  }, { passive: false });
}
