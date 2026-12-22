// Named commands shared by the native menu, keyboard shortcuts and toolbar buttons.

import {
  app, undo, redo, copySelection, cutSelection, paste, duplicate, deleteSelection, selectAll, select, arrange,
  isDirty, markSaved, loadDoc, newDocument, changed, ToolName,
} from './app';
import { validateDoc } from './model';
import { validateProject } from './hr/core/validate';
import { toHouseProject, fromHouseProject } from './house3d/adapter';
import { toSVG, toPNG } from './export';
import { zoomBy, zoomToFit, zoomActualSize } from './canvas';
import { setTool, closeTextEditor } from './tools';
import { desktop, openFile, saveFile, exportFile, askUnsaved, showError } from './platform';
import { choose, toast } from './dialog';
import { setPerfMode, type PerfMode } from './perf';

const baseName = () => app.fileName.replace(/\.(sdraw|house\.json|json)$/i, '') || 'Untitled';

const SDRAW_FILTER = { name: 'SDraw drawing', extensions: ['sdraw'] };
const HOUSE_FILTER = { name: 'HouseRotator project', extensions: ['json'] };

/** Shapes a HouseRotator project can't hold (it only has walls, doors/windows and rooms). */
function sdrawOnlyCount() {
  return app.doc.shapes.filter((s) => s.type !== 'wall' && s.type !== 'opening' && s.type !== 'room').length;
}

function serialise(format: 'sdraw' | 'house'): string {
  if (format === 'sdraw') return JSON.stringify(app.doc, null, 1);
  return JSON.stringify(toHouseProject(app.doc, baseName()).project, null, 2);
}

/** HouseRotator files keep walls, openings and rooms only: say what would be lost. */
async function houseFormatChoice(): Promise<'house' | 'sdraw' | 'cancel'> {
  const n = sdrawOnlyCount();
  if (!n) return 'house';
  return (await choose('Save as a HouseRotator project?',
    `A HouseRotator project only keeps walls, doors, windows and rooms. ${n} other shape${n === 1 ? '' : 's'} ` +
    '(dimensions, text, lines…) and the layers would not be saved in it.\n\nAn SDraw drawing (.sdraw) keeps everything.', [
      { label: 'Cancel', value: 'cancel' as const },
      { label: 'Save .house.json anyway', value: 'house' as const, danger: true },
      { label: 'Save as .sdraw', value: 'sdraw' as const, primary: true },
    ])) ?? 'cancel';
}

/** Make sure unsaved work is dealt with. Returns false if the user cancelled. */
export async function confirmDiscard(): Promise<boolean> {
  closeTextEditor(true);
  if (!isDirty()) return true;
  const choice = await askUnsaved(app.fileName);
  if (choice === 'cancel') return false;
  if (choice === 'save') return save(false);
  return true;
}

export async function save(as: boolean): Promise<boolean> {
  closeTextEditor(true);
  try {
    // Plain Save of a .house.json keeps that format, unless the user would rather not lose content.
    if (!as && app.filePath && app.fileFormat === 'house') {
      const choice = await houseFormatChoice();
      if (choice === 'cancel') return false;
      if (choice === 'sdraw') return save(true);
      const res = await saveFile(app.filePath, app.fileName, serialise('house'));
      if (!res) return false;
      markSaved(res.path, res.name);
      toast(`Saved “${res.name}”`, 2500);
      return true;
    }
    if (desktop) {
      const target = as || !app.filePath
        ? await desktop.chooseSavePath(`${baseName()}.sdraw`, [SDRAW_FILTER, HOUSE_FILTER])
        : { path: app.filePath, name: app.fileName };
      if (!target) return false;
      const format = /\.json$/i.test(target.path) ? 'house' : 'sdraw';
      if (format === 'house') {
        const choice = await houseFormatChoice();
        if (choice === 'cancel') return false;
        if (choice === 'sdraw') return save(true);
      }
      const res = await desktop.saveFile(target.path, serialise(format));
      app.fileFormat = format;
      markSaved(res.path, res.name);
      toast(`Saved “${res.name}”`, 2500);
      return true;
    }
    const res = await saveFile(null, `${baseName()}.sdraw`, serialise('sdraw'));
    if (!res) return false;
    app.fileFormat = 'sdraw';
    markSaved(res.path, res.name);
    toast(`Saved “${res.name}”`, 2500);
    return true;
  } catch (e) {
    await showError(`Could not save: ${(e as Error).message}`);
    return false;
  }
}

