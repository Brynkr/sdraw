import { getViewer } from '../core/bridge';
import { useStore } from '../core/store';
import { listSamples } from '../core/samples';
import { ProjectParseError } from '../core/validate';
import { getPlatform } from '../platform';
import { deserializeProjectBytes, projectFileName, serializeProject } from '../io/projectFile';
import { imageToUnderlay, mimeFromName, stripExtension } from '../io/image';
import { pdfToUnderlay } from '../io/pdf';
import { buildProjectFromDetection, type DetectedView } from '../io/plandetect';
import { PdfRenderer, detectInBrowser } from '../io/plandetect/browser';
import { clearAutosave, readAutosave } from '../io/autosave';
import { toast, errorMessage } from './toast';
import { useDialogs, confirmDialog } from './dialogs';
import { isProjectEmpty } from '../core/defaults';

const st = () => useStore.getState();

/** Ask before discarding unsaved changes. Returns true when it is OK to continue. */
export async function confirmDiscard(): Promise<boolean> {
  const { dirty, project } = st().doc;
  if (!dirty || isProjectEmpty(project)) return true;
  return confirmDialog({
    title: 'Discard unsaved changes?',
    message: 'You have unsaved changes in the current project. Continue and discard them?',
    confirmLabel: 'Discard changes',
    danger: true,
  });
}

export async function newProject(): Promise<void> {
  if (!(await confirmDiscard())) return;
  st().newProject();
  st().setWelcomeOpen(false);
}

function applyLoaded(project: ReturnType<typeof deserializeProjectBytes>['project'], warnings: string[], path?: string) {
  st().loadProject(project, path);
  st().setWelcomeOpen(false);
  if (warnings.length) toast.info(`Opened with ${warnings.length} warning${warnings.length === 1 ? '' : 's'}: ${warnings[0]}`);
  setTimeout(() => { getViewer()?.fit(); window.dispatchEvent(new Event('hr:fit-plan')); }, 150);
}

export async function openProject(): Promise<void> {
  if (!(await confirmDiscard())) return;
  try {
    const f = await getPlatform().openFile({ accept: ['.json'], description: 'HouseRotator project' });
    if (!f) return;
    const { project, warnings } = deserializeProjectBytes(f.data);
    applyLoaded(project, warnings, f.path);
  } catch (e) {
    toast.error(e instanceof ProjectParseError ? e.message : `Could not open the file: ${errorMessage(e)}`);
  }
}

export async function loadSample(id: string): Promise<void> {
  if (!(await confirmDiscard())) return;
  const s = listSamples().find((x) => x.id === id);
  if (!s) return;
  try {
    applyLoaded(s.load(), []);
  } catch (e) {
    toast.error(`Could not load the sample: ${errorMessage(e)}`);
  }
}

export async function restoreAutosave(): Promise<void> {
  const a = readAutosave();
  if (!a) { toast.error('No autosaved session found.'); return; }
  if (!(await confirmDiscard())) return;
  applyLoaded(a.project, []);
  toast.success('Restored your last session.');
}

export { readAutosave, clearAutosave };

export async function saveProject(saveAs = false): Promise<boolean> {
  const { project, filePath } = st().doc;
  try {
    const r = await getPlatform().saveFile({
      suggestedName: projectFileName(project.name),
      data: serializeProject(project),
      mimeType: 'application/json',
      path: saveAs ? undefined : filePath,
      filters: [{ name: 'HouseRotator project', extensions: ['json'] }],
    });
    if (!r) return false;
    st().markSaved(r.path);
    toast.success(getPlatform().isDesktop ? 'Project saved.' : 'Project downloaded.');
    return true;
  } catch (e) {
    toast.error(`Could not save: ${errorMessage(e)}`);
    return false;
  }
}

/* ------------------------------- exports -------------------------------- */

async function exportBlob(kind: string, ext: string, mime: string, make: (v: NonNullable<ReturnType<typeof getViewer>>) => Promise<Blob | ArrayBuffer>) {
  const v = getViewer();
  if (!v) { toast.error('The 3D view is hidden. Switch to 3D or Split view to export.'); return; }
  try {
    const data = await make(v);
    const stem = projectFileName(st().doc.project.name).replace(/\.house\.json$/, '');
    const r = await getPlatform().saveFile({
      suggestedName: `${stem}.${ext}`,
      data,
      mimeType: mime,
      filters: [{ name: kind, extensions: [ext] }],
    });
    if (r) toast.success(`${kind} exported.`);
  } catch (e) {
    toast.error(`${kind} export failed: ${errorMessage(e)}`);
  }
}
export const exportPng = () => exportBlob('PNG screenshot', 'png', 'image/png', (v) => v.screenshot());
export const exportGlb = () => exportBlob('GLB model', 'glb', 'model/gltf-binary', (v) => v.exportGLB());

