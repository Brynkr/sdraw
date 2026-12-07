import type { Vec2, Wall } from '../core/model';
import { computeJoinExtensions, wallLength } from '../core/geometry';

/** Four corners of a wall footprint (start-left, end-left, end-right, start-right). Zero-length walls give a square. */
export function wallOutline(w: Pick<Wall, 'start' | 'end' | 'thickness'>, extStart = 0, extEnd = 0): Vec2[] {
  const len = wallLength(w);
  const h = Math.max(w.thickness, 0.01) / 2;
  const dx = len > 1e-9 ? (w.end.x - w.start.x) / len : 1;
  const dy = len > 1e-9 ? (w.end.y - w.start.y) / len : 0;
  const nx = -dy, ny = dx;
  const s = { x: w.start.x - dx * extStart, y: w.start.y - dy * extStart };
  const e = { x: w.end.x + dx * extEnd, y: w.end.y + dy * extEnd };
  return [
    { x: s.x + nx * h, y: s.y + ny * h },
    { x: e.x + nx * h, y: e.y + ny * h },
    { x: e.x - nx * h, y: e.y - ny * h },
    { x: s.x - nx * h, y: s.y - ny * h },
  ];
}

/** Outlines for all walls with corner joins applied. */
export function levelWallOutlines(walls: Wall[]): Record<string, Vec2[]> {
  const ext = computeJoinExtensions(walls);
  const out: Record<string, Vec2[]> = {};
  for (const w of walls) {
    const e = ext[w.id] ?? { start: 0, end: 0 };
    out[w.id] = wallOutline(w, e.start, e.end);
  }
  return out;
}

export const pointsAttr = (pts: Vec2[]): string => pts.map((p) => `${p.x},${p.y}`).join(' ');
