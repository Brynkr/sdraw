// Importing plans: images and PDF pages as tracing underlays, DXF lines as walls,
// and automatic floor-plan detection from CAD-exported PDFs (HouseRotator's detector).
// pdf.js and the detector are loaded only when a PDF is imported.

import { app, mutate, changed, loadDoc, isDirty, select } from './app';
import { newId, activeLevelOf, type Underlay, type WallShape } from './model';
import { openModal, toast } from './dialog';
import { openBinary, askUnsaved, showError } from './platform';
import { startCalibration } from './tools';
import { zoomToFit } from './canvas';
import { formatField, parseLen, formatLen } from './units';
import { fromHouseProject } from './house3d/adapter';
import type { NewUnderlay } from './hr/io/image';
import type { DetectedView, DetectionResult } from './hr/io/plandetect';

const MM = 1000;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ext = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';

/** Put a HouseRotator underlay (metres) on the active storey, then ask for its scale. */
function addUnderlay(u: NewUnderlay) {
  const id = newId();
  mutate(() => {
    const nu: Underlay = {
      id, level: app.doc.activeLevel, name: u.name, dataUrl: u.dataUrl, pixelWidth: u.pixelWidth, pixelHeight: u.pixelHeight,
      mmPerPixel: u.metersPerPixel * MM, x: u.position.x * MM, y: u.position.y * MM, rotation: u.rotationDeg, opacity: u.opacity, visible: true,
    };
    app.doc.underlays.push(nu);
  });
  select([]);
  zoomToFit();
  startCalibration(id);
  toast('Underlay added. Click two points a known distance apart, then type that distance to set its scale.', 7000);
}

export async function importPlan(only?: 'pdf' | 'image' | 'dxf') {
  const filters = only === 'pdf' ? [{ name: 'PDF', extensions: ['pdf'] }]
    : only === 'image' ? [{ name: 'Images and PDF', extensions: ['png', 'jpg', 'jpeg', 'pdf'] }]
      : only === 'dxf' ? [{ name: 'DXF drawing', extensions: ['dxf'] }]
        : [{ name: 'Plans (PDF, image, DXF)', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'dxf'] }];
  let f: { name: string; data: ArrayBuffer } | null;
  try {
    f = await openBinary('Import plan', filters);
  } catch (e) {
    return showError(`Could not read the file: ${errText(e)}`);
  }
  if (!f) return;
  return importData(f.name, f.data, only);
}

/** Import file contents by type (also used for files dropped on the window). */
export async function importData(name: string, data: ArrayBuffer, only?: 'pdf' | 'image' | 'dxf') {
  const f = { name, data };
  try {
    const e = ext(f.name);
    if (e === 'dxf') return dxfDialog(new TextDecoder('utf-8').decode(f.data), f.name);
    if (e === 'pdf') {
      // "Image or PDF page" means trace it; otherwise try to read the plans automatically.
      if (only === 'image') return pdfPageDialog(f.name, f.data);
      return pdfDetectDialog(f.name, f.data);
    }
    if (e === 'png' || e === 'jpg' || e === 'jpeg') {
      const { imageToUnderlay } = await import('./hr/io/image');
      return addUnderlay(await imageToUnderlay(f.name, f.data));
    }
    showError(`Unsupported file type “.${e}”. Use PDF, PNG, JPEG or DXF.`);
  } catch (err) {
    showError(`Import failed: ${errText(err)}`);
  }
}

// ---------------------------------------------------------------- DXF

function field(label: string, control: HTMLElement) {
  const l = document.createElement('label');
  l.className = 'field';
  const s = document.createElement('span');
  s.textContent = label;
  l.append(s, control);
  return l;
}

