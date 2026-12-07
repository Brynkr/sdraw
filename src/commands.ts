// Named commands shared by the native menu, keyboard shortcuts and toolbar buttons.

import {
  app, undo, redo, copySelection, cutSelection, paste, duplicate, deleteSelection, selectAll, select, arrange,
  isDirty, markSaved, loadDoc, newDocument, changed, ToolName,
} from './app';
import { validateDoc } from './model';
import { toSVG, toPNG } from './export';
import { zoomBy, zoomToFit, zoomActualSize } from './canvas';
import { setTool, closeTextEditor } from './tools';
import { desktop, openFile, saveFile, exportFile, askUnsaved, showError } from './platform';

const baseName = () => app.fileName.replace(/\.sdraw$/i, '') || 'Untitled';

/** Make sure unsaved work is dealt with. Returns false if the user cancelled. */
async function confirmDiscard(): Promise<boolean> {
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
    const data = JSON.stringify(app.doc, null, 1);
    const res = await saveFile(as ? null : app.filePath, `${baseName()}.sdraw`, data);
    if (!res) return false;
    markSaved(res.path, res.name);
    return true;
  } catch (e) {
    await showError(`Could not save: ${(e as Error).message}`);
    return false;
  }
}

export function openData(data: string, path: string | null, name: string) {
  try {
    loadDoc(validateDoc(JSON.parse(data)), path, name);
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

async function exportAs(kind: 'svg' | 'png') {
  closeTextEditor(true);
  try {
    if (kind === 'svg') {
      await exportFile(`${baseName()}.svg`, toSVG(app.doc), { name: 'SVG image', extensions: ['svg'] }, 'image/svg+xml');
    } else {
      await exportFile(`${baseName()}.png`, await toPNG(app.doc, 200), { name: 'PNG image', extensions: ['png'] }, 'image/png');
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
  const { toHouseProject } = await import('./house3d/adapter');
  const { project } = toHouseProject(app.doc, baseName());
  await exportFile(`${baseName()}.house.json`, JSON.stringify(project, null, 2),
    { name: 'HouseRotator project', extensions: ['json'] }, 'application/json');
}

async function exportGlb() {
  closeTextEditor(true);
  try {
    const [{ toHouseProject }, { houseToGLB }] = await Promise.all([import('./house3d/adapter'), import('./house3d/viewer')]);
    const { project, plainOpenings } = toHouseProject(app.doc, baseName());
    const glb = await houseToGLB(project, { showRoof: true, plainOpenings });
    await exportFile(`${baseName()}.glb`, new Uint8Array(glb), { name: '3D model (glTF binary)', extensions: ['glb'] }, 'model/gltf-binary');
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
    case 'exportHouse': return exportHouse();
    case 'exportGlb': return exportGlb();
    case 'toggleSnap': app.snap.grid = !app.snap.grid; return changed();
  }
}
