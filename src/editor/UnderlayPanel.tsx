import type { ID, Underlay } from '../core/model';
import { useStore } from '../core/store';

interface Props { underlays: Underlay[]; moveId: ID | null; setMoveId: (id: ID | null) => void }

export default function UnderlayPanel({ underlays, moveId, setMoveId }: Props) {
  const updateUnderlay = useStore((s) => s.updateUnderlay);
  const deleteUnderlay = useStore((s) => s.deleteUnderlay);
  const startCalibration = useStore((s) => s.startCalibration);
  if (!underlays.length) return null;
  return (
    <div className="pe-panel pe-underlays" onPointerDown={(e) => e.stopPropagation()}>
      <div className="pe-panel-title">Underlay</div>
      {underlays.map((u) => (
        <div key={u.id} className="pe-underlay">
          <div className="pe-row">
            <label title="Visible">
              <input type="checkbox" checked={u.visible} onChange={(e) => updateUnderlay(u.id, { visible: e.target.checked })} />
              <span className="pe-name" title={u.name}>{u.name}</span>
            </label>
            <button className="pe-btn pe-danger" title="Delete underlay" onClick={() => { if (moveId === u.id) setMoveId(null); deleteUnderlay(u.id); }}>Delete</button>
          </div>
          <div className="pe-row">
            <span>Opacity</span>
            <input type="range" min={0.05} max={1} step={0.05} value={u.opacity}
              onChange={(e) => updateUnderlay(u.id, { opacity: parseFloat(e.target.value) })} />
          </div>
          <div className="pe-row">
            <button className="pe-btn" onClick={() => startCalibration(u.id)}>Recalibrate</button>
            <button className={'pe-btn' + (moveId === u.id ? ' pe-on' : '')} onClick={() => setMoveId(moveId === u.id ? null : u.id)}>
              {moveId === u.id ? 'Done moving' : 'Move'}
            </button>
            <label className="pe-rot">Rot&nbsp;
              <input type="number" step={0.5} value={+u.rotationDeg.toFixed(2)}
                onChange={(e) => { const v = parseFloat(e.target.value); if (isFinite(v)) updateUnderlay(u.id, { rotationDeg: v }); }} />°
            </label>
          </div>
        </div>
      ))}
    </div>
  );
}