export function openData(data: string, path: string | null, name: string) {
  try {
    const raw = JSON.parse(data);
    if (raw && raw.app === 'sdraw') {
      loadDoc(validateDoc(raw), path, name);
      app.fileFormat = 'sdraw';
    } else if (raw && Array.isArray(raw.levels)) {
      // A HouseRotator project: checked with HouseRotator's own loader, then converted.
      const { project, warnings } = validateProject(raw);
      loadDoc(fromHouseProject(project), path, name);
      app.fileFormat = 'house';
      if (warnings.length) showError(`Opened “${name}” with some problems fixed:\n• ${warnings.slice(0, 8).join('\n• ')}`);
    } else {
      throw new Error('This is not an SDraw drawing or a HouseRotator project.');
    }
    zoomToFit();
  } catch (e) {
    showError(`Could not open “${name}”: ${(e as Error).message}`);
  }
}

export async function openPath(path: string) {
  if (!desktop || !(await confirmDiscard())) return;
  try {
    const f = await desktop.readFile(path);
    openData(f.data, f.path, f.name);
  } catch (e) {
    showError(`Could not open the file: ${(e as Error).message}`);
  }
}

async function open() {
  if (!(await confirmDiscard())) return;
  const f = await openFile();
  if (f) openData(f.data, f.path, f.name);
}

/** Open one of HouseRotator's sample houses as a new, unsaved drawing. */
async function openSample(id: string) {
  if (!(await confirmDiscard())) return;
  const { listSamples } = await import('./hr/core/samples');
  const sample = listSamples().find((x) => x.id === id);
  if (!sample) return;
  loadDoc(fromHouseProject(sample.load()), null, `${sample.name}.sdraw`);
  app.fileFormat = 'sdraw';
  zoomToFit();
}

/** Say where an export went (nothing if the user cancelled the save dialog). */
const exported = (res: { name: string } | null, note = '') => { if (res) toast(`Exported “${res.name}”${note}`, 3000); };

async function exportAs(kind: 'svg' | 'png') {
  closeTextEditor(true);
  // Plans export the storey being edited.
  const level = app.doc.levels.length > 1 ? ` (${app.doc.levels.find((l) => l.id === app.doc.activeLevel)?.name})` : '';
  try {
    if (kind === 'svg') {
      exported(await exportFile(`${baseName()}.svg`, toSVG(app.doc), { name: 'SVG image', extensions: ['svg'] }, 'image/svg+xml'), level);
    } else {
      const { data, dpi } = await toPNG(app.doc, 200);
      exported(await exportFile(`${baseName()}.png`, data, { name: 'PNG image', extensions: ['png'] }, 'image/png'),
        dpi < 200 ? `${level} at ${dpi} dpi (large drawing)` : level);
    }
  } catch (e) {
    showError(`Export failed: ${(e as Error).message}`);
  }
}

/** Show the 3D view beside the plan, on its own, or not at all. */
export async function setView3d(mode: 'off' | 'split' | 'only') {
  app.view3d = mode;
  const main = document.getElementById('main')!;
  main.classList.toggle('split3d', mode === 'split');
  main.classList.toggle('only3d', mode === 'only');
  changed();
  if (mode !== 'off') {
    try {
      (await import('./house3d/panel')).show();
    } catch (e) {
      showError(`Could not start the 3D view: ${(e as Error).message}`);
    }
  }
}

