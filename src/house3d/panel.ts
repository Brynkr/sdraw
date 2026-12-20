// The 3D pane beside (or instead of) the plan. Loaded on demand so three.js
// only downloads/parses when someone opens the 3D view.

import { app, onRedraw, changed } from '../app';
import { HouseViewer } from './viewer';
import { toHouseProject } from './adapter';
import type { ViewPreset } from './cameraMath';

let viewer: HouseViewer | null = null;
let lastKey = '';
let showRoof = true;
/** Highest storey shown (index), or null for all. */
let upTo: number | null = null;
let cutawaySelect: HTMLSelectElement | null = null;
let walkBtn: HTMLButtonElement | null = null;
let walkNote: HTMLElement | null = null;

const ORBIT_HINT = 'Drag to orbit · right-drag to pan · scroll to zoom · click to select';
const WALK_HINT = 'Walking: WASD or arrows to move · Shift to run · mouse to look · Esc to stop';

function setToggle(b: HTMLButtonElement, on: boolean) {
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
}

function buildOverlay(host: HTMLElement) {
  const bar = document.createElement('div');
  bar.className = 'view3d-bar';
  const btn = (parent: HTMLElement, label: string, title: string, fn: () => void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', fn);
    parent.append(b);
    return b;
  };
  // Camera presets as one segmented group.
  const views = document.createElement('div');
  views.className = 'seg';
  views.setAttribute('role', 'group');
  views.setAttribute('aria-label', 'View');
  const presets: [string, ViewPreset][] = [['Iso', 'iso'], ['Top', 'top'], ['Front', 'front'], ['Back', 'back'], ['Left', 'left'], ['Right', 'right']];
  for (const [label, p] of presets) btn(views, label, `${label} view`, () => viewer?.setPreset(p));
  bar.append(views);

  const roof = btn(bar, 'Roof', 'Show or hide the roof', () => {
    showRoof = !showRoof;
    setToggle(roof, showRoof);
    refresh(true);
  });
  roof.classList.add('toggle');
  setToggle(roof, true);

  cutawaySelect = document.createElement('select');
  cutawaySelect.title = 'Show storeys up to…';
  cutawaySelect.setAttribute('aria-label', 'Storeys shown');
  cutawaySelect.addEventListener('change', () => {
    upTo = cutawaySelect!.value === 'all' ? null : parseInt(cutawaySelect!.value);
    refresh(true);
  });
  bar.append(cutawaySelect);

  walkBtn = btn(bar, 'Walk', 'Walk through the active storey (WASD / arrows, Shift to run, mouse to look, Esc to stop)', () => {
    if (!viewer) return;
    const i = app.doc.levels.findIndex((l) => l.id === app.doc.activeLevel);
    const { project, plainOpenings } = toHouseProject(app.doc, app.fileName);
    // Hide what's above so you can see out of the windows, not into the floor above.
    viewer.update(project, { showRoof: false, plainOpenings, upTo: i });
    viewer.enterWalk(project, i);
    setToggle(walkBtn!, true);
    walkNote!.textContent = WALK_HINT;
    walkNote!.classList.add('walking');
  });
  walkBtn.classList.add('toggle', 'walk');
  setToggle(walkBtn, false);

  walkNote = document.createElement('span');
  walkNote.className = 'view3d-note';
  walkNote.textContent = ORBIT_HINT;
  host.append(bar, walkNote);
}

/** Storey choices for the cutaway menu, kept in step with the drawing. */
function syncCutaway() {
  if (!cutawaySelect) return;
  const names = app.doc.levels.map((l) => l.name);
  const want = JSON.stringify(names);
  if (cutawaySelect.dataset.names !== want) {
    cutawaySelect.dataset.names = want;
    cutawaySelect.replaceChildren(new Option('All storeys', 'all'), ...names.map((n, i) => new Option(`Up to ${n}`, String(i))).reverse());
    if (upTo !== null && upTo >= names.length) upTo = null;
  }
  cutawaySelect.value = upTo === null ? 'all' : String(upTo);
  cutawaySelect.style.display = names.length > 1 ? '' : 'none';
}

/** Rebuild the 3D model if the drawing (or the selection) changed since last time. */
export function refresh(force = false) {
  if (!viewer || app.view3d === 'off' || viewer.isWalking) return;
  const d = app.doc;
  const key = JSON.stringify([d.shapes, d.layers, d.levels, d.materials, d.roof, d.units, [...app.sel], upTo, showRoof]);
  if (!force && key === lastKey) return;
  lastKey = key;
  syncCutaway();
  const { project, plainOpenings, siteId } = toHouseProject(d, app.fileName);
  viewer.update(project, { showRoof, plainOpenings, selected: app.sel, upTo, siteId });
}

/** Make sure the viewer exists, then bring it up to date. */
export function show() {
  const host = document.getElementById('view3d')!;
  if (!viewer) {
    buildOverlay(host);
    viewer = new HouseViewer(host);
    // Clicking something in 3D selects it in the plan (switching storey if needed).
    viewer.onPick = (id) => {
      const s = id ? app.doc.shapes.find((x) => x.id === id) : null;
      if (s) {
        app.doc.activeLevel = s.level;
        app.sel = new Set([s.id]);
      } else app.sel.clear();
      changed();
    };
    viewer.onWalkEnd = () => {
      if (walkBtn) setToggle(walkBtn, false);
      if (walkNote) { walkNote.textContent = ORBIT_HINT; walkNote.classList.remove('walking'); }
      refresh(true);
    };
    // Every repaint of the plan (including mid-drag) checks for changes, so 3D follows live.
    onRedraw(() => refresh());
  }
  refresh(true);
}
