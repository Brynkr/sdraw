// Toolbar, properties panel, layers panel and status bar.

import { setUnitDefaults, select, editSelection, addRoom } from './app';
import { app, onChange, onViewChange, docLoads, docRev, mutate, addShape, addLevel, deleteLevel, setActiveLevel, moveSelectionToLevel, selectedShapes, addLayer, deleteLayer, moveLayer, moveSelectionToLayer, activeLayer, isDirty, ToolName, changed, arrange, deleteSelection } from './app';
import { RoofType, openingHeights, activeLevelOf, wallMaterial, roomFloor, polyArea, LowerRoofSettings, BoundaryShape } from './model';
import { Shape, ShapeType, Style, Dash, TYPE_LABEL, OPENING_LABEL, OpeningKind, OpeningShape, dimGeometry, openingGeom, clampT, shapeLabel } from './model';
import { Units, UNIT_LABEL, formatLen, formatField, parseLen, defaultGrid, isImperial } from './units';
import { dist, angleDeg, dirFromDeg, add, mul } from './geom';
import { currentTool, setTool, startCalibration } from './tools';
import { FENCE_TYPES, fenceDefaultHeight, sideName, boundaryAround } from './hr/core/site';
import type { FenceType } from './hr/core/model';
import { toHouseProject } from './house3d/adapter';
import { run } from './commands';
import { onCursorMove } from './canvas';
import { desktop, isDesktop, MOD } from './platform';
import { choose, confirmModal } from './dialog';
import { showMenu, type MenuItem } from './contextmenu';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, unknown> = {}, ...kids: (Node | string | null | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = v as string;
    else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of kids) if (c !== null && c !== false) el.append(c);
  return el;
}

// ---------------------------------------------------------------- toolbar

