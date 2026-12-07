import { useEffect, useState } from 'react';
import { canRedo, canUndo, useStore, type ViewMode } from '../core/store';
import { getViewer, type ViewPreset } from '../core/bridge';
import { getPlatform } from '../platform';
import { startAutosave } from '../io/autosave';
import { Menu } from './Menu';
import DialogHost from './DialogHost';
import { toast } from './toast';
import { listSamples } from '../core/samples';
import {
  exportGlb, exportPng, importPlan, loadSample, newProject, openProject, saveProject,
} from './actions';

const Ico = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const ICONS = {
  new: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5',
  open: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  save: 'M5 4h11l3 3v13H5z M8 4v5h7V4 M8 20v-6h8v6',
  import: 'M12 3v12 M7 10l5 5 5-5 M4 20h16',
  export: 'M12 15V3 M7 8l5-5 5 5 M4 20h16',
  undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3',
  view: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  saveas: 'M5 4h9l5 5v11H5z M9 15h6 M12 12v6',
  snap: 'M4 4h16v16H4z M4 12h16 M12 4v16',
};

function useWindowTitle() {
  const name = useStore((s) => s.doc.project.name);
  const dirty = useStore((s) => s.doc.dirty);
  const filePath = useStore((s) => s.doc.filePath);
  useEffect(() => {
    const file = filePath ? filePath.split(/[\\/]/).pop() : name;
    getPlatform().setTitle(`${dirty ? '● ' : ''}${file} — HouseRotator`);
  }, [name, dirty, filePath]);
}

function useAutosaveEffect() {
  useEffect(() => startAutosave((cb) => {
    let last = useStore.getState().doc.project;
    return useStore.subscribe((s) => {
      if (s.doc.project !== last) { last = s.doc.project; cb(s.doc.project); }
    });
  }), []);
}

function ProjectName() {
  const name = useStore((s) => s.doc.project.name);
  const dirty = useStore((s) => s.doc.dirty);
  const setName = useStore((s) => s.setProjectName);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(name);
  const finish = (ok: boolean) => {
    setEditing(false);
    const t = text.trim();
    if (ok && t && t !== name) setName(t);
  };
  return (
    <div className="project-name">
      {dirty && <span className="dirty-dot" title="Unsaved changes" aria-label="Unsaved changes">●</span>}
      {editing ? (
        <input
          autoFocus
          value={text}
          aria-label="Project name"
          onChange={(e) => setText(e.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(e) => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); }}
        />
      ) : (
        <button className="name-btn" title="Click to rename the project" aria-label={`Project name: ${name}. Click to rename`} onClick={() => { setText(name); setEditing(true); }}>{name}</button>
      )}
    </div>
  );
}

const viewerPreset = (p: ViewPreset) => {
  const v = getViewer();
  if (!v) { toast.info('The 3D view is hidden. Switch to 3D or Split view.'); return; }
  v.setPreset(p);
};