/* ------------------------------- imports -------------------------------- */

const extOf = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '');

async function addUnderlayFrom(make: () => Promise<Parameters<ReturnType<typeof useStore.getState>['addUnderlay']>[0]>) {
  try {
    toast.info('Importing plan...');
    const u = await make();
    const id = st().addUnderlay(u);
    st().setWelcomeOpen(false);
    if (st().ui.viewMode === '3d') st().setViewMode('split');
    st().startCalibration(id);
    toast.info('Plan imported. Click two points of known distance to set the scale.');
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

/** Open a picker and import by file type (image / PDF / DXF). */
export async function importPlan(only?: 'image' | 'pdf' | 'dxf'): Promise<void> {
  const accept = only === 'image' ? ['image/*'] : only === 'pdf' ? ['.pdf'] : only === 'dxf' ? ['.dxf'] : ['.pdf', '.dxf', 'image/*'];
  try {
    const f = await getPlatform().openFile({ accept, description: 'Plans' });
    if (!f) return;
    const ext = extOf(f.name);
    if (ext === 'pdf') await importPdf(f.name, f.data);
    else if (ext === 'dxf') {
      useDialogs.getState().openDxf(new TextDecoder('utf-8').decode(f.data), f.name);
    } else if (mimeFromName(f.name)) await addUnderlayFrom(() => imageToUnderlay(f.name, f.data));
    else toast.error(`Unsupported file type ".${ext}". Use PDF, PNG, JPEG or DXF.`);
  } catch (e) {
    toast.error(`Import failed: ${errorMessage(e)}`);
  }
}

/* ------------------------- PDF plan detection ------------------------- */

/** Scan a PDF for floor plans and open the review dialog. */
export async function importPdf(name: string, data: ArrayBuffer): Promise<void> {
  const dlg = useDialogs.getState();
  dlg.openPdfImport(name, data);
  try {
    const result = await detectInBrowser(data, (p) => {
      if (useDialogs.getState().pdfImport?.data === data) useDialogs.getState().setPdfImport({ message: p.message });
    });
    const cur = useDialogs.getState().pdfImport;
    if (!cur || cur.data !== data) return; // cancelled
    useDialogs.getState().setPdfImport({ result, phase: result.views.length ? 'review' : 'empty' });
  } catch (e) {
    if (useDialogs.getState().pdfImport?.data === data) useDialogs.getState().setPdfImport({ phase: 'error', error: errorMessage(e) });
  }
}

/** Build the 3D project from the reviewed views (bottom -> top). */
export async function createFromDetection(views: DetectedView[], wallHeight: number): Promise<void> {
  const dlg = useDialogs.getState();
  const cur = dlg.pdfImport;
  if (!cur?.result || !views.length) return;
  if (!(await confirmDiscard())) return;
  dlg.setPdfImport({ phase: 'building', message: 'Building the 3D model...' });
  const renderer = new PdfRenderer(cur.data);
  try {
    let underlays;
    try { underlays = await renderer.underlays(views); } catch { underlays = undefined; toast.info('Could not render the plan images; the model has no tracing underlays.'); }
    const project = buildProjectFromDetection(cur.result, { viewIds: views.map((v) => v.id) }, { projectName: stripExtension(cur.name), wallHeight, underlays });
    st().loadProject(project);
    st().setWelcomeOpen(false);
    dlg.closePdfImport();
    if (st().ui.viewMode === '3d') st().setViewMode('split');
    setTimeout(() => { getViewer()?.fit(); window.dispatchEvent(new Event('hr:fit-plan')); }, 200);
    const n = (f: (l: (typeof project.levels)[number]) => number) => project.levels.reduce((s, l) => s + f(l), 0);
    toast.success(`Created ${project.levels.length} level${project.levels.length === 1 ? '' : 's'}: ${n((l) => l.walls.length)} walls, ${n((l) => l.openings.length)} openings, ${n((l) => l.rooms.length)} rooms. Check the result against the underlay; use "Move level" if a floor is misaligned.`);
  } catch (e) {
    dlg.setPdfImport({ phase: 'review' });
    toast.error(`Could not create the model: ${errorMessage(e)}`);
  } finally {
    renderer.destroy();
  }
}

/** The manual route: one PDF page as a tracing underlay, then calibrate. */
export async function pdfUnderlayInstead(name: string, data: ArrayBuffer, page: number): Promise<void> {
  useDialogs.getState().closePdfImport();
  await addUnderlayFrom(() => pdfToUnderlay(name, data, page));
}