// 20×20 icons drawn on one grid: 1.5px round-jointed strokes, solid parts at ~25% fill.
const ICONS: Record<ToolName, string> = {
  select: '<path d="M5.5 3.2l9.6 6.4-4.4 1 2.7 4.8-1.9 1.1-2.7-4.8-3.3 3.2z" fill="currentColor" stroke-width="1.1"/>',
  pan: '<path d="M7.2 10.5V5.6a1.25 1.25 0 012.5 0V9.5m0-4.6V3.9a1.25 1.25 0 012.5 0v5.6m0-4.4a1.25 1.25 0 012.5 0v5m0-2.6a1.25 1.25 0 012.5 0V12c0 3-2.2 5.2-5.2 5.2h-.8c-1.9 0-3-.9-4.1-2.3l-2.7-3.6a1.3 1.3 0 012-1.6l1.6 1.9"/>',
  wall: '<path d="M3.5 16.5V3.5h13v4.2H7.7v8.8z" fill="currentColor" fill-opacity=".22"/>',
  door: '<path d="M1.5 16.25h3M16 16.25h2.5" stroke-width="2.5" stroke-linecap="butt"/><path d="M4.5 16V4.5"/><path d="M4.5 4.5A11.5 11.5 0 0116 16" stroke-width="1.1"/>',
  window: '<path d="M1.5 10h3M15.5 10h3" stroke-width="7" stroke-linecap="butt"/><path d="M4.5 7h11M4.5 13h11" stroke-width="1.1"/><path d="M4.5 10h11" stroke-width="1.5"/>',
  room: '<path d="M3 3.5h14v13H9.5V11.5H3z" fill="currentColor" fill-opacity=".16"/><path d="M6.8 6.6h6.4M8.2 9h3.6" stroke-width="1.4"/>',
  line: '<path d="M5 15L15 5"/><circle cx="4.5" cy="15.5" r="1.6" fill="currentColor" stroke="none"/><circle cx="15.5" cy="4.5" r="1.6" fill="currentColor" stroke="none"/>',
  poly: '<path d="M3 15.5l4-9.5 4.5 5.5L17 4"/><circle cx="7" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="11.5" cy="11.5" r="1.3" fill="currentColor" stroke="none"/>',
  rect: '<rect x="3.5" y="5" width="13" height="10" rx=".6"/>',
  ellipse: '<ellipse cx="10" cy="10" rx="7" ry="5.2"/>',
  dim: '<path d="M3.5 5.5v9M16.5 5.5v9M3.5 10h13"/><path d="M2.4 11.1l2.2-2.2M15.4 11.1l2.2-2.2" stroke-width="1.3"/>',
  text: '<path d="M4.5 5.5V4h11v1.5M10 4v12M7.8 16h4.4"/>',
  boundary: '<path d="M3 6.5l6-3 8 4.2-2 9.3-11-2z" stroke-dasharray="2.6 2"/><circle cx="3" cy="6.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="17" cy="7.7" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="17" r="1.2" fill="currentColor" stroke="none"/>',
  calibrate: '<path d="M3 14L14 3l3 3L6 17z"/><path d="M7 11l1.5 1.5M9.5 8.5l1.5 1.5M12 6l1.5 1.5" stroke-width="1.2"/>',
};
const svg20 = (paths: string) =>
  `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const iconSvg = (name: ToolName) => svg20(ICONS[name]);
/** Icons used outside the tool palette (same grid and stroke). */
const MORE_ICONS = {
  import: '<path d="M5.5 3.5h6l3.5 3.5v9.5h-9.5z"/><path d="M11.5 3.5V7H15"/><path d="M10.25 9.5v5M8 12.3l2.25 2.2 2.25-2.2"/>',
  house: '<path d="M3 9.5L10 3.8l7 5.7"/><path d="M5.2 8v8.5h9.6V8"/><path d="M8.6 16.5v-4.2h2.8v4.2"/>',
  folder: '<path d="M3 6.2V5.3c0-.9.7-1.6 1.6-1.6h3.1l1.9 2h5.8c.9 0 1.6.7 1.6 1.6v7.4c0 .9-.7 1.6-1.6 1.6H4.6c-.9 0-1.6-.7-1.6-1.6z"/><path d="M3 8h14"/>',
};

export const TOOL_KEYS: Record<string, ToolName> = {
  v: 'select', l: 'line', w: 'wall', o: 'door', n: 'window', m: 'room', b: 'boundary', r: 'rect', e: 'ellipse', p: 'poly', t: 'text', d: 'dim', h: 'pan',
};
const TOOL_NAMES: Record<ToolName, string> = {
  select: 'Select', line: 'Line', wall: 'Wall', rect: 'Rectangle', ellipse: 'Ellipse', poly: 'Polyline', text: 'Text', dim: 'Dimension', door: 'Door', window: 'Window', room: 'Room', boundary: 'Land boundary', calibrate: 'Calibrate underlay', pan: 'Pan',
};

function buildToolbar() {
  const bar = $('toolbar');
  const keyOf = (t: ToolName) => Object.entries(TOOL_KEYS).find(([, v]) => v === t)![0].toUpperCase();
  const groups: ToolName[][] = [['select', 'pan'], ['wall', 'door', 'window', 'room'], ['line', 'poly', 'rect', 'ellipse'], ['dim', 'text', 'boundary']];
  for (const g of groups) {
    const div = h('div', { class: 'tool-group' });
    for (const t of g) {
      div.append(h('button', {
        class: 'tool', 'data-tool': t, title: `${TOOL_NAMES[t]} (${keyOf(t)})`, 'aria-label': `${TOOL_NAMES[t]} (${keyOf(t)})`, 'aria-pressed': 'false',
        onclick: () => setTool(t),
        innerHTML: iconSvg(t),
      }));
    }
    bar.append(div);
  }
}

function refreshToolbar() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#toolbar .tool')) {
    const on = b.dataset.tool === app.tool;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  }
}

// ---------------------------------------------------------------- fields

const u = () => app.doc.units;
const fmtF = (mm: number) => formatField(mm, u());

/** Unit shown inside length fields (feet-and-inches values carry their own ' and "). */
const unitHint = () => (u() === 'ft' ? '' : u());

/** Wrap a field's input so a unit (after) or prefix (before) shows inside it, greyed. */
function adorn(input: HTMLInputElement, opts: { unit?: string; prefix?: string }) {
  if (!opts.unit && !opts.prefix) return input;
  const w = h('span', { class: `adorned${opts.prefix ? ' has-prefix' : ''}` }, input);
  if (opts.unit) w.dataset.unit = opts.unit;
  if (opts.prefix) w.dataset.prefix = opts.prefix;
  return w;
}

function lenField(label: string, key: string, value: number, apply: (mm: number) => void, opts: { min?: number } = {}) {
  const input = h('input', { type: 'text', value: fmtF(value), 'data-key': key, spellcheck: false });
  const commitVal = () => {
    const v = parseLen(input.value, u());
    if (v === null || (opts.min !== undefined && v < opts.min)) {
      input.classList.add('bad');
      return;
    }
    input.classList.remove('bad');
    if (Math.abs(v - value) > 1e-9) apply(v);
  };
  input.addEventListener('change', commitVal);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { commitVal(); input.select(); } });
  return h('label', { class: 'field' }, h('span', {}, label), adorn(input, { unit: unitHint() }));
}

function numField(label: string, key: string, value: number, apply: (v: number) => void, suffix = '', step?: number, prefix?: string) {
  const input = h('input', { type: 'number', value: String(+value.toFixed(4)), 'data-key': key, step: step ?? 'any' });
  input.addEventListener('change', () => {
    const v = parseFloat(input.value);
    if (isFinite(v)) apply(v);
  });
  return h('label', { class: 'field' }, h('span', {}, label), adorn(input, { unit: suffix, prefix }));
}

function readout(label: string, text: string) {
  return h('div', { class: 'readout' }, h('span', {}, label), h('output', {}, text));
}

function selectField<T extends string>(label: string, key: string, value: T, options: [T, string][], apply: (v: T) => void) {
  const sel = h('select', { 'data-key': key, onchange: () => apply(sel.value as T) },
    ...options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
  return h('label', { class: 'field' }, h('span', {}, label), sel);
}

const section = (title: string, ...kids: (Node | null | false)[]) =>
  h('div', { class: 'section' }, h('h3', {}, title), ...kids);

/** The panel's title: what is selected (or which tool is in use), with its icon. */
function panelHead(title: string, icon: ToolName | null, sub?: string) {
  return h('div', { class: 'panel-head' },
    h('span', { class: 'panel-icon', innerHTML: icon ? iconSvg(icon) : iconSvg('select') }),
    h('div', { class: 'panel-title' }, h('h2', {}, title), sub ? h('p', {}, sub) : null));
}

const headSection = (head: Node, ...kids: (Node | null | false)[]) => h('div', { class: 'section head' }, head, ...kids);

function shapeIcon(s: Shape): ToolName {
  if (s.type === 'opening') return s.kind === 'window' ? 'window' : 'door';
  return s.type;
}

/** Which collapsible panel sections are open (remembered between panel rebuilds and sessions). */
const SECTIONS_KEY = 'sdraw.sections';
const sectionOpen: Record<string, boolean> = (() => {
  try { return JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '{}') ?? {}; } catch { return {}; }
})();

/** A section that can be folded away by clicking its title. */
function foldable(id: string, title: string, defaultOpen: boolean, ...kids: (Node | null | false)[]) {
  const d = h('details', { class: 'section', open: sectionOpen[id] ?? defaultOpen }, h('summary', {}, title), ...kids);
  d.addEventListener('toggle', () => {
    sectionOpen[id] = d.open;
    try { localStorage.setItem(SECTIONS_KEY, JSON.stringify(sectionOpen)); } catch { /* storage unavailable */ }
  });
  return d;
}

const edit = editSelection;

// ---------------------------------------------------------------- properties panel

const WEIGHTS = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2];

function areaText(mm2: number) {
  return isImperial(u()) ? `${(mm2 / 92903.04).toFixed(2)} ft²` : `${(mm2 / 1e6).toFixed(2)} m²`;
}

function geometryFields(s: Shape): Node[] {
  switch (s.type) {
    case 'line':
    case 'wall': {
      const L = dist(s.a, s.b), ang = angleDeg(s.a, s.b);
      const out: Node[] = [
        h('div', { class: 'row2' },
          lenField('Start X', 'ax', s.a.x, (v) => edit((x) => { (x as typeof s).a.x = v; })),
          lenField('Start Y', 'ay', s.a.y, (v) => edit((x) => { (x as typeof s).a.y = v; }))),
        h('div', { class: 'row2' },
          lenField('End X', 'bx', s.b.x, (v) => edit((x) => { (x as typeof s).b.x = v; })),
          lenField('End Y', 'by', s.b.y, (v) => edit((x) => { (x as typeof s).b.y = v; }))),
        h('div', { class: 'row2' },
          lenField('Length', 'len', L, (v) => edit((x) => { const t = x as typeof s; t.b = add(t.a, mul(dirFromDeg(ang), v)); }), { min: 0.001 }),
          numField('Angle', 'ang', +ang.toFixed(2), (v) => edit((x) => { const t = x as typeof s; t.b = add(t.a, mul(dirFromDeg(v), L)); }), '°')),
      ];
      if (s.type === 'wall') {
        out.push(h('div', { class: 'row2' },
          lenField('Thickness', 'thick', s.thickness, (v) => {
            app.wallThickness = v;
            edit((x) => { if (x.type === 'wall') x.thickness = v; });
          }, { min: 1 }),
          lenField('Height (3D)', 'wh', s.height ?? activeLevelOf(app.doc).height, (v) => edit((x) => {
            if (x.type === 'wall') x.height = Math.abs(v - activeLevelOf(app.doc).height) < 1e-6 ? undefined : v;
          }), { min: 10 })),
          materialField('Material', 'wmat', wallMaterial(s), 'wall', (v) => edit((x) => { if (x.type === 'wall') x.material = v; })));
      }
      return out;
    }
    case 'rect':
      return [
        h('div', { class: 'row2' },
          lenField('X', 'x', s.x, (v) => edit((x) => { (x as typeof s).x = v; })),
          lenField('Y', 'y', s.y, (v) => edit((x) => { (x as typeof s).y = v; }))),
        h('div', { class: 'row2' },
          lenField('Width', 'w', s.w, (v) => edit((x) => { (x as typeof s).w = v; }), { min: 0.001 }),
          lenField('Height', 'h', s.h, (v) => edit((x) => { (x as typeof s).h = v; }), { min: 0.001 })),
        readout('Area', areaText(s.w * s.h)),
      ];
    case 'ellipse':
      return [
        h('div', { class: 'row2' },
          lenField('Center X', 'cx', s.cx, (v) => edit((x) => { (x as typeof s).cx = v; })),
          lenField('Center Y', 'cy', s.cy, (v) => edit((x) => { (x as typeof s).cy = v; }))),
        h('div', { class: 'row2' },
          lenField('Width', 'w', s.rx * 2, (v) => edit((x) => { (x as typeof s).rx = v / 2; }), { min: 0.001 }),
          lenField('Height', 'h', s.ry * 2, (v) => edit((x) => { (x as typeof s).ry = v / 2; }), { min: 0.001 })),
        readout('Area', areaText(Math.PI * s.rx * s.ry)),
      ];
    case 'poly': {
      let per = 0;
      for (let i = 1; i < s.pts.length; i++) per += dist(s.pts[i - 1], s.pts[i]);
      if (s.closed && s.pts.length > 2) per += dist(s.pts[s.pts.length - 1], s.pts[0]);
      return [
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: s.closed, onchange: (e: Event) => edit((x) => { if (x.type === 'poly') x.closed = (e.target as HTMLInputElement).checked; }) }),
          'Closed shape'),
        readout('Points', String(s.pts.length)),
        readout(s.closed ? 'Perimeter' : 'Length', formatLen(per, u())),
        s.closed ? readout('Area', areaText(polyArea(s.pts))) : null,
        s.closed ? h('div', { class: 'buttons' }, h('button', {
          onclick: () => addRoom(s.pts, 'Room'), title: 'Add a room (a floor in 3D) with this outline',
        }, 'Make room from shape')) : null,
      ].filter(Boolean) as Node[];
    }
    case 'boundary': {
      const site = { boundary: s.pts, showLine: s.showLine, fence: s.fence };
      const fenceOpts = FENCE_TYPES.map((f) => [f.type, f.label] as [FenceType, string]);
      const setB = (fn: (b: BoundaryShape) => void) => edit((x) => { if (x.type === 'boundary') fn(x); });
      const line = h('input', { type: 'checkbox', checked: s.showLine, 'data-key': 'b-line' });
      line.addEventListener('change', () => setB((b) => { b.showLine = line.checked; }));
      const out: Node[] = [
        h('label', { class: 'check' }, line, 'Show the boundary line in 3D'),
        h('div', { class: 'row2' },
          selectField<FenceType>('Fence (all sides)', 'b-fence', s.fence.type, fenceOpts,
            (v) => setB((b) => { b.fence = { type: v, height: fenceDefaultHeight(v) * 1000 }; })),
          lenField('Height', 'b-fh', s.fence.height, (v) => setB((b) => { b.fence = { ...b.fence, height: v }; }), { min: 300 })),
        h('p', { class: 'note' }, 'Sides (each can have its own fence):'),
      ];
      s.pts.forEach((p, i) => {
        const b = s.pts[(i + 1) % s.pts.length];
        const f = p.fence;
        out.push(h('div', { class: 'side' },
          h('span', {}, `${sideName(site as never, i)} · ${formatLen(dist(p, b), u())}`),
          h('div', { class: 'row2' },
            selectField<string>('Fence', `b-sf-${i}`, f?.type ?? '', [['', 'Same as all'], ...fenceOpts],
              (v) => setB((x) => { if (v) x.pts[i] = { ...x.pts[i], fence: { type: v as FenceType, height: fenceDefaultHeight(v as FenceType) * 1000 } }; else { const { fence: _f, ...rest } = x.pts[i]; x.pts[i] = rest; } })),
            f ? lenField('Height', `b-sh-${i}`, f.height, (v) => setB((x) => { x.pts[i] = { ...x.pts[i], fence: { ...f, height: v } }; }), { min: 300 }) : h('span')),
          h('div', { class: 'buttons' }, h('button', {
            title: 'Add a corner in the middle of this side',
            onclick: () => setB((x) => { const q = x.pts[(i + 1) % x.pts.length]; x.pts.splice(i + 1, 0, { x: (x.pts[i].x + q.x) / 2, y: (x.pts[i].y + q.y) / 2, ...(x.pts[i].fence ? { fence: { ...x.pts[i].fence! } } : {}) }); }),
          }, 'Split side'),
          s.pts.length > 3 ? h('button', { title: 'Remove this corner', onclick: () => setB((x) => { x.pts.splice(i, 1); }) }, 'Remove corner') : null)));
      });
      out.push(readout('Site area', areaText(polyArea(s.pts))));
      return out;
    }
    case 'room': {
      let per = 0;
      for (let i = 0; i < s.pts.length; i++) per += dist(s.pts[i], s.pts[(i + 1) % s.pts.length]);
      const name = h('input', { type: 'text', value: s.name, 'data-key': 'roomname' });
      name.addEventListener('change', () => edit((x) => { if (x.type === 'room') x.name = name.value.trim() || 'Room'; }));
      // Enter names it and goes back to drawing; Esc goes back without renaming.
      name.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') name.value = s.name;
        if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); $('canvas').focus(); }
      });
      return [
        h('label', { class: 'field' }, h('span', {}, 'Name'), name),
        materialField('Floor', 'rfloor', roomFloor(s), 'floor', (v) => edit((x) => { if (x.type === 'room') x.floor = v; })),
        readout('Area', areaText(polyArea(s.pts))),
        readout('Perimeter', formatLen(per, u())),
      ];
    }
    case 'text': {
      const ta = h('textarea', { value: s.text, rows: 3, 'data-key': 'text' });
      ta.addEventListener('change', () => edit((x) => { if (x.type === 'text' && ta.value.trim()) x.text = ta.value; }));
      return [
        h('label', { class: 'field' }, h('span', {}, 'Text'), ta),
        numField('Size', 'size', s.size, (v) => { if (v > 0) { app.textSize = v; edit((x) => { if (x.type === 'text') x.size = v; }); } }, 'pt', 1),
      ];
    }
    case 'opening': {
      const g = openingGeom(app.doc, s);
      if (!g) return [];
      const e0 = g.t - g.w / 2, e1 = g.L - g.t - g.w / 2;
      const setO = (fn: (o: OpeningShape, L: number) => void) => edit((x) => {
        if (x.type !== 'opening') return;
        const gx = openingGeom(app.doc, x);
        if (gx) fn(x, gx.L);
      });
      return [
        selectField<OpeningKind>('Type', 'kind', s.kind, (Object.keys(OPENING_LABEL) as OpeningKind[]).map((k) => [k, OPENING_LABEL[k]]),
          (v) => setO((o) => { o.kind = v; })),
        lenField('Width', 'ow', s.width, (v) => {
          if (s.kind === 'door') app.doorWidth = v; else if (s.kind === 'window') app.windowWidth = v;
          setO((o, L) => { o.width = Math.min(v, L); o.t = clampT(o.t, o.width, L); });
        }, { min: 10 }),
        h('div', { class: 'row2' },
          lenField(s.kind === 'window' ? 'Window height' : 'Height', 'oh', openingHeights(s).height,
            (v) => setO((o) => { o.height = v; }), { min: 10 }),
          lenField('Sill height', 'osill', openingHeights(s).sill, (v) => setO((o) => { o.sill = v; }), { min: 0 })),
        h('div', { class: 'row2' },
          lenField('From start', 'e0', e0, (v) => setO((o, L) => { o.t = clampT(v + o.width / 2, o.width, L); }), { min: 0 }),
          lenField('From end', 'e1', e1, (v) => setO((o, L) => { o.t = clampT(L - v - o.width / 2, o.width, L); }), { min: 0 })),
        s.kind === 'door' ? h('div', { class: 'buttons' },
          h('button', { onclick: () => setO((o) => { o.side = o.side === 1 ? -1 : 1; }), title: 'Swing to the other side of the wall' }, 'Flip side'),
          h('button', { onclick: () => setO((o) => { o.hinge = o.hinge === 'start' ? 'end' : 'start'; }), title: 'Hinge on the other jamb' }, 'Flip hinge')) : null,
        h('p', { class: 'note' }, 'Distances are measured along the wall centreline. Drag it to slide along the wall; drag a jamb to resize.'),
      ].filter(Boolean) as Node[];
    }
    case 'dim': {
      const g = dimGeometry(app.doc, s);
      const attached = [s.a.ref, s.b.ref].filter(Boolean).length;
      return [
        readout('Measures', formatLen(g.length, u())),
        selectField('Direction', 'mode', s.mode, [['aligned', 'Aligned'], ['h', 'Horizontal'], ['v', 'Vertical']],
          (v) => edit((x) => { if (x.type === 'dim') x.mode = v; })),
        lenField('Offset', 'off', s.offset, (v) => edit((x) => { if (x.type === 'dim') x.offset = v; })),
        h('p', { class: 'note' }, attached === 2 ? 'Attached at both ends — follows the shapes it measures.'
          : attached === 1 ? 'Attached at one end.' : 'Not attached (fixed points).'),
      ];
    }
  }
}

function styleFields(shapes: Shape[]): Node[] {
  const s0 = shapes[0];
  const st = s0.style;
  const types = new Set(shapes.map((s) => s.type));
  const canFill = [...types].some((t) => t === 'rect' || t === 'ellipse' || t === 'poly' || t === 'wall');
  const onlyText = types.size === 1 && types.has('text');
  const setStyle = (patch: Partial<Style>) => {
    edit((x) => Object.assign(x.style, patch));
    for (const t of types) Object.assign(app.styles[t], patch); // becomes the default for new shapes
  };
  const color = (key: string, value: string, apply: (v: string) => void) => {
    const inp = h('input', { type: 'color', value, 'data-key': key });
    inp.addEventListener('change', () => apply(inp.value));
    return inp;
  };
  const strokeField = h('label', { class: 'field' }, h('span', {}, onlyText ? 'Colour' : 'Line colour'), color('stroke', st.stroke, (v) => setStyle({ stroke: v })));
  let fillField: Node = h('span');
  if (canFill) {
    const fillOn = h('input', { type: 'checkbox', checked: !!st.fill, 'data-key': 'fillon', 'aria-label': 'Fill' });
    const fillColor = color('fill', st.fill ?? '#dddddd', (v) => setStyle({ fill: v }));
    if (!st.fill) fillColor.classList.add('off');
    fillOn.addEventListener('change', () => setStyle({ fill: fillOn.checked ? fillColor.value : null }));
    fillField = h('label', { class: 'field' }, h('span', {}, 'Fill'), h('span', { class: 'inline' }, fillOn, fillColor));
  }
  if (onlyText) return [strokeField];
  return [
    h('div', { class: 'row2' }, strokeField, fillField),
    h('div', { class: 'row2' },
      selectField('Line weight', 'weight', String(st.strokeWidth),
        [...new Set([...WEIGHTS, st.strokeWidth])].sort((a, b) => a - b).map((w) => [String(w), `${w} mm`] as [string, string]),
        (v) => setStyle({ strokeWidth: parseFloat(v) })),
      selectField<Dash>('Line style', 'dash', st.dash, [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']],
        (v) => setStyle({ dash: v }))),
  ];
}

/** Materials usable for a purpose (wall/floor/roof), as select options. */
function materialField(label: string, key: string, value: string, kind: 'wall' | 'floor' | 'roof', apply: (id: string) => void) {
  const mats = Object.values(app.doc.materials).filter((m) => m.kind === kind || m.kind === 'any' || m.id === value);
  return selectField(label, key, value, mats.map((m) => [m.id, m.name] as [string, string]), apply);
}

function storeyFields(): Node[] {
  const d = app.doc;
  const lv = activeLevelOf(d);
  const i = d.levels.indexOf(lv);
  const set = (fn: (l: typeof lv) => void) => mutate(() => fn(lv));
  const out: Node[] = [
    h('div', { class: 'row2' },
      lenField('Floor level', 'lv-elev', lv.elevation, (v) => set((l) => { l.elevation = v; })),
      lenField('Wall height', 'lv-h', lv.height, (v) => set((l) => { l.height = v; }), { min: 100 })),
    lenField('Floor slab', 'lv-slab', lv.slab, (v) => set((l) => { l.slab = v; }), { min: 0 }),
  ];
  if (i < d.levels.length - 1) {
    // Roof over the parts of this storey that have nothing above them.
    const lr = lv.lowerRoof ?? { type: 'auto' as const, pitchDeg: 20 };
    out.push(h('div', { class: 'row2 wide-first' },
      selectField<LowerRoofSettings['type']>('Roof below upper floor', 'lv-lr', lr.type,
        [['auto', 'Automatic'], ['none', 'None'], ['flat', 'Flat'], ['gable', 'Gable'], ['hip', 'Hip'], ['skillion', 'Lean-to']],
        (v) => set((l) => { l.lowerRoof = { ...lr, type: v }; })),
      numField('Pitch', 'lv-lrp', lr.pitchDeg, (v) => { if (v >= 0 && v < 80) set((l) => { l.lowerRoof = { ...lr, pitchDeg: v }; }); }, '°', 1)));
  }
  return out;
}

function roofFields(): Node[] {
  const d = app.doc;
  const r = d.roof;
  const set = (patch: Partial<typeof r>) => mutate(() => { d.roof = { ...d.roof, ...patch }; });
  const pitched = r.type === 'gable' || r.type === 'hip';
  return [
    h('div', { class: 'row2' },
      selectField<RoofType>('Type', 'roof-type', r.type, [['none', 'None'], ['flat', 'Flat'], ['gable', 'Gable'], ['hip', 'Hip']], (v) => set({ type: v })),
      pitched ? numField('Pitch', 'roof-pitch', r.pitch, (v) => { if (v > 0 && v < 80) set({ pitch: v }); }, '°', 1) : h('span')),
    h('div', { class: 'row2' },
      lenField('Overhang', 'roof-over', r.overhang, (v) => set({ overhang: v }), { min: 0 }),
      r.type === 'gable' ? selectField<'x' | 'y' | 'auto'>('Ridge', 'roof-ridge', r.ridge, [['auto', 'Along longer side'], ['x', 'Left–right'], ['y', 'Front–back']], (v) => set({ ridge: v })) : h('span')),
    materialField('Material', 'roof-mat', r.material, 'roof', (v) => set({ material: v })),
    d.levels.some((l) => l.roofOutline) ? h('div', { class: 'buttons' }, h('button', {
      onclick: () => mutate(() => { for (const l of d.levels) delete l.roofOutline; }),
      title: 'The roof follows the eave outline read from a drawing; use the walls instead',
    }, 'Use walls instead of eave outline')) : null,
  ].filter(Boolean) as Node[];
}

function landFields(): Node[] {
  const b = app.doc.shapes.find((x) => x.type === 'boundary');
  if (b) {
    return [h('div', { class: 'buttons' }, h('button', {
      onclick: () => { app.doc.activeLevel = b.level; select([b.id]); }, title: 'Select the land boundary to set its fences',
    }, 'Edit boundary and fences'))];
  }
  return [
    h('p', { class: 'note' }, 'Draw the land with the Boundary tool (B), or start from a rectangle around the house.'),
    h('div', { class: 'buttons' }, h('button', {
      onclick: () => {
        const { project } = toHouseProject(app.doc, 'x');
        const pts = boundaryAround(project).map((p) => ({ x: p.x * 1000, y: p.y * 1000 }));
        mutate(() => {
          const nb = addShape({ type: 'boundary', pts, fence: { type: 'paling', height: 1800 }, showLine: true });
          nb.level = app.doc.levels[0].id;
          const site = app.doc.layers.find((l) => l.name === 'Site');
          if (site) nb.layer = site.id;
        });
      },
    }, 'Add boundary around house')),
  ];
}

function underlayFields(): Node[] {
  const d = app.doc;
  const list = d.underlays.filter((u) => u.level === d.activeLevel);
  const out: Node[] = list.map((u) => {
    const set = (fn: (x: typeof u) => void) => mutate(() => fn(u));
    const vis = h('input', { type: 'checkbox', checked: u.visible, title: 'Show', 'data-key': `ul-vis-${u.id}` });
    vis.addEventListener('change', () => set((x) => { x.visible = vis.checked; }));
    const op = h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(u.opacity), title: 'Opacity', 'data-key': `ul-op-${u.id}` });
    op.addEventListener('change', () => set((x) => { x.opacity = parseFloat(op.value); }));
    return h('div', { class: 'underlay' },
      h('div', { class: 'inline' }, vis, h('strong', {}, u.name), op),
      h('div', { class: 'row2' },
        lenField('X', `ul-x-${u.id}`, u.x, (v) => set((x) => { x.x = v; })),
        lenField('Y', `ul-y-${u.id}`, u.y, (v) => set((x) => { x.y = v; }))),
      h('div', { class: 'row2' },
        numField('Rotation', `ul-rot-${u.id}`, u.rotation, (v) => set((x) => { x.rotation = v; }), '°', 0.5),
        readout('Scale', `1 px = ${formatLen(u.mmPerPixel, app.doc.units)}`)),
      h('div', { class: 'buttons' },
        h('button', { onclick: () => startCalibration(u.id), title: 'Click two points a known distance apart, then type the distance' }, 'Set scale…'),
        h('button', { class: 'danger', onclick: () => mutate(() => { d.underlays = d.underlays.filter((x) => x.id !== u.id); }) }, 'Remove')));
  });
  out.push(h('div', { class: 'buttons' },
    h('button', { onclick: () => run('importImage'), title: 'Trace over a PNG/JPEG image or a PDF page' }, 'Add image or PDF page…')));
  return out;
}

function materialsFields(): Node[] {
  const d = app.doc;
  return Object.values(d.materials).map((m) => {
    const c = h('input', { type: 'color', value: m.color, 'data-key': `mat-${m.id}`, title: `${m.name} colour` });
    c.addEventListener('change', () => mutate(() => { d.materials[m.id] = { ...m, color: c.value }; }));
    return h('label', { class: 'mat-row' }, c, h('span', {}, m.name), h('em', {}, m.kind === 'any' ? '' : m.kind));
  });
}

const UNIT_OPTIONS = () => (Object.keys(UNIT_LABEL) as Units[]).map((k) => [k, UNIT_LABEL[k]] as [Units, string]);

/** Change the drawing's units; switching between metric and imperial also picks a suitable grid and tool sizes. */
function setUnits(v: Units) {
  const d = app.doc;
  mutate(() => {
    const wasImperial = isImperial(d.units);
    d.units = v;
    if (wasImperial !== isImperial(v)) {
      const g = defaultGrid(v);
      d.grid = g.grid; d.gridMajor = g.major;
      setUnitDefaults(v);
    }
  });
}

function docFields(): Node[] {
  const d = app.doc;
  const out: Node[] = [
    selectField<Units>('Units', 'units', d.units, UNIT_OPTIONS(), setUnits),
    numField('Scale', 'scale', d.scale, (v) => { if (v > 0) mutate(() => { d.scale = v; }); }, '', 1, '1 :'),
    lenField('Grid spacing', 'grid', d.grid, (v) => mutate(() => { d.grid = v; }), { min: 0.1 }),
  ];
  return out;
}

function toolFields(): Node[] {
  if (app.tool === 'wall') {
    return [headSection(panelHead('Wall tool', 'wall', 'For the next walls you draw'),
      lenField('Thickness', 'tool-thick', app.wallThickness, (v) => { app.wallThickness = v; changed(); }, { min: 1 }))];
  }
  if (app.tool === 'door' || app.tool === 'window') {
    const isDoor = app.tool === 'door';
    return [headSection(panelHead(isDoor ? 'Door tool' : 'Window tool', isDoor ? 'door' : 'window', 'Click a wall to place one'),
      lenField('Width', 'tool-ow', isDoor ? app.doorWidth : app.windowWidth, (v) => {
        if (isDoor) app.doorWidth = v; else app.windowWidth = v;
        changed();
      }, { min: 10 }))];
  }
  if (app.tool === 'text') {
    return [headSection(panelHead('Text tool', 'text', 'Click to place text'), numField('Size', 'tool-size', app.textSize, (v) => { if (v > 0) { app.textSize = v; changed(); } }, 'pt', 1))];
  }
  return [];
}

let propsSig = '';
function refreshProps() {
  const shapes = selectedShapes();
  // With many shapes selected, their ids and the drawing's revision stand in for all their details.
  const sel = shapes.length > 20 ? [docRev(), shapes.map((s) => s.id)] : shapes;
  const sig = JSON.stringify([docLoads(), app.tool, sel, app.doc.units, app.doc.scale, app.doc.grid, app.doc.layers, app.wallThickness, app.doorWidth, app.windowWidth, app.textSize, app.styles, app.view3d,
    app.doc.levels, app.doc.activeLevel, app.doc.roof, app.doc.materials,
    app.doc.underlays.map((x) => [x.id, x.level, x.name, x.visible, x.opacity, x.x, x.y, x.rotation, x.mmPerPixel])]);
  if (sig === propsSig) return;
  propsSig = sig;
  const panel = $('props');
  const focusedKey = (document.activeElement as HTMLElement | null)?.dataset?.key;
  const hadFocusInPanel = panel.contains(document.activeElement);
  panel.replaceChildren();

  if (!shapes.length) {
    // The tool being used comes first; then the storey (used most), then settings set once.
    panel.append(
      ...toolFields(),
      foldable('storey', `Storey: ${activeLevelOf(app.doc).name}`, true, ...storeyFields()),
      foldable('drawing', 'Drawing', true, ...docFields()),
      foldable('roof', 'Roof', true, ...roofFields()),
      foldable('land', 'Land', true, ...landFields()),
      foldable('underlays', 'Tracing underlays', app.doc.underlays.some((x) => x.level === app.doc.activeLevel), ...underlayFields()),
      foldable('materials', 'Materials', false, ...materialsFields()),
      h('div', { class: 'buttons' }, h('button', { onclick: () => run('view3d'), title: 'Show or hide the 3D view (F3)' },
        app.view3d === 'off' ? 'Show 3D view' : 'Hide 3D view')),
    );
    panel.append(h('p', { class: 'note' }, 'Select a shape to edit its size, position and style.'));
  } else {
    const types = new Set(shapes.map((s) => s.type));
    const title = shapes.length === 1 ? shapeLabel(shapes[0]) : types.size === 1
      ? `${shapes.length} ${TYPE_LABEL[shapes[0].type as ShapeType].toLowerCase()}s` : `${shapes.length} shapes`;
    const layerNames = [...new Set(shapes.map((s) => app.doc.layers.find((l) => l.id === s.layer)?.name ?? ''))];
    const sub = [layerNames.length === 1 ? `${layerNames[0]} layer` : `${layerNames.length} layers`,
      app.doc.levels.length > 1 ? activeLevelOf(app.doc).name : ''].filter(Boolean).join(' · ');
    const head = panelHead(title, types.size === 1 ? shapeIcon(shapes[0]) : null, sub);
    if (shapes.length === 1) panel.append(headSection(head, ...geometryFields(shapes[0])));
    else if (types.size === 1 && types.has('wall')) {
      const t = (shapes[0] as Extract<Shape, { type: 'wall' }>).thickness;
      panel.append(headSection(head, lenField('Thickness', 'thick', t, (v) => { app.wallThickness = v; edit((x) => { if (x.type === 'wall') x.thickness = v; }); }, { min: 1 })));
    } else panel.append(headSection(head));
    panel.append(foldable('style', 'Style', true, ...styleFields(shapes)));
    const layerIds = new Set(shapes.map((s) => s.layer));
    panel.append(section('Arrange',
      selectField('Layer', 'layer', layerIds.size === 1 ? [...layerIds][0] : '', [
        ...(layerIds.size > 1 ? [['', '(mixed)'] as [string, string]] : []),
        ...app.doc.layers.slice().reverse().map((l) => [l.id, l.name] as [string, string]),
      ], (v) => { if (v) moveSelectionToLayer(v); }),
      app.doc.levels.length > 1 ? selectField('Storey', 'level', app.doc.activeLevel,
        app.doc.levels.slice().reverse().map((l) => [l.id, l.name] as [string, string]),
        (v) => { if (v !== app.doc.activeLevel) moveSelectionToLevel(v); }) : null,
      h('div', { class: 'buttons' },
        h('button', { onclick: () => arrange('front'), title: 'Bring to front' }, 'To front'),
        h('button', { onclick: () => arrange('back'), title: 'Send to back' }, 'To back'),
        h('button', { class: 'danger', onclick: () => deleteSelection(), title: 'Delete' }, 'Delete')),
    ));
  }
  if (hadFocusInPanel && focusedKey) panel.querySelector<HTMLElement>(`[data-key="${focusedKey}"]`)?.focus();
}

// ---------------------------------------------------------------- storeys panel

let levelsSig = '';
function refreshLevels() {
  const d = app.doc;
  const counts = new Map<string, number>();
  for (const s of d.shapes) counts.set(s.level, (counts.get(s.level) ?? 0) + 1);
  const sig = JSON.stringify([docLoads(), d.levels, d.activeLevel, [...counts], d.units]);
  if (sig === levelsSig) return;
  levelsSig = sig;
  const list = $('level-list');
  list.replaceChildren();
  for (const l of d.levels.slice().reverse()) {
    const name = h('span', { class: 'layer-name', title: 'Double-click to rename' }, l.name);
    name.addEventListener('dblclick', () => {
      const inp = h('input', { type: 'text', value: l.name, class: 'rename' });
      const done = (save: boolean) => {
        const v = inp.value.trim();
        if (save && v && v !== l.name) mutate(() => { l.name = v; });
        else { levelsSig = ''; refreshLevels(); }
      };
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') done(true);
        if (e.key === 'Escape') done(false);
      });
      inp.addEventListener('blur', () => done(true));
      name.replaceWith(inp);
      inp.focus();
      inp.select();
    });
    list.append(h('div', {
      class: `layer${l.id === d.activeLevel ? ' active' : ''}`,
      title: 'Click to edit this storey',
      onclick: () => setActiveLevel(l.id),
    },
    name,
    h('span', { class: 'elev', title: 'Floor level' }, formatLen(l.elevation, u())),
    h('span', { class: `count badge${counts.get(l.id) ? '' : ' zero'}`, title: 'Shapes on this storey' }, String(counts.get(l.id) ?? 0)),
    ));
  }
  ($('level-del') as HTMLButtonElement).disabled = d.levels.length <= 1;
}

function buildLevelsPanel() {
  $('level-add').onclick = async () => {
    const top = app.doc.levels[app.doc.levels.length - 1];
    const hasWalls = app.doc.shapes.some((s) => s.level === top.id && s.type === 'wall');
    if (!hasWalls) return addLevel(false);
    const copy = await choose('Add a storey', `The new storey goes on top of “${top.name}”. Start it with a copy of that storey's walls, doors and windows?`, [
      { label: 'Cancel', value: null },
      { label: 'Empty storey', value: false },
      { label: 'Copy walls', value: true, primary: true },
    ]);
    if (copy !== null) addLevel(copy);
  };
  $('level-del').onclick = async () => {
    const l = activeLevelOf(app.doc);
    const n = app.doc.shapes.filter((s) => s.level === l.id).length;
    if (n && !(await confirmModal('Delete storey', `Delete “${l.name}” and the ${n} shape${n === 1 ? '' : 's'} on it? You can undo this.`, 'Delete storey', { danger: true }))) return;
    deleteLevel(l.id);
  };
}

