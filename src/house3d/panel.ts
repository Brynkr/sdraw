// The 3D pane beside (or instead of) the plan. Loaded on demand so three.js
// only downloads/parses when someone opens the 3D view.

import { app, onRedraw } from '../app';
import { HouseViewer } from './viewer';
import { toHouseProject } from './adapter';
import type { ViewPreset } from './cameraMath';

let viewer: HouseViewer | null = null;
let lastKey = '';
let showRoof = true;

function buildOverlay(host: HTMLElement) {
  const bar = document.createElement('div');
  bar.className = 'view3d-bar';
  const btn = (label: string, title: string, fn: () => void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', fn);
    bar.append(b);
    return b;
  };
  const presets: [string, ViewPreset][] = [['Iso', 'iso'], ['Top', 'top'], ['Front', 'front'], ['Back', 'back'], ['Left', 'left'], ['Right', 'right']];
  for (const [label, p] of presets) btn(label, `${label} view`, () => viewer?.setPreset(p));
  const roof = btn('Roof', 'Show or hide the roof', () => {
    showRoof = !showRoof;
    roof.classList.toggle('on', showRoof);
    refresh(true);
  });
  roof.classList.add('toggle', 'on');
  const note = document.createElement('span');
  note.className = 'view3d-note';
  note.textContent = 'Drag to orbit · right-drag to pan · scroll to zoom';
  host.append(bar, note);
}

/** Rebuild the 3D model if the drawing changed since last time. */
export function refresh(force = false) {
  if (!viewer || app.view3d === 'off') return;
  const d = app.doc;
  const key = JSON.stringify([d.shapes, d.layers, d.levels, d.materials, d.roof, d.site, d.units]);
  if (!force && key === lastKey) return;
  lastKey = key;
  const { project, plainOpenings } = toHouseProject(app.doc, app.fileName);
  viewer.update(project, { showRoof, plainOpenings });
}

/** Make sure the viewer exists, then bring it up to date. */
export function show() {
  const host = document.getElementById('view3d')!;
  if (!viewer) {
    buildOverlay(host);
    viewer = new HouseViewer(host);
    // Every repaint of the plan (including mid-drag) checks for changes, so 3D follows live.
    onRedraw(() => refresh());
  }
  refresh(true);
}
