import { useStore } from '../core/store';
import { polygonArea } from '../core/geometry';
import {
  FENCE_HEIGHT_MAX, FENCE_HEIGHT_MIN, FENCE_TYPES, fenceDefaultHeight, sideFence, sideLength, sideName,
} from '../core/site';
import type { FenceType } from '../core/model';
import { NumField } from './fields';

/** Fence type and height for one side of the boundary. */
export function SideFenceFields({ index }: { index: number }) {
  const site = useStore((s) => s.doc.project.site);
  const { setSideFence } = useStore.getState();
  if (!site || index >= site.boundary.length) return null;
  const own = site.boundary[index].fence;
  const spec = sideFence(site, index);
  const label = `${sideName(site, index)} side ${index + 1}`;
  return (
    <>
      <label className="field"><span className="field-label">Fence</span>
        <select value={own ? own.type : ''} aria-label={`Fence type, ${label}`}
          onChange={(e) => {
            const type = e.target.value as FenceType | '';
            setSideFence(index, type ? { type, height: fenceDefaultHeight(type) } : null);
          }}>
          <option value="">Same as default</option>
          {FENCE_TYPES.map((f) => <option key={f.type} value={f.type}>{f.label}</option>)}
        </select>
      </label>
      {own && own.type !== 'none' && (
        <NumField label="Fence height" value={spec.height} min={FENCE_HEIGHT_MIN} max={FENCE_HEIGHT_MAX} step={0.1}
          onCommit={(height) => setSideFence(index, { type: own.type, height })} />
      )}
    </>
  );
}

export default function SitePanel() {
  const site = useStore((s) => s.doc.project.site);
  const sel = useStore((s) => (s.ui.selection.kind === 'boundary' ? s.ui.selection.id : null));
  const { addBoundary, removeBoundary, setSite, setTool, select, setViewMode } = useStore.getState();
  const draw = () => {
    if (useStore.getState().ui.viewMode === '3d') setViewMode('split');
    setTool('boundary');
  };

  if (!site) {
    return (
      <section className="panel">
        <h3>Land boundary</h3>
        <p className="note">Mark the edge of the section and choose its fences.</p>
        <div className="row">
          <button onClick={() => addBoundary()} title="A rectangle 5 m outside the house, which you can then reshape">Add around house</button>
          <button onClick={draw} title="Click each corner in the 2D plan (B)">Draw in plan</button>
        </div>
      </section>
    );
  }

  return (
    <section className="panel">
      <h3>Land boundary</h3>
      <p className="note">{polygonArea(site.boundary).toFixed(0)} m² section. Drag corners in the 2D plan to reshape it.</p>
      <label className="field"><span className="field-label">Ground line</span>
        <input type="checkbox" checked={site.showLine} aria-label="Show boundary line" onChange={(e) => setSite({ showLine: e.target.checked })} />
      </label>
      <label className="field"><span className="field-label">Default fence</span>
        <select value={site.fence.type} aria-label="Default fence type"
          onChange={(e) => { const type = e.target.value as FenceType; setSite({ fence: { type, height: fenceDefaultHeight(type) } }); }}>
          {FENCE_TYPES.map((f) => <option key={f.type} value={f.type}>{f.label}</option>)}
        </select>
      </label>
      {site.fence.type !== 'none' && (
        <NumField label="Default height" value={site.fence.height} min={FENCE_HEIGHT_MIN} max={FENCE_HEIGHT_MAX} step={0.1}
          onCommit={(height) => setSite({ fence: { ...site.fence, height } })} />
      )}
      <h3 className="sub">Sides</h3>
      <p className="note">Pick a side here, in the plan or in 3D to give it its own fence.</p>
      <ul className="side-list">
        {site.boundary.map((p, i) => {
          const type = sideFence(site, i).type;
          return (
            <li key={i}>
              <button className={sel === String(i) ? 'side-btn active' : 'side-btn'} aria-pressed={sel === String(i)} onClick={() => select('boundary', String(i))}>
                <span>{i + 1}. {sideName(site, i)}, {sideLength(site, i).toFixed(1)} m</span>
                <span className="dim">{FENCE_TYPES.find((f) => f.type === type)!.label}{p.fence && type !== 'none' ? ` ${p.fence.height} m` : ''}</span>
              </button>
              {sel === String(i) && <SideFenceFields index={i} />}
            </li>
          );
        })}
      </ul>
      <div className="row">
        <button onClick={draw} title="Replace the boundary by clicking each corner in the 2D plan (B)">Redraw</button>
        <button className="danger" onClick={removeBoundary}>Remove boundary</button>
      </div>
    </section>
  );
}