// ---------------------------------------------------------------- layers panel

let layersSig = '';
function refreshLayers() {
  const counts = new Map<string, number>();
  for (const s of app.doc.shapes) counts.set(s.layer, (counts.get(s.layer) ?? 0) + 1);
  const selLayers = new Set(selectedShapes().map((s) => s.layer));
  const sig = JSON.stringify([docLoads(), app.doc.layers, app.doc.activeLayer, [...counts], [...selLayers]]);
  if (sig === layersSig) return;
  layersSig = sig;
  const list = $('layer-list');
  list.replaceChildren();
  for (const l of app.doc.layers.slice().reverse()) {
    const name = h('span', { class: 'layer-name', title: 'Double-click to rename' }, l.name);
    name.addEventListener('dblclick', () => {
      const inp = h('input', { type: 'text', value: l.name, class: 'rename' });
      const done = (save: boolean) => {
        const v = inp.value.trim();
        if (save && v && v !== l.name) mutate(() => { l.name = v; });
        else { layersSig = ''; refreshLayers(); }
      };
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') done(true);
        if (e.key === 'Escape') done(false);
      });
      inp.addEventListener('blur', () => done(true));
      name.replaceWith(inp);
      inp.focus();
      inp.select();
    });
    const row = h('div', {
      class: `layer${l.id === app.doc.activeLayer ? ' active' : ''}${!l.visible ? ' hidden' : ''}`,
      onclick: () => { app.doc.activeLayer = l.id; changed(); },
    },
    h('button', {
      class: `icon${l.visible ? '' : ' off'}`, title: l.visible ? 'Hide layer' : 'Show layer', 'aria-label': `${l.visible ? 'Hide' : 'Show'} layer ${l.name}`,
      innerHTML: l.visible
        ? '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z"/><circle cx="10" cy="10" r="2.2" fill="currentColor" stroke="none"/></svg>'
        : '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.6 6.8C3.2 8.2 2.5 10 2.5 10s2.8 5 7.5 5c1.4 0 2.6-.4 3.6-1M8 5.3c.6-.2 1.3-.3 2-.3 4.7 0 7.5 5 7.5 5s-.6 1.1-1.7 2.3M3.5 3.5l13 13"/></svg>',
      onclick: (e: Event) => {
        e.stopPropagation();
        mutate(() => { l.visible = !l.visible; });
        if (!l.visible) { for (const s of selectedShapes()) if (s.layer === l.id) app.sel.delete(s.id); changed(); }
      },
    }),
    h('button', {
      class: `icon${l.locked ? '' : ' off'}`, title: l.locked ? 'Unlock layer' : 'Lock layer', 'aria-label': `${l.locked ? 'Unlock' : 'Lock'} layer ${l.name}`,
      innerHTML: l.locked
        ? '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="9" width="11" height="8" rx="1.6" fill="currentColor"/><path d="M7 9V6.8a3 3 0 016 0V9"/></svg>'
        : '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="9" width="11" height="8" rx="1.6"/><path d="M7 9V6.8a3 3 0 015.8-1.1"/></svg>',
      onclick: (e: Event) => {
        e.stopPropagation();
        mutate(() => { l.locked = !l.locked; });
        if (l.locked) { for (const s of selectedShapes()) if (s.layer === l.id) app.sel.delete(s.id); changed(); }
      },
    }),
    name,
    selLayers.has(l.id) ? h('span', { class: 'dot', title: 'Contains selected shapes' }) : null,
    h('span', { class: `count badge${counts.get(l.id) ? '' : ' zero'}`, title: 'Shapes on this layer' }, String(counts.get(l.id) ?? 0)),
    );
    list.append(row);
  }
  const al = activeLayer();
  ($('layer-del') as HTMLButtonElement).disabled = app.doc.layers.length <= 1;
  ($('layer-del') as HTMLButtonElement).title = `Delete layer “${al.name}” and its shapes`;
}