async function exportHouse() {
  closeTextEditor(true);
  try {
    const { project } = toHouseProject(app.doc, baseName());
    exported(await exportFile(`${baseName()}.house.json`, JSON.stringify(project, null, 2),
      { name: 'HouseRotator project', extensions: ['json'] }, 'application/json'));
  } catch (e) {
    showError(`Export failed: ${(e as Error).message}`);
  }
}

async function exportGlb() {
  closeTextEditor(true);
  try {
    const { houseToGLB } = await import('./house3d/viewer');
    const { project, plainOpenings } = toHouseProject(app.doc, baseName());
    const glb = await houseToGLB(project, { showRoof: true, plainOpenings });
    exported(await exportFile(`${baseName()}.glb`, new Uint8Array(glb), { name: '3D model (glTF binary)', extensions: ['glb'] }, 'model/gltf-binary'));
  } catch (e) {
    showError(`3D export failed: ${(e as Error).message}`);
  }
}

const inField = () => {
  const el = document.activeElement;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
};

/** Edit commands go to the focused text field instead of the drawing when one is focused. */
function editCmd(cmd: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll', fn: () => void) {
  if (inField()) {
    if (desktop) desktop.nativeEdit(cmd);
    else document.execCommand(cmd);
    return;
  }
  fn();
}

export async function run(cmd: string) {
  if (cmd.startsWith('tool:')) return setTool(cmd.slice(5) as ToolName);
  if (cmd.startsWith('sample:')) return openSample(cmd.slice(7));
  if (cmd.startsWith('perf:')) {
    const m = cmd.slice(5) as PerfMode;
    setPerfMode(m);
    toast(m === 'low' ? 'Performance: saving memory and power.' : m === 'high' ? 'Performance: best quality.' : 'Performance: automatic.', 2500);
    return;
  }
  switch (cmd) {
    case 'new': if (await confirmDiscard()) { newDocument(); zoomToFit(); } return;
    case 'open': return open();
    case 'save': return void save(false);
    case 'saveAs': return void save(true);
    case 'exportSvg': return exportAs('svg');
    case 'exportPng': return exportAs('png');
    case 'close': if (await confirmDiscard()) desktop?.closeWindow(); return;
    case 'undo': return editCmd('undo', () => { closeTextEditor(true); undo(); });
    case 'redo': return editCmd('redo', redo);
    case 'cut': return editCmd('cut', cutSelection);
    case 'copy': return editCmd('copy', copySelection);
    case 'paste': return editCmd('paste', paste);
    case 'selectAll': return editCmd('selectAll', () => { setTool('select'); selectAll(); });
    case 'duplicate': return duplicate();
    case 'delete': return deleteSelection();
    case 'deselect': return select([]);
    case 'front': return arrange('front');
    case 'back': return arrange('back');
    case 'zoomIn': return zoomBy(1.25);
    case 'zoomOut': return zoomBy(0.8);
    case 'zoomFit': return zoomToFit();
    case 'zoomSelection': return zoomToFit(true);
    case 'zoomActual': return zoomActualSize();
    case 'toggleGrid': app.showGrid = !app.showGrid; return changed();
    case 'view3d': return setView3d(app.view3d === 'off' ? 'split' : 'off');
    case 'view3dOnly': return setView3d(app.view3d === 'only' ? 'split' : 'only');
    case 'importPdf': return (await import('./imports')).importPlan('pdf');
    case 'importImage': return (await import('./imports')).importPlan('image');
    case 'importDxf': return (await import('./imports')).importPlan('dxf');
    case 'importAny': return (await import('./imports')).importPlan();
    case 'exportHouse': return exportHouse();
    case 'exportGlb': return exportGlb();
    case 'toggleSnap': app.snap.grid = !app.snap.grid; return changed();
    case 'shortcuts': return (await import('./help')).showShortcuts();
  }
}
