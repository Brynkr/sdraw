import { useState } from 'react';
import { newId } from '../core/ids';
import { useStore } from '../core/store';
import { ColorField, MaterialPicker, NumField, TextField } from './fields';
import { hasUncovered } from '../core/roofs';
import type { LowerRoofSettings } from '../core/model';
import { toast } from './toast';

export default function RoofMaterialsPanel() {
  const roof = useStore((s) => s.doc.project.roof);
  const materials = useStore((s) => s.doc.project.materials);
  const sel = useStore((s) => s.ui.selection);
  const levels = useStore((s) => s.doc.project.levels);
  const { setRoof, setLevelLowerRoof, clearRoofOutlines, upsertMaterial, updateWall, updateRoom } = useStore.getState();
  const [chosen, setChosen] = useState<string | null>(null);
  const mats = Object.values(materials);
  const chosenMat = chosen ? materials[chosen] : undefined;

  const apply = () => {
    if (!chosenMat) return;
    if (sel.kind === 'wall' && sel.id) updateWall(sel.id, { materialId: chosenMat.id });
    else if (sel.kind === 'room' && sel.id) updateRoom(sel.id, { floorMaterialId: chosenMat.id });
    else if (!sel.kind) setRoof({ materialId: chosenMat.id });
    else toast.info('Select a wall or room first.');
  };
  const target = sel.kind === 'wall' ? 'selected wall' : sel.kind === 'room' ? 'room floor' : sel.kind ? 'selection' : 'roof';

  return (
    <section className="panel">
      <h3>Roof</h3>
      <label className="field"><span className="field-label">Type</span>
        <select value={roof.type} aria-label="Roof type" onChange={(e) => setRoof({ type: e.target.value as typeof roof.type })}>
          <option value="none">None</option><option value="flat">Flat</option><option value="gable">Gable</option><option value="hip">Hip</option>
        </select>
      </label>
      {(roof.type === 'gable' || roof.type === 'hip') && <NumField label="Pitch" unit="°" value={roof.pitchDeg} min={5} max={70} step={1} decimals={1} onCommit={(v) => setRoof({ pitchDeg: v })} />}
      {roof.type === 'hip' && levels.some((l) => l.roofOutline) && (
        <p className="note">
          Eaves follow the outline read from the drawing, so the overhang setting does not apply to those floors.{' '}
          <button onClick={() => clearRoofOutlines()} title="Hip roofs will follow the walls plus the overhang instead">Use walls instead</button>
        </p>
      )}
      {roof.type !== 'none' && (
        <>
          {!(roof.type === 'hip' && levels.every((l) => l.walls.length === 0 || l.roofOutline)) && (
            <NumField label="Overhang" value={roof.overhang} min={0} max={2} onCommit={(v) => setRoof({ overhang: v })} />
          )}
          {roof.type === 'gable' && (
            <label className="field"><span className="field-label">Ridge axis</span>
              <select value={roof.ridgeAxis} aria-label="Ridge axis" onChange={(e) => setRoof({ ridgeAxis: e.target.value as typeof roof.ridgeAxis })}>
                <option value="auto">Auto (longer side)</option><option value="x">Along X</option><option value="y">Along Y</option>
              </select>
            </label>
          )}
          <MaterialPicker label="Roof material" kinds={['roof', 'any']} value={roof.materialId} onChange={(m) => setRoof({ materialId: m })} />
        </>
      )}
      {levels.some((_, i) => hasUncovered(levels, i)) && (
        <>
          <h3 className="sub">Lower roofs</h3>
          {levels.map((l, i) => {
            if (!hasUncovered(levels, i)) return null;
            const type = l.lowerRoof?.type ?? 'auto';
            const likeMain = type === 'gable' || type === 'hip' || (type === 'auto' && roof.type === 'hip');
            const pitch = l.lowerRoof?.pitchDeg ?? (likeMain ? roof.pitchDeg : 15);
            return (
              <div key={l.id}>
                <label className="field"><span className="field-label">{l.name}</span>
                  <select value={type} aria-label={`Lower roof type, ${l.name}`} onChange={(e) => setLevelLowerRoof(l.id, { type: e.target.value as LowerRoofSettings['type'] })}>
                    <option value="auto">Auto</option><option value="none">None</option><option value="flat">Flat</option>
                    <option value="gable">Gable</option><option value="hip">Hip</option><option value="skillion">Skillion</option>
                  </select>
                </label>
                {type !== 'none' && type !== 'flat' && (
                  <NumField label="Pitch" unit="°" value={pitch} min={5} max={70} step={1} decimals={1} onCommit={(v) => setLevelLowerRoof(l.id, { pitchDeg: v })} />
                )}
              </div>
            );
          })}
        </>
      )}
      <h3 className="sub">Materials</h3>
      <ul className="mat-list">
        {mats.map((m) => (
          <li key={m.id} className={m.id === chosen ? 'active' : ''}>
            <ColorField material={m} />
            <button className="mat-name" aria-pressed={m.id === chosen} title="Select this material" onClick={() => setChosen(m.id)}>{m.name}</button>
          </li>
        ))}
      </ul>
      {chosenMat && (
        <>
          <TextField label="Name" value={chosenMat.name} onCommit={(v) => upsertMaterial({ ...chosenMat, name: v })} />
          <NumField label="Roughness" unit="" value={chosenMat.roughness} min={0} max={1} step={0.05} onCommit={(v) => upsertMaterial({ ...chosenMat, roughness: v })} />
        </>
      )}
      <div className="row">
        <button disabled={!chosenMat} onClick={apply} title={`Apply the chosen material to the ${target}`}>Apply to {target}</button>
        <button onClick={() => { const id = newId('mat'); upsertMaterial({ id, name: 'Custom material', color: '#cccccc', roughness: 0.8, kind: 'any' }); setChosen(id); }}>+ Custom</button>
      </div>
    </section>
  );
}
