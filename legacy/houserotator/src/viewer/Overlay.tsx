import type { CSSProperties } from 'react';
import { useStore } from '../core/store';
import { getViewer, type ViewPreset } from '../core/bridge';

const bar: CSSProperties = {
  position: 'absolute', top: 8, right: 8, display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4,
  maxWidth: 'calc(100% - 16px)', padding: 4, borderRadius: 8, background: 'rgba(255,255,255,0.85)',
  boxShadow: '0 1px 4px rgba(0,0,0,0.25)', font: '12px system-ui, sans-serif', color: '#222', alignItems: 'center',
};
const btn = (active = false): CSSProperties => ({
  padding: '3px 8px', borderRadius: 5, border: '1px solid ' + (active ? '#d9822b' : '#b8b8b8'),
  background: active ? '#ffe2bf' : '#fff', color: '#222', cursor: 'pointer', font: 'inherit',
});
const hint: CSSProperties = {
  position: 'absolute', left: '50%', transform: 'translateX(-50%)', padding: '6px 12px', borderRadius: 8,
  background: 'rgba(20,20,20,0.7)', color: '#fff', font: '13px system-ui, sans-serif', pointerEvents: 'none', whiteSpace: 'nowrap',
};

const PRESETS: Array<[ViewPreset, string]> = [
  ['top', 'Top'], ['front', 'Front'], ['back', 'Back'], ['left', 'Left'], ['right', 'Right'], ['iso', 'Iso'],
];

export default function Overlay({ empty, levelCount }: { empty: boolean; levelCount: number }) {
  const autoRotate = useStore((s) => s.ui.autoRotate);
  const walkMode = useStore((s) => s.ui.walkMode);
  const showRoof = useStore((s) => s.ui.showRoof);
  const showSite = useStore((s) => s.ui.showSite);
  const hasSite = useStore((s) => !!s.doc.project.site);
  const cutaway = useStore((s) => s.ui.levelCutaway);
  const levelNames = useStore((s) => s.doc.project.levels.map((l) => l.name).join('\u0001'));
  const setAutoRotate = useStore((s) => s.setAutoRotate);
  const setWalkMode = useStore((s) => s.setWalkMode);
  const setShowRoof = useStore((s) => s.setShowRoof);
  const setLevelCutaway = useStore((s) => s.setLevelCutaway);
  const setShowSite = useStore((s) => s.setShowSite);
  const names = levelNames.split('\u0001');

  return (
    <>
      <div style={bar} onPointerDown={(e) => e.stopPropagation()}>
        {PRESETS.map(([p, label]) => (
          <button key={p} style={btn()} onClick={() => getViewer()?.setPreset(p)}>{label}</button>
        ))}
        <button style={btn()} onClick={() => getViewer()?.fit()}>Fit</button>
        <span style={{ width: 1, alignSelf: 'stretch', background: '#ccc' }} />
        <button style={btn(autoRotate)} aria-pressed={autoRotate} onClick={(e) => { e.currentTarget.blur(); setAutoRotate(!autoRotate); }}>Rotate</button>
        <button style={btn(walkMode)} aria-pressed={walkMode} onClick={(e) => { e.currentTarget.blur(); setWalkMode(!walkMode); }}>Walk</button>
        <span style={{ width: 1, alignSelf: 'stretch', background: '#ccc' }} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
          <input type="checkbox" checked={showRoof} onChange={(e) => setShowRoof(e.target.checked)} /> Roof
        </label>
        {hasSite && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
            <input type="checkbox" checked={showSite} onChange={(e) => setShowSite(e.target.checked)} /> Boundary
          </label>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
          Levels
          <select
            value={cutaway === null ? 'all' : String(Math.min(cutaway, levelCount - 1))}
            onChange={(e) => setLevelCutaway(e.target.value === 'all' ? null : Number(e.target.value))}
            style={{ font: 'inherit' }}
          >
            <option value="all">All</option>
            {names.map((n, i) => (
              <option key={i} value={i}>Up to {n || `Level ${i + 1}`}</option>
            ))}
          </select>
        </label>
      </div>
      {walkMode && (
        <div style={{ ...hint, bottom: 16 }}>Click to look around · WASD to move · Esc to exit</div>
      )}
      {empty && !walkMode && (
        <div style={{ ...hint, top: '50%', background: 'rgba(255,255,255,0.7)', color: '#333' }}>
          Draw walls in the 2D plan to see them here
        </div>
      )}
    </>
  );
}
