/**
 * Automatic house-plan detection from vector PDFs (SPEC section 11).
 * Pure TypeScript apart from `browser.ts`, which renders thumbnails/underlays on a canvas.
 */
import type { Level, Opening, Project, Room, Underlay, Wall } from '../../core/model';
import { DEFAULT_FLOOR_MATERIAL_ID, DEFAULT_WALL_MATERIAL_ID, defaultMaterials, defaultRoof } from '../../core/defaults';
import { ensureCCW } from '../../core/geometry';
import { newId } from '../../core/ids';
import { classifySheet, levelRank, metersPerPoint, type SheetInfo } from './classify';
import { extractGraphics, extractText, type Matrix, type OpsTable } from './extract';
import { alignFootprints, orderViews, type Footprint } from './levels';
import { detectOpenings } from './openings';
import { detectRooms } from './rooms';
import { detectRoofOutline, findEaveEdges, readRoofNotes, summariseRoof, type DetectedRoofOutline, type RoofNotes } from './roof';
import type { PagePrims, PlanOpening, PlanRoom, PlanWall, Pt, Rect } from './types';
import { clusterViews, nameViews } from './views';
import { detectWalls, wallLen } from './walls';
import { yieldToEventLoop } from './util';

export type { PagePrims, PlanOpening, PlanRoom, PlanWall, Rect, SheetInfo };

/* ------------------------------ public types ------------------------------ */

/** The slice of the pdf.js module we use (so Node and browser builds can both be passed in). */
export interface PdfjsLike {
  getDocument(src: any): { promise: Promise<any>; destroy?: () => unknown };
  OPS: OpsTable;
}

export interface DetectOptions {
  pdfjs: PdfjsLike;
  /** only look at these 1-based pages */
  pages?: number[];
  /** minimum sheet score to be analysed (default 25) */
  minScore?: number;
  /** scale denominator to assume when a sheet has none (default 100) */
  assumeScale?: number;
}

export interface DetectProgress {
  stage: 'open' | 'scan' | 'analyse' | 'done';
  page: number;
  pageCount: number;
  message: string;
}

export interface DetectedView {
  id: string;
  /** 1-based PDF page */
  page: number;
  sheetTitle: string;
  viewTitle: string | null;
  /** drawing scale denominator, e.g. 100 for 1:100 */
  scale: number | null;
  scaleAssumed: boolean;
  metersPerPt: number;
  /** wall bounding box on the page, pt, origin top-left */
  rectPt: Rect;
  /** page region to render for the underlay / thumbnail, pt */
  clipRect: Rect;
  /** real-world size of the walls' bounding box, m */
  size: { w: number; h: number };
  /** plan metres, y down, origin = top-left of rectPt */
  walls: PlanWall[];
  openings: PlanOpening[];
  rooms: PlanRoom[];
  counts: { walls: number; doors: number; windows: number; rooms: number };
  rank: number | null;
  /** eave outline around this plan, when one is drawn */
  roofOutline?: DetectedRoofOutline;
  warnings: string[];
}

export interface DetectionResult {
  pageCount: number;
  sheets: SheetInfo[];
  views: DetectedView[];
  /** roof type and pitch noted anywhere in the drawing set */
  roof?: { hip: boolean; pitchDeg: number | null };
  warnings: string[];
}

export interface BuildSelection {
  /** views to include, listed bottom -> top */
  viewIds: string[];
  /** optional level names, same order */
  names?: string[];
}

export interface UnderlayImage {
  dataUrl: string;
  pixelWidth: number;
  pixelHeight: number;
  /** pixels per PDF point used to render the view's clipRect */
  pxPerPt: number;
}

export interface BuildOptions {
  projectName?: string;
  /** default wall height, m (default 2.4) */
  wallHeight?: number;
  /** rendered clip regions per view id */
  underlays?: Record<string, UnderlayImage>;
}

/* ------------------------------ page analysis ------------------------------ */

const toPlan = (p: Pt, r: Rect, mpp: number): Pt => ({ x: (p.x - r.x0) * mpp, y: (p.y - r.y0) * mpp });