async function dxfDialog(text: string, fileName: string) {
  const { DXF_UNITS, dxfToWalls, guessDxfUnits, listDxfLayers } = await import('./hr/io/dxf');
  type Unit = (typeof DXF_UNITS)[number]['id'];
  let layers: { name: string; count: number }[] = [];
  let units: Unit = 'mm';
  let parseError = '';
  try {
    layers = listDxfLayers(text);
    units = guessDxfUnits(text);
  } catch (e) {
    parseError = errText(e);
  }
  const level = activeLevelOf(app.doc);
  const m = openModal('Import DXF drawing', { subtitle: fileName });
  if (parseError) {
    const p = document.createElement('p');
    p.className = 'error-text';
    p.textContent = parseError;
    m.body.append(p);
    m.button('Close', m.close, { primary: true });
    return;
  }
  const checked = new Set(layers.map((l) => l.name));
  const unitSel = document.createElement('select');
  for (const u of DXF_UNITS) unitSel.append(new Option(u.label, u.id, false, u.id === units));
  const list = document.createElement('div');
  list.className = 'check-list';
  if (!layers.length) list.textContent = 'No lines found in this drawing.';
  for (const l of layers) {
    const lab = document.createElement('label');
    lab.className = 'check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = true;
    cb.addEventListener('change', () => { if (cb.checked) checked.add(l.name); else checked.delete(l.name); update(); });
    lab.append(cb, ` ${l.name} (${l.count})`);
    list.append(lab);
  }
  const thick = document.createElement('input');
  thick.value = formatField(app.wallThickness, app.doc.units);
  const height = document.createElement('input');
  height.value = formatField(level.height, app.doc.units);
  const summary = document.createElement('p');
  summary.className = 'note';
  m.body.append(field('Drawing units', unitSel), field('Layers to import as walls', list),
    field('Wall thickness', thick), field('Wall height', height), summary);
  let walls: ReturnType<typeof dxfToWalls> = [];
  const update = () => {
    const t = parseLen(thick.value, app.doc.units), h = parseLen(height.value, app.doc.units);
    try {
      walls = t && h ? dxfToWalls(text, { units: unitSel.value as Unit, layers: [...checked], thickness: t / MM, height: h / MM }) : [];
    } catch { walls = []; }
    summary.textContent = `${walls.length} walls will be added to “${level.name}”.`;
    ok.disabled = !walls.length;
    ok.textContent = `Import ${walls.length || ''} walls`;
  };
  for (const el of [unitSel, thick, height]) el.addEventListener('change', update);
  m.button('Cancel', m.close);
  const ok = m.button('Import', () => {
    mutate(() => {
      const wallsLayer = app.doc.layers.find((l) => l.name === 'Walls')?.id ?? app.doc.activeLayer;
      for (const w of walls) {
        const s: WallShape = {
          id: newId(), type: 'wall', layer: wallsLayer, level: level.id, style: { ...app.styles.wall },
          a: { x: w.start.x * MM, y: w.start.y * MM }, b: { x: w.end.x * MM, y: w.end.y * MM }, thickness: (w.thickness ?? 0.2) * MM,
        };
        if (w.height !== undefined && Math.abs(w.height * MM - level.height) > 1e-6) s.height = w.height * MM;
        app.doc.shapes.push(s);
      }
    });
    m.close();
    zoomToFit();
    toast(`Imported ${walls.length} walls.`);
  }, { primary: true });
  update();
}

// ---------------------------------------------------------------- PDF

function pagePicker(count: number, titles: Map<number, string>, initial: number) {
  const sel = document.createElement('select');
  for (let p = 1; p <= count; p++) sel.append(new Option(`Page ${p}${titles.get(p) ? ` – ${titles.get(p)}` : ''}`, String(p), false, p === initial));
  return sel;
}

/** A PDF page as a tracing underlay. */
async function pdfAsUnderlay(name: string, data: ArrayBuffer, page: number) {
  const { pdfToUnderlay } = await import('./hr/io/pdf');
  addUnderlay(await pdfToUnderlay(name, data, page));
}

/** Pick which page of a PDF to trace. */
async function pdfPageDialog(name: string, data: ArrayBuffer) {
  const { PdfRenderer } = await import('./hr/io/plandetect/browser');
  const r = new PdfRenderer(data);
  let count = 1;
  try { count = await r.pageCount(); } finally { r.destroy(); }
  if (count === 1) return pdfAsUnderlay(name, data, 1);
  const m = openModal('Trace a PDF page', { subtitle: name });
  const sel = pagePicker(count, new Map(), 1);
  m.body.append(field('Page', sel));
  m.button('Cancel', m.close);
  m.button('Use as underlay', () => { m.close(); void pdfAsUnderlay(name, data, parseInt(sel.value)).catch((e) => showError(errText(e))); }, { primary: true });
}

