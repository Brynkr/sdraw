import { getActiveLevel, useStore, type Tool } from '../core/store';
import { findOpening, findRoom, findWall } from '../core/store';
import { sideLength } from '../core/site';

const HINTS: Record<Tool, string> = {
  select: 'Click to select. Drag walls or endpoints to move them. Del removes.',
  wall: 'Click to start a wall, click again to continue. Esc or double-click to finish. Shift = straight.',
  door: 'Hover a wall and click to place a door. Drag to slide it.',
  window: 'Hover a wall and click to place a window. Drag to slide it.',
  room: 'Click points to outline a room, click the first point to close it.',
  boundary: 'Click each corner of the land boundary, then the first corner or Enter to finish. Esc cancels. Shift = straight.',
  calibrate: 'Click two points of a known distance on the plan, then type the real distance.',
};

export default function StatusBar() {
  const tool = useStore((s) => s.ui.activeTool);
  const cursor = useStore((s) => s.ui.cursor);
  const snap = useStore((s) => s.ui.snapEnabled);
  const level = useStore((s) => getActiveLevel(s).name);
  const selText = useStore((s) => {
    const { kind, id } = s.ui.selection;
    if (!kind || !id) return 'Nothing selected';
    const p = s.doc.project;
    if (kind === 'wall') {
      const f = findWall(p, id);
      return f ? `Wall (${Math.hypot(f.wall.end.x - f.wall.start.x, f.wall.end.y - f.wall.start.y).toFixed(2)} m)` : 'Wall';
    }
    if (kind === 'opening') {
      const f = findOpening(p, id);
      return f ? `${f.opening.kind === 'door' ? 'Door' : 'Window'} (${f.opening.width.toFixed(2)} m)` : 'Opening';
    }
    if (kind === 'boundary') return p.site ? `Boundary side (${sideLength(p.site, Number(id)).toFixed(2)} m)` : 'Boundary side';
    const f = findRoom(p, id);
    return f ? `Room: ${f.room.name}` : 'Room';
  });
  return (
    <footer className="status-bar" role="status">
      <span className="status-hint" title={HINTS[tool]}>{HINTS[tool]}</span>
      <span className="status-cell mono" title="Cursor position (m)">{cursor ? `x ${cursor.x.toFixed(2)}  y ${cursor.y.toFixed(2)}` : 'x -  y -'}</span>
      <span className="status-cell" title="Active level">{level}</span>
      <span className="status-cell" title="Snapping">Snap {snap ? 'on' : 'off'}</span>
      <span className="status-cell">{selText}</span>
    </footer>
  );
}
