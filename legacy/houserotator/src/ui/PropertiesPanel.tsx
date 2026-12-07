import { findOpening, findRoom, findWall, useStore } from '../core/store';
import { polygonArea, wallDirection, wallLength } from '../core/geometry';
import { MaterialPicker, NumField, TextField } from './fields';
import { sideLength } from '../core/site';
import { SideFenceFields } from './SitePanel';

function WallProps({ id }: { id: string }) {
  const found = useStore((s) => findWall(s.doc.project, id));
  const { updateWall, moveWallEndpoint } = useStore.getState();
  if (!found) return null;
  const { wall, level } = found;
  const len = wallLength(wall);
  return (
    <>
      <NumField label="Length" value={len} min={0.1} max={100} onCommit={(v) => {
        const d = wallDirection(wall);
        moveWallEndpoint(id, 'end', { x: wall.start.x + d.x * v, y: wall.start.y + d.y * v });
      }} />
      <NumField label="Thickness" value={wall.thickness} min={0.05} max={1} onCommit={(v) => updateWall(id, { thickness: v })} />
      <NumField label="Height" value={wall.height} min={0.5} max={Math.max(10, level.height * 2)} onCommit={(v) => updateWall(id, { height: v })} />
      <MaterialPicker label="Material" kinds={['wall', 'any']} value={wall.materialId} onChange={(m) => updateWall(id, { materialId: m })} />
    </>
  );
}

function OpeningProps({ id }: { id: string }) {
  const found = useStore((s) => findOpening(s.doc.project, id));
  const wallLen = useStore((s) => { const f = findOpening(s.doc.project, id); const w = f?.level.walls.find((x) => x.id === f.opening.wallId); return w ? wallLength(w) : 10; });
  const { updateOpening } = useStore.getState();
  if (!found) return null;
  const o = found.opening;
  return (
    <>
      <label className="field"><span className="field-label">Kind</span>
        <select value={o.kind} aria-label="Opening kind" onChange={(e) => updateOpening(id, { kind: e.target.value as 'door' | 'window' })}>
          <option value="door">Door</option><option value="window">Window</option>
        </select>
      </label>
      <NumField label="Width" value={o.width} min={0.2} max={Math.max(0.2, wallLen)} onCommit={(v) => updateOpening(id, { width: v })} />
      <NumField label="Height" value={o.height} min={0.2} max={5} onCommit={(v) => updateOpening(id, { height: v })} />
      <NumField label="Sill height" value={o.sillHeight} min={0} max={4} onCommit={(v) => updateOpening(id, { sillHeight: v })} />
      <NumField label="Offset" value={o.offset} min={0} max={wallLen} onCommit={(v) => updateOpening(id, { offset: v })} />
    </>
  );
}

function RoomProps({ id }: { id: string }) {
  const found = useStore((s) => findRoom(s.doc.project, id));
  const { updateRoom } = useStore.getState();
  if (!found) return null;
  const r = found.room;
  return (
    <>
      <TextField label="Name" value={r.name} onCommit={(v) => updateRoom(id, { name: v })} />
      <MaterialPicker label="Floor material" kinds={['floor', 'any']} value={r.floorMaterialId} onChange={(m) => updateRoom(id, { floorMaterialId: m })} />
      <NumField label="Area" unit="m²" value={polygonArea(r.polygon)} readOnly decimals={2} onCommit={() => {}} />
    </>
  );
}

function BoundaryProps({ index }: { index: number }) {
  const site = useStore((s) => s.doc.project.site);
  const { splitBoundarySide, deleteBoundaryPoint, clearSelection } = useStore.getState();
  if (!site || index >= site.boundary.length) return null;
  return (
    <>
      <NumField label="Side length" value={sideLength(site, index)} readOnly decimals={2} onCommit={() => {}} />
      <SideFenceFields index={index} />
      <div className="row">
        <button onClick={() => splitBoundarySide(index)} title="Add a corner in the middle of this side">Add corner</button>
        <button disabled={site.boundary.length <= 3} onClick={() => { deleteBoundaryPoint(index); clearSelection(); }}
          title="Remove the corner where this side starts">Remove corner</button>
      </div>
    </>
  );
}

function Summary() {
  const project = useStore((s) => s.doc.project);
  const walls = project.levels.reduce((n, l) => n + l.walls.length, 0);
  const rooms = project.levels.reduce((n, l) => n + l.rooms.length, 0);
  const openings = project.levels.reduce((n, l) => n + l.openings.length, 0);
  const area = project.levels.reduce((n, l) => n + l.rooms.reduce((a, r) => a + polygonArea(r.polygon), 0), 0);
  return (
    <dl className="summary">
      <dt>Levels</dt><dd>{project.levels.length}</dd>
      <dt>Walls</dt><dd>{walls}</dd>
      <dt>Openings</dt><dd>{openings}</dd>
      <dt>Rooms</dt><dd>{rooms}</dd>
      <dt>Floor area</dt><dd>{area.toFixed(1)} m²</dd>
    </dl>
  );
}

export default function PropertiesPanel() {
  const sel = useStore((s) => s.ui.selection);
  const del = useStore((s) => s.deleteSelection);
  const title = sel.kind === 'wall' ? 'Wall' : sel.kind === 'opening' ? 'Opening' : sel.kind === 'room' ? 'Room' : sel.kind === 'boundary' ? 'Boundary side' : 'Project';
  return (
    <section className="panel panel-props">
      <h3>{title}</h3>
      {sel.kind === 'wall' && sel.id && <WallProps key={sel.id} id={sel.id} />}
      {sel.kind === 'opening' && sel.id && <OpeningProps key={sel.id} id={sel.id} />}
      {sel.kind === 'room' && sel.id && <RoomProps key={sel.id} id={sel.id} />}
      {sel.kind === 'boundary' && sel.id && <BoundaryProps key={sel.id} index={Number(sel.id)} />}
      {!sel.kind && <Summary />}
      {sel.kind && sel.kind !== 'boundary' && <button className="danger" onClick={del} title="Delete (Del)" aria-label="Delete selection">Delete</button>}
    </section>
  );
}