/** Scan a PDF for floor plans and let the user choose which become storeys. */
async function pdfDetectDialog(name: string, data: ArrayBuffer) {
  let cancelled = false;
  const m = openModal('Import plans from PDF', { subtitle: name, wide: true, onClose: () => { cancelled = true; } });
  const status = document.createElement('p');
  status.textContent = 'Loading the PDF reader…';
  const bar = document.createElement('div');
  bar.className = 'progress';
  bar.append(document.createElement('div'));
  m.body.append(status, bar);
  m.button('Cancel', m.close);
  let result: DetectionResult;
  let mod: typeof import('./hr/io/plandetect');
  let browser: typeof import('./hr/io/plandetect/browser');
  try {
    [mod, browser] = await Promise.all([import('./hr/io/plandetect'), import('./hr/io/plandetect/browser')]);
    result = await browser.detectInBrowser(data, (p) => { status.textContent = p.message; });
  } catch (e) {
    if (cancelled) return;
    m.body.replaceChildren(Object.assign(document.createElement('p'), { className: 'error-text', textContent: errText(e) }));
    m.actions.replaceChildren();
    m.button('Close', m.close, { primary: true });
    return;
  }
  if (cancelled) return;
  m.body.replaceChildren();
  m.actions.replaceChildren();
  const titles = new Map(result.sheets.map((s) => [s.page, s.title ?? ''] as [number, string]));
  const firstPage = result.views[0]?.page ?? result.sheets.find((s) => !s.excluded)?.page ?? 1;
  const picker = pagePicker(result.pageCount, titles, firstPage);
  const traceInstead = () => { m.close(); void pdfAsUnderlay(name, data, parseInt(picker.value)).catch((e) => showError(errText(e))); };

  if (!result.views.length) {
    const p = document.createElement('p');
    p.textContent = `No floor plans could be detected (${result.pageCount} sheet${result.pageCount === 1 ? '' : 's'} scanned). `
      + 'Detection needs vector (CAD-exported) drawings; scanned or photographed plans can be traced instead.';
    m.body.append(p, field('Page to trace', picker));
    m.button('Cancel', m.close);
    m.button('Use as tracing underlay', traceInstead, { primary: true });
    return;
  }

  let order = mod.orderViewList(result.views).map((v) => v.id);
  const checked = new Set(mod.defaultSelection(result));
  const thumbs = new Map<string, string>();
  const intro = document.createElement('p');
  intro.className = 'note';
  intro.textContent = `Scanned ${result.pageCount} sheets and found ${result.views.length} plan view${result.views.length === 1 ? '' : 's'}. Choose the floors to build, lowest first.`;
  const warn = result.warnings.map((w) => Object.assign(document.createElement('p'), { className: 'note', textContent: w }));
  const list = document.createElement('ul');
  list.className = 'pdf-views';
  const height = document.createElement('input');
  height.value = formatField(2400, app.doc.units);
  const roofNote = document.createElement('p');
  roofNote.className = 'note';
  roofNote.textContent = `Roof: ${result.roof?.hip ? 'hip' : 'gable'}${result.roof?.pitchDeg != null ? `, ${result.roof.pitchDeg}° pitch (from the drawings)` : ''}. `
    + 'Each storey keeps its part of the PDF as a tracing underlay. Detection can miss or mislabel walls, so check the result.';
  const byId = (id: string) => result.views.find((v) => v.id === id)!;
  const render = () => {
    list.replaceChildren();
    const selected = order.filter((id) => checked.has(id));
    order.forEach((id, i) => {
      const v: DetectedView = byId(id);
      const on = checked.has(id);
      const li = document.createElement('li');
      li.className = `pdf-view${on ? ' on' : ''}`;
      const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: on });
      cb.addEventListener('change', () => { if (cb.checked) checked.add(id); else checked.delete(id); render(); });
      const img = thumbs.get(id) ? Object.assign(document.createElement('img'), { src: thumbs.get(id) }) : Object.assign(document.createElement('div'), { className: 'thumb' });
      const info = document.createElement('div');
      info.className = 'info';
      const lines = [
        `<strong>${v.viewTitle ?? 'Untitled plan'}</strong>`,
        `Sheet ${v.page}: ${v.sheetTitle || 'untitled'} · scale ${v.scale ? `1:${v.scale}` : '?'}${v.scaleAssumed ? ' (assumed)' : ''}`,
        `${formatLen(v.size.w * MM, app.doc.units)} × ${formatLen(v.size.h * MM, app.doc.units)} · ${v.counts.walls} walls, ${v.counts.doors} doors, ${v.counts.windows} windows, ${v.counts.rooms} rooms`,
        ...v.warnings,
      ];
      for (const [k, t] of lines.entries()) {
        const s = document.createElement('span');
        if (k === 0) s.innerHTML = t; else { s.className = 'note'; s.textContent = t; }
        info.append(s);
      }
      const ord = document.createElement('div');
      ord.className = 'order';
      const up = Object.assign(document.createElement('button'), { textContent: '▲', title: 'Earlier (lower storey)', disabled: i === 0 });
      const down = Object.assign(document.createElement('button'), { textContent: '▼', title: 'Later (higher storey)', disabled: i === order.length - 1 });
      up.onclick = () => { [order[i - 1], order[i]] = [order[i], order[i - 1]]; order = [...order]; render(); };
      down.onclick = () => { [order[i + 1], order[i]] = [order[i], order[i + 1]]; order = [...order]; render(); };
      ord.append(Object.assign(document.createElement('span'), { textContent: on ? `Storey ${selected.indexOf(id) + 1}` : 'Skipped' }), up, down);
      li.append(cb, img, info, ord);
      list.append(li);
    });
    create.disabled = !selected.length;
    create.textContent = `Create drawing${selected.length ? ` (${selected.length} storey${selected.length === 1 ? '' : 's'})` : ''}`;
  };
  const traceRow = document.createElement('div');
  traceRow.className = 'buttons';
  traceRow.append(picker, Object.assign(document.createElement('button'), { textContent: 'Use this page as a tracing underlay instead', onclick: traceInstead }));
  m.body.append(intro, ...warn, list, field('Wall height', height), roofNote, traceRow);
  m.button('Cancel', m.close);
  const create = m.button('Create drawing', async () => {
    const views = order.filter((id) => checked.has(id)).map(byId);
    const wallHeight = (parseLen(height.value, app.doc.units) ?? 2400) / MM;
    if (isDirty()) {
      const choice = await askUnsaved(app.fileName);
      if (choice === 'cancel') return;
      if (choice === 'save' && !(await (await import('./commands')).save(false))) return;
    }
    create.disabled = true;
    create.textContent = 'Building…';
    const renderer = new browser.PdfRenderer(data);
    try {
      let underlays;
      try { underlays = await renderer.underlays(views); } catch { underlays = undefined; }
      const project = mod.buildProjectFromDetection(result, { viewIds: views.map((v) => v.id) }, { projectName: name.replace(/\.pdf$/i, ''), wallHeight, underlays });
      loadDoc(fromHouseProject(project, app.doc.units), null, `${name.replace(/\.pdf$/i, '')}.sdraw`);
      app.fileFormat = 'sdraw';
      app.savedSnapshot = ''; // a new, unsaved drawing
      m.close();
      zoomToFit();
      changed();
      const n = (f: (l: (typeof project.levels)[number]) => number) => project.levels.reduce((s, l) => s + f(l), 0);
      toast(`Created ${project.levels.length} storey${project.levels.length === 1 ? '' : 's'}: ${n((l) => l.walls.length)} walls, `
        + `${n((l) => l.openings.length)} doors/windows, ${n((l) => l.rooms.length)} rooms. Check them against the underlay.`, 9000);
    } catch (e) {
      create.disabled = false;
      create.textContent = 'Create drawing';
      showError(`Could not create the drawing: ${errText(e)}`);
    } finally {
      renderer.destroy();
    }
  }, { primary: true });
  render();
  // Thumbnails arrive one by one.
  const r = new browser.PdfRenderer(data);
  (async () => {
    try {
      for (const v of result.views) {
        if (cancelled) break;
        try { thumbs.set(v.id, await r.thumbnail(v, 220)); render(); } catch { /* optional */ }
      }
    } finally { r.destroy(); }
  })();
}

