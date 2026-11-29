import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './editor.css';
import { useStore } from '../core/store';
import type { ID, Level, Underlay, Vec2, Wall } from '../core/model';
import {
  bboxOfLevel, bboxOfProject, dist, polygonArea, polygonCentroid, projectPointOnWall, snapToGrid, wallLength,
} from '../core/geometry';
import type { BBox } from '../core/geometry';
import { DEFAULT_WALL_THICKNESS } from '../core/defaults';
import {
  type View, clampK, fitView, formatMetres, gridLevels, panBy, scaleBar, toPlan, toScreen, zoomAt,
} from './viewport';
import { type SnapResult, resolveSnap } from './snap';
import { pointsAttr, wallOutline } from './outline';
import { clampOffset, hitTest, hitWallHandle, placeOpening } from './hit';
import { calibrateUnderlay, parseDistance } from './calibration';
import { OpeningSymbol, PlanLayer } from './PlanLayer';
import UnderlayPanel from './UnderlayPanel';
import { BoundaryLayer } from './BoundaryLayer';
import { hitBoundaryPoint, hitBoundarySide, orthoPoint } from './boundary';

const RULER = 18;
const ACCENT = '#2f6fed';

type Drag =
  | { type: 'pan'; x: number; y: number }
  | { type: 'wall'; id: ID; origStart: Vec2; down: Vec2; sx: number; sy: number; started: boolean }
  | { type: 'endpoint'; id: ID; which: 'start' | 'end'; other: Vec2; walls: Wall[]; sx: number; sy: number; started: boolean }
  | { type: 'opening'; id: ID; sx: number; sy: number; started: boolean }
  | { type: 'corner'; index: number; sx: number; sy: number; started: boolean }
  | { type: 'underlay'; id: ID; orig: Vec2; down: Vec2; sx: number; sy: number; started: boolean };

function pointsBBox(pts: Vec2[]): BBox {
  return {
    min: { x: Math.min(...pts.map((p) => p.x)), y: Math.min(...pts.map((p) => p.y)) },
    max: { x: Math.max(...pts.map((p) => p.x)), y: Math.max(...pts.map((p) => p.y)) },
  };
}

function underlayCorners(u: Underlay): Vec2[] {
  const w = u.pixelWidth * u.metersPerPixel, h = u.pixelHeight * u.metersPerPixel;
  const a = (u.rotationDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => ({ x: u.position.x + x * c - y * s, y: u.position.y + x * s + y * c }));
}
function underlayBBox(us: Underlay[]): BBox | null {
  const pts = us.flatMap(underlayCorners);
  if (!pts.length) return null;
  return {
    min: { x: Math.min(...pts.map((p) => p.x)), y: Math.min(...pts.map((p) => p.y)) },
    max: { x: Math.max(...pts.map((p) => p.x)), y: Math.max(...pts.map((p) => p.y)) },
  };
}
function mergeBBox(a: BBox | null, b: BBox | null): BBox | null {
  if (!a || !b) return a ?? b;
  return { min: { x: Math.min(a.min.x, b.min.x), y: Math.min(a.min.y, b.min.y) }, max: { x: Math.max(a.max.x, b.max.x), y: Math.max(a.max.y, b.max.y) } };
}