/** Analyse one extracted page at a known scale. Pure: safe to unit test with synthetic primitives. */
export function analysePage(prims: PagePrims, page: number, sheet: SheetInfo, opts: { assumeScale?: number } = {}): DetectedView[] {
  const den = sheet.scale.denominator ?? opts.assumeScale ?? 100;
  const scaleAssumed = sheet.scale.denominator === null;
  const mpp = metersPerPoint(den);
  const { walls } = detectWalls(prims, { mpp });
  const clusters = clusterViews(walls, { mpp });
  const raw = nameViews(clusters, prims.texts, mpp);
  const views: DetectedView[] = [];
  const eaves = findEaveEdges(prims, mpp);
  raw.forEach((v, idx) => {
    const ops = detectOpenings(v.walls, prims, { mpp });
    const rr = detectRooms(v.walls, v.rect, prims.texts, { mpp });
    const warnings: string[] = [];
    if (scaleAssumed) warnings.push(`No scale found on the sheet; assumed 1:${den}.`);
    if (rr.leaked.length) warnings.push(`${rr.leaked.length} room label${rr.leaked.length === 1 ? '' : 's'} not inside a closed room (${rr.leaked.slice(0, 3).join(', ')}).`);
    const planWalls: PlanWall[] = v.walls.map((w, i) => ({
      id: i,
      a: toPlan(w.a, v.rect, mpp),
      b: toPlan(w.b, v.rect, mpp),
      thickness: Math.min(0.6, Math.max(0.05, w.t * mpp)),
      exterior: w.exterior,
    }));
    const openings: PlanOpening[] = ops.map((o) => {
      const L = wallLen(v.walls[o.wall]) * mpp;
      const width = Math.min(o.width * mpp, L);
      return {
        wallIndex: o.wall,
        kind: o.kind,
        offset: Math.min(Math.max(o.s * mpp, width / 2), Math.max(width / 2, L - width / 2)),
        width,
        height: o.height ?? (o.kind === 'door' ? 2.1 : 1.2),
        sillHeight: o.sill ?? (o.kind === 'door' ? 0 : 0.9),
      };
    });
    const rooms: PlanRoom[] = rr.rooms.map((r) => ({ name: r.name, polygon: r.polygon.map((p) => toPlan(p, v.rect, mpp)), areaLabel: r.labelArea }));
    views.push({
      id: `p${page}-v${idx + 1}`,
      page,
      sheetTitle: sheet.title,
      viewTitle: v.title,
      scale: den,
      scaleAssumed,
      metersPerPt: mpp,
      rectPt: v.rect,
      clipRect: v.rect,
      size: { w: (v.rect.x1 - v.rect.x0) * mpp, h: (v.rect.y1 - v.rect.y0) * mpp },
      walls: planWalls,
      openings,
      rooms,
      counts: { walls: planWalls.length, doors: openings.filter((o) => o.kind === 'door').length, windows: openings.filter((o) => o.kind === 'window').length, rooms: rooms.length },
      rank: levelRank(v.title),
      roofOutline: detectRoofOutline(eaves, v.rect, mpp) ?? undefined,
      warnings,
    });
  });
  assignClipRects(views, prims.width, prims.height);
  views.sort((a, b) => a.rectPt.x0 - b.rectPt.x0);
  return views;
}

/** Margin around each view for the underlay: room for dimensions and tags, but never reaching into a neighbouring plan. */
function assignClipRects(views: DetectedView[], pageW: number, pageH: number) {
  for (const v of views) {
    const m = 0.9 / v.metersPerPt;
    const r = v.rectPt;
    let left = m, right = m, top = m, bottom = m;
    for (const o of views) {
      if (o === v) continue;
      const q = o.rectPt;
      const overlapY = Math.min(r.y1, q.y1) - Math.max(r.y0, q.y0) > 0;
      const overlapX = Math.min(r.x1, q.x1) - Math.max(r.x0, q.x0) > 0;
      if (overlapY && q.x0 >= r.x1) right = Math.min(right, Math.max(2, (q.x0 - r.x1) / 2));
      if (overlapY && q.x1 <= r.x0) left = Math.min(left, Math.max(2, (r.x0 - q.x1) / 2));
      if (overlapX && q.y0 >= r.y1) bottom = Math.min(bottom, Math.max(2, (q.y0 - r.y1) / 2));
      if (overlapX && q.y1 <= r.y0) top = Math.min(top, Math.max(2, (r.y0 - q.y1) / 2));
    }
    v.clipRect = {
      x0: Math.max(0, r.x0 - left), x1: Math.min(pageW, r.x1 + right),
      y0: Math.max(0, r.y0 - top), y1: Math.min(pageH, r.y1 + bottom),
    };
  }
}

/* --------------------------------- detect --------------------------------- */

