import { useEffect } from 'react';
import { useDialogs } from './dialogs';
import { listSamples } from '../core/samples';
import { useStore } from '../core/store';
import { importPlan, loadSample, openProject, readAutosave, restoreAutosave } from './actions';

export default function WelcomeDialog() {
  const setWelcomeOpen = useStore((s) => s.setWelcomeOpen);
  const auto = readAutosave();
  const close = () => setWelcomeOpen(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useDialogs.getState().confirm && !useDialogs.getState().dxf && !useDialogs.getState().pdfImport) close();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="modal-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal welcome" role="dialog" aria-label="Welcome">
        <button className="icon-btn welcome-close" aria-label="Close welcome" title="Close (Esc)" onClick={close}>×</button>
        <h2>Welcome to HouseRotator</h2>
        <p className="dim">Load your plans, see the house in 3D, and try out changes.</p>
        <div className="cards">
          {listSamples().map((s) => (
            <button key={s.id} className="card" onClick={() => void loadSample(s.id)}>
              <strong>Open sample: {s.name}</strong><span>{s.description}</span>
            </button>
          ))}
          <button className="card" onClick={() => { close(); void importPlan(); }}>
            <strong>Import a plan</strong><span>PDF house plans are read automatically into a 3D model. Images and DXF files can be traced or imported.</span>
          </button>
          <button className="card" onClick={() => setWelcomeOpen(false)}>
            <strong>Start blank</strong><span>Draw a house from scratch.</span>
          </button>
          <button className="card" onClick={() => void openProject()}>
            <strong>Open project...</strong><span>A .house.json file saved earlier.</span>
          </button>
          {auto && (
            <button className="card" onClick={() => void restoreAutosave()}>
              <strong>Restore last session</strong><span>Autosaved {new Date(auto.savedAt).toLocaleString()}: {auto.project.name}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