export default function Toolbar() {
  useWindowTitle();
  useAutosaveEffect();
  const undoable = useStore(canUndo);
  const redoable = useStore(canRedo);
  const viewMode = useStore((s) => s.ui.viewMode);
  const snap = useStore((s) => s.ui.snapEnabled);
  const showRoof = useStore((s) => s.ui.showRoof);
  const autoRotate = useStore((s) => s.ui.autoRotate);
  const { undo, redo, setViewMode, setSnapEnabled, setShowRoof, setAutoRotate } = useStore.getState();
  const isDesktop = getPlatform().isDesktop;

  return (
    <>
      <header className="toolbar" role="toolbar" aria-label="Main toolbar">
        <strong className="brand">HouseRotator</strong>
        <div className="tb-group">
          <button className="tb-btn" title="New project" aria-label="New project" onClick={() => void newProject()}><Ico d={ICONS.new} /><span>New</span></button>
          <button className="tb-btn" title="Open project (Ctrl+O)" aria-label="Open project" onClick={() => void openProject()}><Ico d={ICONS.open} /><span>Open</span></button>
          <button className="tb-btn" title="Save (Ctrl+S)" aria-label="Save project" onClick={() => void saveProject(false)}><Ico d={ICONS.save} /><span>Save</span></button>
          <button className="tb-btn" title="Save As (Ctrl+Shift+S)" aria-label="Save project as" onClick={() => void saveProject(true)}><Ico d={ICONS.saveas} /><span>Save As</span></button>
        </div>
        <div className="tb-group">
          <Menu label="Import" title="Import a plan or sample" icon={<Ico d={ICONS.import} />} items={[
            { label: 'Image underlay (PNG / JPEG)...', onSelect: () => void importPlan('image') },
            { label: 'PDF plan (auto-detect)...', onSelect: () => void importPlan('pdf') },
            { label: 'DXF drawing...', onSelect: () => void importPlan('dxf') },
            { label: 'Welcome / Samples...', onSelect: () => useStore.getState().setWelcomeOpen(true) },
            { divider: true, label: '', onSelect: () => {} },
            ...listSamples().map((s) => ({ label: `Sample: ${s.name}`, onSelect: () => void loadSample(s.id) })),
          ]} />
          <Menu label="Export" title="Export" icon={<Ico d={ICONS.export} />} items={[
            { label: 'PNG screenshot', onSelect: () => void exportPng() },
            { label: 'GLB 3D model', onSelect: () => void exportGlb() },
            { label: 'Project JSON (Save As)', onSelect: () => void saveProject(true) },
          ]} />
          <Menu label="View" title="Camera views and display options" icon={<Ico d={ICONS.view} />} items={[
            { label: 'Top', hint: 'T', onSelect: () => viewerPreset('top') },
            { label: 'Isometric', hint: 'I', onSelect: () => viewerPreset('iso') },
            { label: 'Front', onSelect: () => viewerPreset('front') },
            { label: 'Back', onSelect: () => viewerPreset('back') },
            { label: 'Left', onSelect: () => viewerPreset('left') },
            { label: 'Right', onSelect: () => viewerPreset('right') },
            { label: 'Fit to house', hint: 'F', onSelect: () => { window.dispatchEvent(new Event('hr:fit-plan')); const v = getViewer(); if (v) v.fit(); } },
            { divider: true, label: '', onSelect: () => {} },
            { label: showRoof ? 'Hide roof' : 'Show roof', onSelect: () => setShowRoof(!showRoof) },
            { label: autoRotate ? 'Stop auto-rotate' : 'Auto-rotate', onSelect: () => setAutoRotate(!autoRotate) },
          ]} />
        </div>
        <div className="tb-group">
          <button className="tb-btn" disabled={!undoable} title="Undo (Ctrl+Z)" aria-label="Undo" onClick={undo}><Ico d={ICONS.undo} /></button>
          <button className="tb-btn" disabled={!redoable} title="Redo (Ctrl+Y)" aria-label="Redo" onClick={redo}><Ico d={ICONS.redo} /></button>
        </div>
        <div className="seg" role="group" aria-label="View mode">
          {([['2d', '2D', '1'], ['3d', '3D', '2'], ['split', 'Split', '3']] as [ViewMode, string, string][]).map(([m, l, k]) => (
            <button key={m} aria-pressed={viewMode === m} title={`${l} view (${k})`} aria-label={`${l} view`} onClick={() => setViewMode(m)}>{l}</button>
          ))}
        </div>
        <button className={'tb-btn' + (snap ? ' on' : '')} aria-pressed={snap} title="Snap to grid and points" aria-label="Toggle snapping" onClick={() => setSnapEnabled(!snap)}><Ico d={ICONS.snap} /><span>Snap</span></button>
        <div className="tb-spacer" />
        <ProjectName />
        {isDesktop ? null : null}
      </header>
      <DialogHost />
    </>
  );
}