export async function detectPlans(pdfBytes: ArrayBuffer, opts: DetectOptions, onProgress?: (p: DetectProgress) => void): Promise<DetectionResult> {
  const { pdfjs } = opts;
  const report = (p: DetectProgress) => { try { onProgress?.(p); } catch { /* ignore UI errors */ } };
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes.slice(0)), useSystemFonts: false, isEvalSupported: false, verbosity: 0 });
  let doc: any;
  try {
    doc = await task.promise;
  } catch (e) {
    const err = e as Error;
    if (err?.name === 'PasswordException') throw new Error('This PDF is password protected.');
    throw new Error(`Could not open this PDF (${err?.message ?? String(e)}).`);
  }
  const pageCount: number = doc.numPages;
  const wanted = (opts.pages ?? Array.from({ length: pageCount }, (_, i) => i + 1)).filter((p) => p >= 1 && p <= pageCount);
  const sheets: SheetInfo[] = [];
  const pageData = new Map<number, { page: any; vp: any }>();
  try {
    const roofNotes: RoofNotes[] = [];
    report({ stage: 'open', page: 0, pageCount, message: `Scanning ${pageCount} sheet${pageCount === 1 ? '' : 's'}...` });
    for (const n of wanted) {
      report({ stage: 'scan', page: n, pageCount, message: `Scanning sheet ${n} of ${pageCount}...` });
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const texts = extractText(content, vp.transform as Matrix);
      const info = classifySheet(n, texts, vp.width, vp.height);
      sheets.push(info);
      roofNotes.push(readRoofNotes(texts));
      pageData.set(n, { page, vp });
      (info as SheetInfo & { _texts?: unknown })._texts = texts;
      await yieldToEventLoop();
    }
    const minScore = opts.minScore ?? 25;
    let candidates = sheets.filter((s) => !s.excluded && s.score >= minScore).sort((a, b) => b.score - a.score).slice(0, 8);
    const warnings: string[] = [];
    if (!candidates.length) {
      // no sheet announces itself as a floor plan: try the most plan-like sheets anyway
      candidates = sheets.filter((s) => !s.excluded && s.roomLabelCount >= 2).sort((a, b) => b.roomLabelCount - a.roomLabelCount).slice(0, 4);
      if (candidates.length) warnings.push('No sheet is titled as a floor plan; analysing sheets that contain room labels.');
    }
    const views: DetectedView[] = [];
    for (const sheet of candidates) {
      report({ stage: 'analyse', page: sheet.page, pageCount, message: `Reading plan on sheet ${sheet.page}...` });
      await yieldToEventLoop();
      const { page, vp } = pageData.get(sheet.page)!;
      const ol = await page.getOperatorList();
      const g = extractGraphics(ol, pdfjs.OPS, vp.transform as Matrix, { width: vp.width, height: vp.height });
      const texts = (sheet as SheetInfo & { _texts?: any })._texts;
      const prims: PagePrims = { ...g, texts };
      await yieldToEventLoop();
      views.push(...analysePage(prims, sheet.page, sheet, { assumeScale: opts.assumeScale }));
    }
    for (const s of sheets) delete (s as SheetInfo & { _texts?: unknown })._texts;
    views.sort((a, b) => a.page - b.page || a.rectPt.x0 - b.rectPt.x0);
    report({ stage: 'done', page: pageCount, pageCount, message: views.length ? `Found ${views.length} plan view${views.length === 1 ? '' : 's'}.` : 'No floor plans found.' });
    return { pageCount, sheets, views, roof: summariseRoof(roofNotes), warnings };
  } finally {
    try { void task.destroy?.(); } catch { /* ignore */ }
  }
}

/** A sensible default selection: all views from the best-scoring sheet, ordered bottom -> top. */
export function defaultSelection(result: DetectionResult): string[] {
  if (!result.views.length) return [];
  const scoreOf = (page: number) => result.sheets.find((s) => s.page === page)?.score ?? 0;
  const bestPage = [...new Set(result.views.map((v) => v.page))].sort((a, b) => scoreOf(b) - scoreOf(a))[0];
  const picked = result.views.filter((v) => v.page === bestPage);
  return orderViewList(picked).map((v) => v.id);
}

export function orderViewList(views: DetectedView[]): DetectedView[] {
  return orderViews(views.map((v) => ({ v, rank: v.rank, x: v.rectPt.x0, y: v.rectPt.y0 }))).map((o) => o.v);
}

/* ---------------------------------- build --------------------------------- */

