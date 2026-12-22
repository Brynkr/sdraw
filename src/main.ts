import './style.css';
import { app, changed, markSaved, moveSelection, isDirty } from './app';
import { initCanvas, setSpaceDown, zoomToFit, onContextMenu } from './canvas';
import { openCanvasMenu } from './contextmenu';
import { initUI, routeToMeasure, TOOL_KEYS } from './ui';
import { currentTool, setTool, closeTextEditor } from './tools';
import { run, openPath, openData, confirmDiscard } from './commands';
import { desktop, isMac } from './platform';
import { effectiveGrid } from './snap';
import { offerRestore, startAutosave } from './autosave';
import { perfMode } from './perf';

document.documentElement.classList.add(isMac ? 'mac' : 'not-mac');
if (desktop) document.documentElement.classList.add('desktop');

initUI();
initCanvas();
onContextMenu(openCanvasMenu);
// Start with a fresh, clean drawing; keep last session's autosaved copy until the user decides.
markSaved(null, 'Untitled', false);
setTool('select');

const inField = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

/** Shortcuts with Ctrl/Cmd. In the desktop app the native menu owns these. */
const MOD_KEYS: Record<string, string> = {
  n: 'new', o: 'open', s: 'save', z: 'undo', y: 'redo', x: 'cut', c: 'copy', v: 'paste', d: 'duplicate', a: 'selectAll',
  '=': 'zoomIn', '+': 'zoomIn', '-': 'zoomOut', '0': 'zoomFit', '1': 'zoomActual', '2': 'zoomSelection', "'": 'toggleGrid',
};

window.addEventListener('keydown', (e) => {
  if (e.key === ' ' && !inField(e.target)) {
    setSpaceDown(true);
    e.preventDefault();
    return;
  }
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod) {
    if (desktop) return; // handled by the application menu accelerators
    let cmd = MOD_KEYS[e.key.toLowerCase()];
    if (e.key.toLowerCase() === 'z' && e.shiftKey) cmd = 'redo';
    if (e.key.toLowerCase() === 's' && e.shiftKey) cmd = 'saveAs';
    if (cmd && !(inField(e.target) && ['cut', 'copy', 'paste', 'selectAll', 'undo', 'redo'].includes(cmd))) {
      e.preventDefault();
      run(cmd);
    }
    return;
  }
  if (inField(e.target)) return;
  if (e.key === '?' || e.key === 'F1') {
    e.preventDefault();
    run('shortcuts');
    return;
  }
  if (e.key === 'F3') {
    e.preventDefault();
    run(e.shiftKey ? 'view3dOnly' : 'view3d');
    return;
  }
  const tool = currentTool();
  if (tool.key(e)) { e.preventDefault(); return; }
  if (routeToMeasure(e)) return;

  if (e.key === 'Escape') {
    if (!tool.cancel() && app.tool !== 'select') setTool('select');
    e.preventDefault();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && app.sel.size) {
    e.preventDefault();
    run('delete');
    return;
  }
  if (e.key.startsWith('Arrow') && app.sel.size) {
    e.preventDefault();
    const step = effectiveGrid(app.view.z) * (e.shiftKey ? 10 : 1);
    const d = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } }[e.key];
    if (d) moveSelection(d);
    return;
  }
  if (!e.altKey && !e.shiftKey) {
    const t = TOOL_KEYS[e.key.toLowerCase()];
    if (t) { setTool(t); e.preventDefault(); }
  }
});

window.addEventListener('keyup', (e) => {
  if (e.key === ' ') setSpaceDown(false);
});
window.addEventListener('blur', () => setSpaceDown(false));

if (desktop) {
  desktop.onMenu((cmd) => run(cmd));
  desktop.setPerformance(perfMode());
  desktop.onOpenPath((p) => openPath(p));
} else {
  window.addEventListener('beforeunload', (e) => {
    closeTextEditor(true);
    if (isDirty()) e.preventDefault();
  });
}

startAutosave();

requestAnimationFrame(() => {
  zoomToFit();
  changed();
  document.getElementById('canvas')?.focus();
  // Offer back unsaved work from last time, if any.
  void offerRestore().then(() => document.getElementById('canvas')?.focus());
});

// Drop a drawing to open it, or a PDF/image/DXF to import it.
window.addEventListener('dragover', (e) => { e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  if (/\.(sdraw|json)$/i.test(f.name)) {
    const text = await f.text();
    if (await confirmDiscard()) openData(text, null, f.name);
  } else {
    (await import('./imports')).importData(f.name, await f.arrayBuffer());
  }
});