function buildLayersPanel() {
  $('layer-add').onclick = () => addLayer();
  $('layer-del').onclick = async () => {
    const l = activeLayer();
    const n = app.doc.shapes.filter((s) => s.layer === l.id).length;
    const where = app.doc.levels.length > 1 ? ' (on every storey)' : '';
    if (n && !(await confirmModal('Delete layer', `Delete layer “${l.name}” and the ${n} shape${n === 1 ? '' : 's'} on it${where}? You can undo this.`, 'Delete layer', { danger: true }))) return;
    deleteLayer(l.id);
  };
  $('layer-up').onclick = () => moveLayer(app.doc.activeLayer, 1);
  $('layer-down').onclick = () => moveLayer(app.doc.activeLayer, -1);
}

// ---------------------------------------------------------------- status bar

function buildStatus() {
  const m = $<HTMLInputElement>('measure');
  m.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      if (currentTool().applyMeasure(m.value)) {
        m.value = '';
        m.classList.remove('bad');
        $('canvas').focus();
      } else m.classList.add('bad');
    } else if (e.key === 'Escape') {
      m.value = '';
      m.classList.remove('bad');
      $('canvas').focus();
    }
  });
  m.addEventListener('input', () => m.classList.remove('bad'));

  for (const [id, key] of [['snap-grid', 'grid'], ['snap-points', 'points'], ['snap-angles', 'angles']] as const) {
    $(id).onclick = () => { app.snap[key] = !app.snap[key]; changed(); };
  }
  $('show-grid').onclick = () => run('toggleGrid');
  $('zoom-fit').onclick = () => run('zoomFit');
  $('zoom-in').onclick = () => run('zoomIn');
  $('zoom-out').onclick = () => run('zoomOut');
  onCursorMove((p) => {
    $('coords').textContent = p ? `X ${formatLen(p.x, u())}   Y ${formatLen(p.y, u())}` : '';
  });
}