export default function PlanEditor2D() {
  const project = useStore((s) => s.doc.project);
  const activeTool = useStore((s) => s.ui.activeTool);
  const selection = useStore((s) => s.ui.selection);
  const activeLevelId = useStore((s) => s.ui.activeLevelId);
  const snapEnabled = useStore((s) => s.ui.snapEnabled);
  const calId = useStore((s) => s.ui.calibrationUnderlayId);

  const level: Level | undefined = project.levels.find((l) => l.id === activeLevelId) ?? project.levels[0];
  const levelIdx = level ? project.levels.indexOf(level) : -1;
  const below = levelIdx > 0 ? project.levels[levelIdx - 1] : undefined;
  const calUnderlay = calId ? project.underlays.find((u) => u.id === calId) : undefined;
  const tool = activeTool === 'calibrate' && !calUnderlay ? 'select' : activeTool;

  const levelUnderlays = useMemo(() => {
    const list = project.underlays.filter((u) => u.levelId === level?.id);
    return list.map((u) => (u.id === calId && !u.visible ? { ...u, visible: true } : u));
  }, [project.underlays, level?.id, calId]);

  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setViewState] = useState<View>({ ox: -1, oy: -1, k: 50 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const setView = useCallback((v: View) => { viewRef.current = v; setViewState(v); }, []);

  const [hover, setHover] = useState<{ raw: Vec2; snap: SnapResult } | null>(null);
  const [chain, setChain] = useState<Vec2[]>([]);
  const [roomPts, setRoomPts] = useState<Vec2[]>([]);
  const [calPts, setCalPts] = useState<Vec2[]>([]);
  const [cornerPts, setCornerPts] = useState<Vec2[]>([]);
  const site = project.site;
  const [calText, setCalText] = useState('');
  const [hint, setHint] = useState<{ text: string; warn: boolean } | null>(null);
  const [moveId, setMoveId] = useState<ID | null>(null);
  const [panning, setPanning] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);

  const dragRef = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const hoverFlag = useRef(false);
  const spaceRef = useRef(false);
  const hintTimer = useRef<number | undefined>(undefined);

  const showHint = useCallback((text: string, warn = true) => {
    setHint({ text, warn });
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), 1800);
  }, []);
  useEffect(() => () => window.clearTimeout(hintTimer.current), []);

  /* ---------- size ---------- */
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ---------- fit ---------- */
  const contentBBox = useCallback((): BBox | null => {
    const lb = level ? bboxOfLevel(level) : null;
    const ub = underlayBBox(levelUnderlays.filter((u) => u.visible));
    const sb = project.site ? pointsBBox(project.site.boundary) : null;
    return mergeBBox(mergeBBox(lb, ub), sb) ?? bboxOfProject(project);
  }, [level, levelUnderlays, project]);
  const fit = useCallback(() => setView(fitView(contentBBox(), size.w, size.h)), [contentBBox, size.w, size.h, setView]);
  const latest = useRef({ fit, contentBBox });
  latest.current = { fit, contentBBox };

  const projectKey = project.meta.createdAt + '|' + (project.levels[0]?.id ?? '');
  const fitKey = useRef<string | null>(null);
  useEffect(() => {
    if (size.w <= 0 || size.h <= 0) return;
    if (fitKey.current !== projectKey) { fitKey.current = projectKey; latest.current.fit(); }
  }, [projectKey, size.w, size.h]);

  // when calibration starts, bring the underlay into view
  useEffect(() => {
    const onFit = () => latest.current.fit();
    window.addEventListener('hr:fit-plan', onFit);
    return () => window.removeEventListener('hr:fit-plan', onFit);
  }, []);

  useEffect(() => {
    if (!calUnderlay || size.w <= 0) return;
    if (calUnderlay.levelId !== useStore.getState().ui.activeLevelId) useStore.getState().setActiveLevel(calUnderlay.levelId);
    setView(fitView(underlayBBox([calUnderlay]), size.w, size.h));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calId]);

  /* ---------- reset local state on tool / level change ---------- */
  useEffect(() => {
    setChain([]); setRoomPts([]); setCalPts([]); setCalText(''); setCornerPts([]);
  }, [tool, level?.id, calId]);
  useEffect(() => { if (tool === 'wall' || tool === 'room' || tool === 'boundary' || tool === 'calibrate') setMoveId(null); }, [tool]);

  /* ---------- wheel zoom ---------- */
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const dy = Math.max(-300, Math.min(300, e.deltaY));
      setView(zoomAt(viewRef.current, e.clientX - r.left, e.clientY - r.top, Math.exp(-dy * 0.0015)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setView]);

  /* ---------- helpers ---------- */
  const evPlan = (e: { clientX: number; clientY: number }): { raw: Vec2; sx: number; sy: number } => {
    const r = svgRef.current!.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    return { raw: toPlan(viewRef.current, sx, sy), sx, sy };
  };

  const computeSnap = (raw: Vec2, shift: boolean): SnapResult => {
    const walls = level?.walls ?? [];
    const scale = viewRef.current.k;
    if (tool === 'wall') {
      return resolveSnap(raw, { walls, scale, enabled: snapEnabled, origin: chain.length ? chain[chain.length - 1] : null, ortho: shift && chain.length > 0 });
    }
    if (tool === 'room') {
      return resolveSnap(raw, { walls, scale, enabled: snapEnabled, extraPoints: roomPts });
    }
    if (tool === 'boundary') {
      let p = snapEnabled ? snapToGrid(raw) : raw;
      if (shift && cornerPts.length) p = orthoPoint(cornerPts[cornerPts.length - 1], p);
      return { point: p, kind: snapEnabled ? 'grid' : 'none' };
    }
    return { point: raw, kind: 'none' };
  };

  /** Split any wall whose interior contains pt so T-junctions get joined. */
  const splitWallsAt = (pt: Vec2, exceptId?: ID) => {
    const st = useStore.getState();
    const lv = st.doc.project.levels.find((l) => l.id === st.ui.activeLevelId);
    if (!lv) return;
    for (const w of lv.walls) {
      if (w.id === exceptId) continue;
      const pr = projectPointOnWall(pt, w);
      const len = wallLength(w);
      if (pr.distance < 0.005 && pr.offset > 0.05 && pr.offset < len - 0.05) { st.splitWall(w.id, pr.offset); return; }
    }
  };

  /* ---------- keyboard (editor-local) ---------- */
  const keyCtx = useRef({ tool, chain, roomPts, cornerPts, moveId });
  keyCtx.current = { tool, chain, roomPts, cornerPts, moveId };
  const finishBoundaryRef = useRef<() => void>(() => {});
  finishBoundaryRef.current = () => {
    if (cornerPts.length < 3) return;
    const st = useStore.getState();
    st.addBoundary(cornerPts);
    st.setTool('select');
    setCornerPts([]);
  };
  const finishRoomRef = useRef<() => void>(() => {});
  finishRoomRef.current = () => {
    if (roomPts.length < 3) return;
    const st = useStore.getState();
    const lv = st.doc.project.levels.find((l) => l.id === st.ui.activeLevelId);
    const id = st.addRoom({ polygon: roomPts, name: `Room ${(lv?.rooms.length ?? 0) + 1}` });
    st.select('room', id);
    setRoomPts([]);
  };
  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
    };
    const active = () => hoverFlag.current || !!rootRef.current?.contains(document.activeElement);
    const down = (e: KeyboardEvent) => {
      if (!active() || isTyping(e.target) || useStore.getState().ui.walkMode) return;
      const c = keyCtx.current;
      if (e.code === 'Space') { e.preventDefault(); spaceRef.current = true; setSpaceDown(true); return; }
      if (e.key === 'Escape') {
        const st = useStore.getState();
        if (c.tool === 'wall' && c.chain.length) setChain([]);
        else if (c.tool === 'room' && c.roomPts.length) setRoomPts([]);
        else if (c.tool === 'boundary' && c.cornerPts.length) setCornerPts([]);
        else if (c.tool === 'calibrate') { setCalPts([]); setCalText(''); st.startCalibration(null); }
        else if (c.moveId) setMoveId(null);
        else st.clearSelection();
      } else if (e.key === 'Enter' && c.tool === 'room') {
        finishRoomRef.current();
      } else if (e.key === 'Enter' && c.tool === 'boundary') {
        finishBoundaryRef.current();
      }
    };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') { spaceRef.current = false; setSpaceDown(false); } };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  /* ---------- pointer handling ---------- */
  const onPointerDown = (e: React.PointerEvent) => {
    suppressClick.current = false;
    rootRef.current?.focus({ preventScroll: true });
    const { raw, sx, sy } = evPlan(e);
    const svg = svgRef.current!;
    if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
      e.preventDefault();
      dragRef.current = { type: 'pan', x: e.clientX, y: e.clientY };
      svg.setPointerCapture(e.pointerId);
      setPanning(true);
      return;
    }
    if (e.button !== 0 || !level) return;
    const k = viewRef.current.k;
    if (moveId) {
      const u = project.underlays.find((x) => x.id === moveId);
      if (u) {
        dragRef.current = { type: 'underlay', id: u.id, orig: u.position, down: raw, sx, sy, started: false };
        svg.setPointerCapture(e.pointerId);
      }
      return;
    }
    if (tool !== 'select') return;
    const st = useStore.getState();
    const sel = st.ui.selection;
    if (sel.kind === 'wall') {
      const w = level.walls.find((x) => x.id === sel.id);
      const which = w ? hitWallHandle(raw, w, 9 / k) : null;
      if (w && which) {
        const orig = w[which];
        dragRef.current = {
          type: 'endpoint', id: w.id, which, other: which === 'start' ? w.end : w.start, sx, sy, started: false,
          walls: level.walls.filter((x) => dist(x.start, orig) > 0.011 && dist(x.end, orig) > 0.011),
        };
        svg.setPointerCapture(e.pointerId);
        return;
      }
    }
    // boundary corners are draggable while one of its sides is selected
    if (site && sel.kind === 'boundary') {
      const index = hitBoundaryPoint(site.boundary, raw, 9 / k);
      if (index !== null) {
        dragRef.current = { type: 'corner', index, sx, sy, started: false };
        svg.setPointerCapture(e.pointerId);
        return;
      }
    }
    const hit = hitTest(level, raw, 6 / k);
    if (!hit) {
      const side = site ? hitBoundarySide(site.boundary, raw, 7 / k) : null;
      if (side !== null) st.select('boundary', String(side)); else st.clearSelection();
      return;
    }
    st.select(hit.kind, hit.id);
    if (hit.kind === 'wall') {
      const w = level.walls.find((x) => x.id === hit.id)!;
      dragRef.current = { type: 'wall', id: w.id, origStart: w.start, down: raw, sx, sy, started: false };
      svg.setPointerCapture(e.pointerId);
    } else if (hit.kind === 'opening') {
      dragRef.current = { type: 'opening', id: hit.id, sx, sy, started: false };
      svg.setPointerCapture(e.pointerId);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const { raw, sx, sy } = evPlan(e);
    const d = dragRef.current;
    const st = useStore.getState();
    if (d?.type === 'pan') {
      suppressClick.current = true;
      setView(panBy(viewRef.current, e.clientX - d.x, e.clientY - d.y));
      d.x = e.clientX; d.y = e.clientY;
      return;
    }
    if (d && !d.started) {
      if (Math.hypot(sx - d.sx, sy - d.sy) < 4) return;
      d.started = true;
      st.beginTransaction();
    }
    if (d && d.started) {
      suppressClick.current = true;
      const lv = st.doc.project.levels.find((l) => l.id === st.ui.activeLevelId);
      if (d.type === 'wall') {
        const w = lv?.walls.find((x) => x.id === d.id);
        if (w) {
          let target = { x: d.origStart.x + raw.x - d.down.x, y: d.origStart.y + raw.y - d.down.y };
          if (st.ui.snapEnabled) target = snapToGrid(target);
          const delta = { x: target.x - w.start.x, y: target.y - w.start.y };
          if (Math.abs(delta.x) > 1e-9 || Math.abs(delta.y) > 1e-9) st.moveWall(d.id, delta);
        }
      } else if (d.type === 'endpoint') {
        const s = resolveSnap(raw, { walls: d.walls, scale: viewRef.current.k, enabled: st.ui.snapEnabled, origin: d.other, ortho: e.shiftKey });
        st.moveWallEndpoint(d.id, d.which, s.point);
        setHover({ raw, snap: s });
      } else if (d.type === 'opening') {
        const o = lv?.openings.find((x) => x.id === d.id);
        const w = o && lv?.walls.find((x) => x.id === o.wallId);
        if (o && w) {
          let off = projectPointOnWall(raw, w).offset;
          if (st.ui.snapEnabled) off = Math.round(off / 0.05) * 0.05;
          off = clampOffset(off, o.width, wallLength(w));
          if (Math.abs(off - o.offset) > 1e-9) st.updateOpening(d.id, { offset: off });
        }
      } else if (d.type === 'corner') {
        st.moveBoundaryPoint(d.index, st.ui.snapEnabled ? snapToGrid(raw) : raw);
      } else if (d.type === 'underlay') {
        st.updateUnderlay(d.id, { position: { x: d.orig.x + raw.x - d.down.x, y: d.orig.y + raw.y - d.down.y } });
      }
      st.setCursor(raw);
      return;
    }
    const snap = computeSnap(raw, e.shiftKey);
    setHover({ raw, snap });
    st.setCursor(snap.point);
  };

  const endDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    try { svgRef.current?.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (d.type === 'pan') setPanning(false);
    else if (d.started) useStore.getState().commitTransaction();
  };

  const onPointerLeave = () => {
    hoverFlag.current = false;
    setHover(null);
    useStore.getState().setCursor(null);
  };

  const onClick = (e: React.MouseEvent) => {
    if (suppressClick.current || e.button !== 0 || !level) return;
    const { raw } = evPlan(e);
    const st = useStore.getState();
    if (tool === 'wall') {
      const sn = computeSnap(raw, e.shiftKey).point;
      if (!chain.length) { setChain([sn]); return; }
      const last = chain[chain.length - 1];
      if (dist(sn, last) < 0.005) { if (e.detail >= 2) setChain([]); return; }
      st.beginTransaction();
      const id = st.addWall({ start: last, end: sn, thickness: DEFAULT_WALL_THICKNESS });
      if (snapEnabled) { splitWallsAt(last, id); splitWallsAt(sn, id); }
      st.commitTransaction();
      const closing = chain.length >= 3 && dist(sn, chain[0]) < 0.01;
      if (closing || e.detail >= 2) setChain([]);
      else setChain([...chain, sn]);
    } else if (tool === 'room') {
      const sn = computeSnap(raw, false).point;
      const first = roomPts[0];
      if (roomPts.length >= 3 && first && dist(sn, first) * viewRef.current.k <= 12) { finishRoomRef.current(); return; }
      if (roomPts.length && dist(sn, roomPts[roomPts.length - 1]) < 0.005) return;
      setRoomPts([...roomPts, sn]);
    } else if (tool === 'boundary') {
      const sn = computeSnap(raw, e.shiftKey).point;
      const first = cornerPts[0];
      if (cornerPts.length >= 3 && first && dist(sn, first) * viewRef.current.k <= 12) { finishBoundaryRef.current(); return; }
      if (cornerPts.length && dist(sn, cornerPts[cornerPts.length - 1]) < 0.005) return;
      setCornerPts([...cornerPts, sn]);
    } else if (tool === 'door' || tool === 'window') {
      const p = placeOpening(level, raw, tool, 12 / viewRef.current.k);
      if (!p) return;
      if (!p.fits) { showHint(`A ${tool} doesn't fit there`); return; }
      const id = st.addOpening({ wallId: p.wallId, kind: tool, offset: p.offset });
      if (id) st.select('opening', id); else showHint(`A ${tool} doesn't fit there`);
    } else if (tool === 'calibrate' && calUnderlay) {
      if (calPts.length === 0) setCalPts([raw]);
      else if (calPts.length === 1) setCalPts([calPts[0], raw]);
    }
  };

  const submitCalibration = () => {
    if (!calUnderlay || calPts.length < 2) return;
    const real = parseDistance(calText);
    if (real == null) { showHint('Enter a valid distance, e.g. 3.2 or 3200mm'); return; }
    const r = calibrateUnderlay(calUnderlay, calPts[0], calPts[1], real);
    if (!r) { showHint('Pick two different points'); setCalPts([]); return; }
    const st = useStore.getState();
    st.updateUnderlay(calUnderlay.id, r);
    st.startCalibration(null);
    setCalPts([]); setCalText('');
  };

  /* ---------- render ---------- */
  const { w, h } = size;
  const gl = gridLevels(view.k);
  const gridPath = useMemo(() => {
    if (w <= 0 || h <= 0) return { minor: '', major: '' };
    const build = (step: number) => {
      const x0 = view.ox, x1 = view.ox + w / view.k, y0 = view.oy, y1 = view.oy + h / view.k;
      const i0 = Math.ceil(x0 / step), i1 = Math.floor(x1 / step);
      const j0 = Math.ceil(y0 / step), j1 = Math.floor(y1 / step);
      if (i1 - i0 > 600 || j1 - j0 > 600) return '';
      let d = '';
      for (let i = i0; i <= i1; i++) { const x = Math.round((i * step - view.ox) * view.k) + 0.5; d += `M${x} 0V${h}`; }
      for (let j = j0; j <= j1; j++) { const y = Math.round((j * step - view.oy) * view.k) + 0.5; d += `M0 ${y}H${w}`; }
      return d;
    };
    return { minor: gl.minor ? build(gl.minor) : '', major: build(gl.major) };
  }, [view, w, h, gl.major, gl.minor]);

  const rulerTicks = useMemo(() => {
    const xs: { p: number; v: number }[] = [], ys: { p: number; v: number }[] = [];
    if (w <= 0 || h <= 0) return { xs, ys };
    const step = gl.major * (gl.major * view.k < 40 ? 5 : 1);
    for (let i = Math.ceil(view.ox / step), n = 0; i * step <= view.ox + w / view.k && n < 300; i++, n++) xs.push({ p: (i * step - view.ox) * view.k, v: i * step });
    for (let j = Math.ceil(view.oy / step), n = 0; j * step <= view.oy + h / view.k && n < 300; j++, n++) ys.push({ p: (j * step - view.oy) * view.k, v: j * step });
    return { xs, ys };
  }, [view, w, h, gl.major]);

  const fmt = (v: number) => String(+v.toFixed(3));
  const bar = scaleBar(view.k);
  const S = (p: Vec2) => toScreen(view, p);

  // overlays for the active tool
  const hp = hover?.snap.point;
  const selectedWall = selection.kind === 'wall' && level ? level.walls.find((x) => x.id === selection.id) : undefined;
  const ghost = hover && level && (tool === 'door' || tool === 'window') && !dragRef.current
    ? placeOpening(level, hover.raw, tool, 12 / view.k) : null;
  const ghostWall = ghost && level ? level.walls.find((x) => x.id === ghost.wallId) : undefined;

  const wallPreview = (() => {
    if (tool !== 'wall' || !chain.length || !hp) return null;
    const a = chain[chain.length - 1];
    const len = dist(a, hp);
    if (len < 1e-6) return null;
    const ang = ((Math.atan2(-(hp.y - a.y), hp.x - a.x) * 180) / Math.PI + 360) % 360;
    const mid = S({ x: (a.x + hp.x) / 2, y: (a.y + hp.y) / 2 });
    return { a, len, ang, mid, poly: wallOutline({ start: a, end: hp, thickness: DEFAULT_WALL_THICKNESS }) };
  })();

  const roomPreview = tool === 'room' && roomPts.length ? (hp ? [...roomPts, hp] : roomPts) : null;

  const cursor = panning ? 'grabbing' : spaceDown ? 'grab' : moveId ? 'move'
    : tool === 'select' ? 'default' : 'crosshair';

  const bannerText = tool === 'calibrate'
    ? (calPts.length === 0 ? 'Click two points a known distance apart on the plan (1/2)' : calPts.length === 1 ? 'Click the second point (2/2)' : 'Enter the real distance between the two points')
    : tool === 'boundary'
      ? (cornerPts.length < 3 ? 'Click each corner of the land boundary (Shift keeps lines straight)' : 'Click the first corner or press Enter to finish')
      : null;

  const label = (x: number, y: number, text: string) => (
    <text x={x} y={y} textAnchor="middle" fontSize={12} fontWeight={600} fill="#1f2430" stroke="#fff" strokeWidth={3} paintOrder="stroke"
      style={{ pointerEvents: 'none' }}>{text}</text>
  );

  const marker = (s: SnapResult) => {
    const p = S(s.point);
    if (s.kind === 'endpoint') return <rect x={p.x - 6} y={p.y - 6} width={12} height={12} fill="none" stroke={ACCENT} strokeWidth={2} />;
    if (s.kind === 'wall') return <path d={`M${p.x} ${p.y - 7}L${p.x + 7} ${p.y}L${p.x} ${p.y + 7}L${p.x - 7} ${p.y}Z`} fill="none" stroke={ACCENT} strokeWidth={2} />;
    if (s.kind === 'none') return <circle cx={p.x} cy={p.y} r={3} fill={ACCENT} />;
    return <path d={`M${p.x - 5} ${p.y}H${p.x + 5}M${p.x} ${p.y - 5}V${p.y + 5}`} stroke={ACCENT} strokeWidth={1.5} />;
  };

  return (
    <div
      ref={rootRef}
      className="pe-root"
      tabIndex={0}
      onPointerEnter={() => { hoverFlag.current = true; }}
      onPointerLeave={onPointerLeave}
    >
      <svg
        ref={svgRef}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={onClick}
        onContextMenu={(e) => e.preventDefault()}
        onAuxClick={(e) => e.preventDefault()}
      >
        <rect x={0} y={0} width={w} height={h} fill="#fbfbfa" />
        <path d={gridPath.minor} stroke="#eceef1" strokeWidth={1} fill="none" shapeRendering="crispEdges" />
        <path d={gridPath.major} stroke="#d3d7de" strokeWidth={1} fill="none" shapeRendering="crispEdges" />
        {/* axes */}
        <path d={`M${Math.round(-view.ox * view.k) + 0.5} 0V${h}M0 ${Math.round(-view.oy * view.k) + 0.5}H${w}`} stroke="#b9bfca" strokeWidth={1} fill="none" />

        <PlanLayer level={level} below={below} underlays={levelUnderlays} materials={project.materials}
          selection={selection} k={view.k} ox={view.ox} oy={view.oy} />

        {site && <BoundaryLayer site={site} view={view} selected={selection.kind === 'boundary' ? Number(selection.id) : null} faded={tool === 'boundary'} />}

        {/* tool overlays in plan space */}
        <g transform={`scale(${view.k}) translate(${-view.ox} ${-view.oy})`} style={{ pointerEvents: 'none' }}>
          {wallPreview && <polygon points={pointsAttr(wallPreview.poly)} fill={ACCENT} fillOpacity={0.3} stroke={ACCENT} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
          {ghost && ghostWall && (
            <OpeningSymbol wall={ghostWall} opening={{ kind: tool === 'door' ? 'door' : 'window', offset: ghost.offset, width: ghost.width }}
              tint={ghost.fits ? ACCENT : '#d33f3f'} />
          )}
          {roomPreview && roomPreview.length >= 2 && (
            <polygon points={pointsAttr(roomPreview)} fill={ACCENT} fillOpacity={0.15} stroke={ACCENT} strokeWidth={1.5}
              strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
          )}
        </g>

        {/* tool overlays in screen space */}
        <g style={{ pointerEvents: 'none' }}>
          {selectedWall && (
            <>
              {[selectedWall.start, selectedWall.end].map((p, i) => {
                const s = S(p);
                return <circle key={i} cx={s.x} cy={s.y} r={5.5} fill="#fff" stroke={ACCENT} strokeWidth={2} />;
              })}
              {(() => {
                const m = S({ x: (selectedWall.start.x + selectedWall.end.x) / 2, y: (selectedWall.start.y + selectedWall.end.y) / 2 });
                return label(m.x, m.y - 10, formatMetres(wallLength(selectedWall)));
              })()}
            </>
          )}
          {wallPreview && label(wallPreview.mid.x, wallPreview.mid.y - 12, `${wallPreview.len.toFixed(2)} m  ${wallPreview.ang.toFixed(0)}°`)}
          {tool === 'wall' && chain.length > 0 && marker({ point: chain[0], kind: 'none' })}
          {roomPreview && roomPts.map((p, i) => { const s = S(p); return <circle key={i} cx={s.x} cy={s.y} r={i === 0 ? 5 : 3.5} fill={i === 0 ? '#fff' : ACCENT} stroke={ACCENT} strokeWidth={2} />; })}
          {roomPreview && roomPreview.length >= 3 && (() => {
            const c = S(polygonCentroid(roomPreview));
            return label(c.x, c.y, `${polygonArea(roomPreview).toFixed(2)} m²`);
          })()}
          {tool === 'boundary' && cornerPts.length > 0 && (() => {
            const pts = (hp ? [...cornerPts, hp] : cornerPts).map(S);
            const last = cornerPts[cornerPts.length - 1];
            return (
              <>
                <polyline points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={ACCENT} strokeWidth={1.5} strokeDasharray="8 4" />
                {cornerPts.map((p, i) => { const s = S(p); return <circle key={i} cx={s.x} cy={s.y} r={i === 0 ? 5 : 3.5} fill={i === 0 ? '#fff' : ACCENT} stroke={ACCENT} strokeWidth={2} />; })}
                {hp && dist(last, hp) > 1e-6 && (() => { const m = S({ x: (last.x + hp.x) / 2, y: (last.y + hp.y) / 2 }); return label(m.x, m.y - 10, formatMetres(dist(last, hp))); })()}
              </>
            );
          })()}
          {hover && (tool === 'wall' || tool === 'room' || tool === 'boundary' || dragRef.current?.type === 'endpoint') && marker(hover.snap)}
          {tool === 'calibrate' && (() => {
            const pts = calPts.length === 1 && hover ? [calPts[0], hover.raw] : calPts;
            return (
              <>
                {pts.length === 2 && (() => {
                  const a = S(pts[0]), b = S(pts[1]);
                  return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#d33f3f" strokeWidth={1.5} strokeDasharray="6 4" />;
                })()}
                {calPts.map((p, i) => { const s = S(p); return <path key={i} d={`M${s.x - 8} ${s.y}H${s.x + 8}M${s.x} ${s.y - 8}V${s.y + 8}`} stroke="#d33f3f" strokeWidth={2} />; })}
              </>
            );
          })()}
        </g>

        {/* rulers */}
        <g style={{ pointerEvents: 'none' }} fontSize={10} fill="#4b5563">
          <rect x={0} y={0} width={w} height={RULER} fill="#eef0f3" />
          <rect x={0} y={0} width={RULER} height={h} fill="#eef0f3" />
          <path d={`M0 ${RULER + 0.5}H${w}M${RULER + 0.5} 0V${h}`} stroke="#c8ccd4" />
          {rulerTicks.xs.map((t) => (
            <g key={'x' + t.v}>
              <path d={`M${Math.round(t.p) + 0.5} ${RULER - 6}V${RULER}`} stroke="#8b93a1" />
              {t.p > RULER + 8 && <text x={t.p + 3} y={RULER - 7}>{fmt(t.v)}</text>}
            </g>
          ))}
          {rulerTicks.ys.map((t) => (
            <g key={'y' + t.v}>
              <path d={`M${RULER - 6} ${Math.round(t.p) + 0.5}H${RULER}`} stroke="#8b93a1" />
              {t.p > RULER + 8 && <text transform={`translate(${RULER - 8} ${t.p - 3}) rotate(-90)`}>{fmt(t.v)}</text>}
            </g>
          ))}
          <rect x={0} y={0} width={RULER} height={RULER} fill="#e1e4e9" />
          <text x={4} y={12} fontWeight={600}>m</text>
        </g>

        {/* scale bar */}
        <g style={{ pointerEvents: 'none' }} transform={`translate(${Math.max(w - bar.px - 16, 40)} ${Math.max(h - 20, 40)})`}>
          <path d={`M0 -5V0H${bar.px}V-5`} stroke="#1f2430" strokeWidth={2} fill="none" />
          <text x={bar.px / 2} y={-8} textAnchor="middle" fontSize={11} fill="#1f2430" stroke="#fbfbfa" strokeWidth={3} paintOrder="stroke">{formatMetres(bar.metres)}</text>
        </g>
      </svg>

      <div className="pe-panel pe-topright" onPointerDown={(e) => e.stopPropagation()}>
        <button className="pe-btn" title="Fit plan to window (F)" onClick={fit}>Fit</button>
      </div>

      {bannerText && <div className="pe-panel pe-banner">{bannerText}</div>}
      {hint && <div className={'pe-panel pe-banner' + (hint.warn ? ' pe-warn' : '')} style={{ top: 52 }}>{hint.text}</div>}

      {tool === 'calibrate' && calPts.length === 2 && calUnderlay && (
        <form className="pe-panel pe-calform" onSubmit={(e) => { e.preventDefault(); submitCalibration(); }} onPointerDown={(e) => e.stopPropagation()}>
          <label>Real distance (m)&nbsp;
            <input autoFocus value={calText} placeholder="e.g. 3.2 or 3200mm" onChange={(e) => setCalText(e.target.value)}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { setCalPts([]); setCalText(''); } }} />
          </label>
          <button type="submit" className="pe-btn pe-on">Apply</button>
          <button type="button" className="pe-btn" onClick={() => { setCalPts([]); setCalText(''); }}>Repick</button>
          <button type="button" className="pe-btn" onClick={() => { setCalPts([]); useStore.getState().startCalibration(null); }}>Cancel</button>
        </form>
      )}

      <UnderlayPanel underlays={levelUnderlays} moveId={moveId} setMoveId={setMoveId} />
    </div>
  );
}
