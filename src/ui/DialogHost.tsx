import { useEffect, useMemo, useState } from 'react';
import { getViewer } from '../core/bridge';
import { getActiveLevel, useStore } from '../core/store';
import { DXF_UNITS, dxfToWalls, guessDxfUnits, listDxfLayers, type DxfUnit } from '../io/dxf';
import { useDialogs } from './dialogs';
import { NumField } from './fields';
import { Toaster, toast, errorMessage } from './toast';
import PdfImportDialog from './PdfImportDialog';

function DxfDialog({ text, fileName }: { text: string; fileName: string }) {
  const close = useDialogs((s) => s.closeDxf);
  const parsed = useMemo(() => {
    try { return { layers: listDxfLayers(text), units: guessDxfUnits(text), error: '' }; }
    catch (e) { return { layers: [], units: 'mm' as DxfUnit, error: errorMessage(e) }; }
  }, [text]);
  const [units, setUnits] = useState<DxfUnit>(parsed.units);
  const [checked, setChecked] = useState<Set<string>>(() => new Set(parsed.layers.map((l) => l.name)));
  const level = useStore(getActiveLevel);
  const [thickness, setThickness] = useState(0.2);
  const [height, setHeight] = useState(level.height);

  const walls = useMemo(() => {
    if (parsed.error) return [];
    try { return dxfToWalls(text, { units, layers: [...checked], thickness, height }); } catch { return []; }
  }, [text, units, checked, thickness, height, parsed.error]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [close]);

  const doImport = () => {
    if (!walls.length) return;
    useStore.getState().addWalls(walls);
    useStore.getState().setWelcomeOpen(false);
    if (useStore.getState().ui.viewMode === '3d') useStore.getState().setViewMode('split');
    close();
    toast.success(`Imported ${walls.length} walls.`);
    setTimeout(() => { getViewer()?.fit(); window.dispatchEvent(new Event('hr:fit-plan')); }, 150);
  };
  const toggle = (n: string) => setChecked((c) => { const x = new Set(c); if (x.has(n)) x.delete(n); else x.add(n); return x; });

  return (
    <div className="modal-backdrop top-modal">
      <div className="modal dialog" role="dialog" aria-label="Import DXF">
        <h2>Import DXF</h2>
        <p className="dim">{fileName}</p>
        {parsed.error ? <p className="error-text">{parsed.error}</p> : (
          <>
            <label className="field"><span className="field-label">Drawing units</span>
              <select value={units} onChange={(e) => setUnits(e.target.value as DxfUnit)} aria-label="Drawing units">
                {DXF_UNITS.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
              </select>
            </label>
            <div className="field field-wide">
              <span className="field-label">Layers</span>
              <div className="layer-list">
                {parsed.layers.length === 0 && <span className="dim">No lines found in this drawing.</span>}
                {parsed.layers.map((l) => (
                  <label key={l.name} className="check"><input type="checkbox" checked={checked.has(l.name)} onChange={() => toggle(l.name)} /> {l.name} <span className="dim">({l.count})</span></label>
                ))}
              </div>
            </div>
            <NumField label="Wall thickness" value={thickness} min={0.05} max={1} onCommit={setThickness} />
            <NumField label="Wall height" value={height} min={0.5} max={10} onCommit={setHeight} />
            <p className="dim">{walls.length} walls will be added to "{level.name}".</p>
          </>
        )}
        <div className="dialog-actions">
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={!walls.length} onClick={doImport}>Import {walls.length || ''} walls</button>
        </div>
      </div>
    </div>
  );
}

function AddLevelDialog() {
  const setOpen = useDialogs((s) => s.setAddLevel);
  const count = useStore((s) => s.doc.project.levels.length);
  const [name, setName] = useState(`Level ${count + 1}`);
  const [copy, setCopy] = useState(true);
  const ok = () => { useStore.getState().addLevel({ name: name.trim() || undefined, copyWallsFromBelow: copy }); setOpen(false); };
  return (
    <div className="modal-backdrop top-modal">
      <div className="modal dialog" role="dialog" aria-label="Add level">
        <h2>Add level</h2>
        <label className="field"><span className="field-label">Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') setOpen(false); }} />
        </label>
        <label className="check"><input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} /> Copy walls from the level below</label>
        <div className="dialog-actions">
          <button onClick={() => setOpen(false)}>Cancel</button>
          <button className="primary" onClick={ok}>Add level</button>
        </div>
      </div>
    </div>
  );
}

function ConfirmDialog() {
  const c = useDialogs((s) => s.confirm)!;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); c.resolve(false); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); c.resolve(true); }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [c]);
  return (
    <div className="modal-backdrop confirm-modal" onPointerDown={(e) => { if (e.target === e.currentTarget) c.resolve(false); }}>
      <div className="modal dialog" role="alertdialog" aria-label={c.title}>
        <h2>{c.title}</h2>
        <p>{c.message}</p>
        <div className="dialog-actions">
          <button onClick={() => c.resolve(false)}>Cancel</button>
          <button autoFocus className={c.danger ? 'primary danger-btn' : 'primary'} onClick={() => c.resolve(true)}>{c.confirmLabel ?? 'OK'}</button>
        </div>
      </div>
    </div>
  );
}

/** Always-mounted host for global dialogs and toasts (rendered by Toolbar). */
export default function DialogHost() {
  const dxf = useDialogs((s) => s.dxf);
  const addLevel = useDialogs((s) => s.addLevel);
  const confirm = useDialogs((s) => s.confirm);
  const pdfImport = useDialogs((s) => s.pdfImport);
  return (
    <>
      {pdfImport && <PdfImportDialog state={pdfImport} />}
      {dxf && <DxfDialog text={dxf.text} fileName={dxf.fileName} />}
      {addLevel && <AddLevelDialog />}
      {confirm && <ConfirmDialog />}
      <Toaster />
    </>
  );
}