/** Typing a number while drawing goes straight into the measurement box. */
export function routeToMeasure(e: KeyboardEvent): boolean {
  if (!currentTool().measure()) return false;
  if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || !/[0-9.,'"<x+\-/ ]/i.test(e.key)) return false;
  const m = $<HTMLInputElement>('measure');
  m.value = e.key === ' ' ? '' : e.key;
  m.focus();
  e.preventDefault();
  return true;
}

function refreshZoom() {
  const actual = (96 / 25.4) / app.doc.scale;
  const text = `${Math.round((app.view.z / actual) * 100)}%`;
  $('zoom').textContent = text;
  $('zoom-fit').title = `Zoom to fit (${text} of printed size at 1:${app.doc.scale})`;
}

function refreshStatus() {
  const t = currentTool();
  const label = t.measure();
  $('measure-wrap').classList.toggle('disabled', !label);
  $('measure-label').textContent = label ?? 'Measure';
  const m = $<HTMLInputElement>('measure');
  m.disabled = !label;
  if (!label) m.value = '';
  m.placeholder = label ? (label === 'Width, height' ? 'e.g. 3600, 2400' : label === 'Length' ? 'e.g. 3600 or 3.6m<90' : label === 'From end' ? 'e.g. 450' : 'e.g. 600') : '';
  const hint = t.hint();
  $('hint').textContent = hint;
  $('hint').title = hint; // the whole hint, when the status bar cuts it short
  for (const [id, on] of [['snap-grid', app.snap.grid], ['snap-points', app.snap.points], ['snap-angles', app.snap.angles], ['show-grid', app.showGrid]] as const) {
    $(id).classList.toggle('on', on);
    $(id).setAttribute('aria-pressed', String(on));
  }
  refreshZoom();
  $('scale').textContent = `1:${app.doc.scale}`;
  $('active-layer').textContent = `${activeLevelOf(app.doc).name} · ${activeLayer().name}`;
}

// ---------------------------------------------------------------- empty drawing: how to start

let welcomeUnits: HTMLSelectElement | null = null;

function buildWelcome() {
  const icon = (paths: string, cls = '') => h('span', { class: `welcome-icon${cls}`, innerHTML: svg20(paths) });
  const action = (paths: string, title: string, text: string, onclick: () => void, key?: string, main = false) => h('button', { class: `action${main ? ' main' : ''}`, onclick },
    icon(paths),
    h('span', { class: 'action-text' }, h('strong', {}, title, key ? h('kbd', {}, key) : null), h('span', {}, text)));
  welcomeUnits = h('select', { onchange: () => setUnits(welcomeUnits!.value as Units), 'aria-label': 'Units' },
    ...UNIT_OPTIONS().map(([v, l]) => h('option', { value: v }, l)));
  const card = h('div', { class: 'card', role: 'dialog', 'aria-label': 'Start a floor plan' },
    h('h2', {}, 'Start a floor plan'),
    h('p', { class: 'welcome-sub' }, 'Draw it, import one, or start from a sample.'),
    action(ICONS.wall, 'Draw walls', 'Click to start, then click each corner. Type a length such as 3600 and press Enter for an exact size.', () => setTool('wall'), 'W', true),
    action(MORE_ICONS.import, 'Import a plan…', 'A PDF from CAD (its walls are read automatically), or an image or PDF page to trace over.', () => run('importAny')),
    h('div', { class: 'action samples' },
      icon(MORE_ICONS.house),
      h('span', { class: 'action-text' },
        h('strong', {}, 'Open a sample house'),
        h('span', { class: 'inline' },
          h('button', { onclick: () => run('sample:bungalow') }, 'Bungalow'),
          h('button', { onclick: () => run('sample:family-house') }, 'Two-storey family house')))),
    action(MORE_ICONS.folder, 'Open a drawing…', 'An SDraw drawing (.sdraw) or a HouseRotator project (.house.json).', () => run('open')),
    h('div', { class: 'welcome-foot' },
      h('label', { class: 'units' }, h('span', {}, 'Units'), welcomeUnits),
      h('span', { class: 'note' }, 'Press ', h('kbd', {}, '?'), ' for shortcuts')),
  );
  $('stage').append(h('div', { id: 'welcome', hidden: true }, card));
}

function refreshWelcome() {
  const d = app.doc;
  const empty = !d.shapes.length && !d.underlays.length;
  const el = $('welcome');
  el.hidden = !(empty && app.tool === 'select' && app.view3d !== 'only');
  if (!el.hidden && welcomeUnits && document.activeElement !== welcomeUnits) welcomeUnits.value = d.units;
}

// ---------------------------------------------------------------- title / top bar

let lastTitle = '';
function refreshTitle() {
  const dirty = isDirty();
  const title = `${dirty ? '• ' : ''}${app.fileName} — SDraw`;
  if (title !== lastTitle) {
    lastTitle = title;
    document.title = title;
    desktop?.setState({ title, dirty, path: app.filePath });
    const name = document.getElementById('doc-name');
    if (name) name.textContent = `${app.fileName}${dirty ? ' •' : ''}`;
  }
}

function buildTopbar() {
  const bar = $('topbar');
  if (isDesktop) { bar.remove(); return; }
  const btn = (label: string, cmd: string, title: string) => h('button', { onclick: () => run(cmd), title }, label);
  /** A button that drops down a short menu (the browser has no native menu bar). */
  const menuBtn = (label: string, title: string, items: () => MenuItem[]) => {
    const b = h('button', { class: 'menu-btn', title, 'aria-haspopup': 'menu' }, label, h('span', { class: 'chev', 'aria-hidden': 'true' }));
    b.addEventListener('click', () => {
      const r = b.getBoundingClientRect();
      showMenu({ x: r.left, y: r.bottom + 4 }, items());
    });
    return b;
  };
  bar.append(
    h('strong', { class: 'brand' }, 'SDraw'),
    h('span', { class: 'sep' }),
    btn('New', 'new', `New (${MOD}N)`), btn('Open…', 'open', `Open an .sdraw drawing or HouseRotator .house.json (${MOD}O)`), btn('Save', 'save', `Save (${MOD}S)`),
    menuBtn('Samples', 'Open one of the sample houses', () => [
      { label: 'Bungalow', action: () => run('sample:bungalow') },
      { label: 'Two-storey family house', action: () => run('sample:family-house') },
    ]),
    h('span', { class: 'sep' }),
    btn('Import…', 'importAny', 'Import a PDF plan (auto-detect), an image to trace, or a DXF drawing'),
    menuBtn('Export', 'Export the drawing', () => [
      { label: 'SVG image of the plan', action: () => run('exportSvg') },
      { label: 'PNG image of the plan', action: () => run('exportPng') },
      'sep',
      { label: 'HouseRotator project (.house.json)', action: () => run('exportHouse') },
      { label: '3D model (.glb)', action: () => run('exportGlb') },
    ]),
    h('span', { class: 'sep' }),
    btn('Undo', 'undo', `Undo (${MOD}Z)`), btn('Redo', 'redo', `Redo (${MOD}⇧Z)`),
    h('span', { class: 'sep' }),
    btn('3D view', 'view3d', 'Show or hide the 3D view (F3)'),
    h('span', { id: 'doc-name' }),
    h('button', { class: 'help-btn', onclick: () => run('shortcuts'), title: 'Keyboard shortcuts (?)', 'aria-label': 'Keyboard shortcuts' }, '?'),
  );
}

export function initUI() {
  buildTopbar();
  buildToolbar();
  buildLayersPanel();
  buildLevelsPanel();
  buildStatus();
  buildWelcome();
  onViewChange(refreshZoom);
  let queued = false;
  onChange(() => {
    // Batch to one refresh per frame; lets focus settle when tabbing between fields.
    refreshToolbar();
    refreshStatus();
    refreshTitle();
    refreshWelcome();
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      refreshProps();
      refreshLevels();
      refreshLayers();
    });
  });
}