/** "GROUND FLOOR" -> "Ground floor" */
export function levelNameFromTitle(title: string | null, index: number): string {
  if (!title) return index === 0 ? 'Ground floor' : `Level ${index + 1}`;
  const t = title.trim().toLowerCase().replace(/\s+/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function footprintOf(view: DetectedView, shift: Pt): Footprint {
  return { walls: view.walls.map((w) => ({ a: { x: w.a.x + shift.x, y: w.a.y + shift.y }, b: { x: w.b.x + shift.x, y: w.b.y + shift.y }, t: w.thickness, exterior: w.exterior })) };
}

/** Compute the plan-space translation of each selected view (first = origin, others aligned to the level below). */
export function levelShifts(views: DetectedView[]): Pt[] {
  const shifts: Pt[] = [];
  views.forEach((v, i) => {
    if (i === 0) { shifts.push({ x: 0, y: 0 }); return; }
    const below = footprintOf(views[i - 1], shifts[i - 1]);
    const al = alignFootprints(below, footprintOf(v, { x: 0, y: 0 }));
    shifts.push({ x: al.dx, y: al.dy });
  });
  return shifts;
}

/**
 * Create a project from the detection result: one level per selected view (bottom -> top),
 * walls / openings / rooms with fresh ids, a roof (hip when the drawings label one, else gable), and (when rendered) a calibrated underlay per level.
 */
export function buildProjectFromDetection(result: DetectionResult, selection: BuildSelection, options: BuildOptions = {}): Project {
  const wallHeight = options.wallHeight ?? 2.4;
  const views = selection.viewIds.map((id) => result.views.find((v) => v.id === id)).filter((v): v is DetectedView => !!v);
  const shifts = levelShifts(views);
  const levels: Level[] = [];
  const underlays: Underlay[] = [];
  views.forEach((v, i) => {
    const sh = shifts[i];
    const below = levels[i - 1];
    const walls: Wall[] = v.walls.map((w) => ({
      id: newId('w'),
      start: { x: round3(w.a.x + sh.x), y: round3(w.a.y + sh.y) },
      end: { x: round3(w.b.x + sh.x), y: round3(w.b.y + sh.y) },
      thickness: round3(w.thickness),
      height: wallHeight,
      materialId: DEFAULT_WALL_MATERIAL_ID,
    }));
    const openings: Opening[] = [];
    for (const o of v.openings) {
      const wall = walls[o.wallIndex];
      if (!wall) continue;
      openings.push({
        id: newId('o'),
        wallId: wall.id,
        kind: o.kind,
        offset: round3(o.offset),
        width: round3(o.width),
        height: round3(Math.min(o.height, wallHeight - 0.05)),
        sillHeight: round3(Math.max(0, Math.min(o.sillHeight, wallHeight - o.height - 0.05))),
      });
    }
    const rooms: Room[] = v.rooms.map((r) => ({
      id: newId('r'),
      name: r.name,
      polygon: ensureCCW(r.polygon.map((p) => ({ x: round3(p.x + sh.x), y: round3(p.y + sh.y) }))),
      floorMaterialId: DEFAULT_FLOOR_MATERIAL_ID,
    }));
    const level: Level = {
      id: newId('lvl'),
      name: selection.names?.[i]?.trim() || levelNameFromTitle(v.viewTitle, i),
      elevation: below ? round3(below.elevation + below.height) : 0,
      height: wallHeight,
      slabThickness: 0.2,
      walls, openings, rooms,
    };
    if (v.roofOutline) {
      const o = v.roofOutline;
      level.roofOutline = {
        rects: o.rects.map((r) => ({ x0: round3(r.x0 + sh.x), y0: round3(r.y0 + sh.y), x1: round3(r.x1 + sh.x), y1: round3(r.y1 + sh.y) })),
        overhang: round3(o.overhang),
      };
    }
    levels.push(level);
    const img = options.underlays?.[v.id];
    if (img) {
      underlays.push({
        id: newId('u'),
        levelId: level.id,
        name: `${level.name} (PDF page ${v.page})`,
        dataUrl: img.dataUrl,
        pixelWidth: img.pixelWidth,
        pixelHeight: img.pixelHeight,
        metersPerPixel: v.metersPerPt / img.pxPerPt,
        position: { x: (v.clipRect.x0 - v.rectPt.x0) * v.metersPerPt + sh.x, y: (v.clipRect.y0 - v.rectPt.y0) * v.metersPerPt + sh.y },
        rotationDeg: 0,
        opacity: 0.5,
        visible: true,
      });
    }
  });
  const roof = defaultRoof();
  if (result.roof?.pitchDeg != null) roof.pitchDeg = result.roof.pitchDeg;
  if (result.roof?.hip) roof.type = 'hip';
  const outline = levels[levels.length - 1]?.roofOutline;
  if (outline) roof.overhang = outline.overhang;
  const now = new Date().toISOString();
  return {
    version: 1,
    name: options.projectName || 'Imported house',
    levels,
    materials: defaultMaterials(),
    underlays,
    roof,
    meta: { createdAt: now, modifiedAt: now },
  };
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
