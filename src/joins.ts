// Keeping walls (and the rooms drawn on them) joined while walls are moved or reshaped.
//
// Before changing some walls, captureJoins() notes what is attached to them:
//  - other walls whose end meets one of their ends (a corner),
//  - other walls whose end touches the middle of one (a T),
//  - room corners that sit on them, or on the ends of walls that will follow.
// After the change, followJoins() moves those ends and corners so everything stays connected.
// Captured positions are kept, so followJoins() can be applied again after every mouse move.

import { Pt, add, sub, mul, dot, dist, distToSeg } from './geom';
import { Doc, Shape, WallShape, isEditable, moveWallEnd } from './model';

/** How close (mm) two points must be to count as joined. */
const TOL = 0.5;
/** Below this angle between a T's stem and its wall, the stem's line is too shallow to follow. */
const MIN_SIN = Math.sin((10 * Math.PI) / 180);

type End = 'a' | 'b';
const ENDS: End[] = ['a', 'b'];
const other = (k: End): End => (k === 'a' ? 'b' : 'a');

/** A wall end that sits on an end of a changing wall. */
interface CornerLink { id: string; key: End; host: string; hostKey: End }
/** A wall end that sits on the middle of a changing wall; it slides along its own wall to stay on it. */
interface TeeLink { id: string; key: End; host: string; p0: Pt; dir: Pt }
/** A room corner that stays on a wall end, or on the middle of a changing wall. */
interface RoomLink { id: string; i: number; end?: { id: string; key: End }; host?: string; p0?: Pt }

export interface Joins { corners: CornerLink[]; tees: TeeLink[]; rooms: RoomLink[] }

/** Ids of the shapes that will follow (walls and rooms), e.g. to leave them out of snapping. */
export function followerIds(j: Joins): Set<string> {
  return new Set([...j.corners.map((l) => l.id), ...j.tees.map((l) => l.id), ...j.rooms.map((l) => l.id)]);
}

/**
 * Note what is joined to the walls in `changing`. Shapes in `fixed` (e.g. the rest of a selection
 * being moved as a whole) never follow. Only shapes that can be edited (this storey, unlocked) follow.
 */
export function captureJoins(doc: Doc, changing: Set<string>, fixed: Set<string> = changing): Joins {
  const j: Joins = { corners: [], tees: [], rooms: [] };
  const hosts = doc.shapes.filter((s): s is WallShape => s.type === 'wall' && changing.has(s.id));
  if (!hosts.length) return j;
  const followerEnds: { id: string; key: End; p: Pt }[] = [];

  for (const s of doc.shapes) {
    if (s.type !== 'wall' || changing.has(s.id) || fixed.has(s.id) || !isEditable(doc, s)) continue;
    for (const key of ENDS) {
      const p = s[key];
      const corner = hostEndAt(hosts, p);
      if (corner) {
        j.corners.push({ id: s.id, key, host: corner.id, hostKey: corner.key });
        followerEnds.push({ id: s.id, key, p });
        continue;
      }
      const h = hosts.find((w) => distToSeg(p, w.a, w.b) < TOL);
      if (h) {
        j.tees.push({ id: s.id, key, host: h.id, p0: { ...p }, dir: sub(p, s[other(key)]) });
        followerEnds.push({ id: s.id, key, p });
      }
    }
  }

  for (const s of doc.shapes) {
    if (s.type !== 'room' || fixed.has(s.id) || !isEditable(doc, s)) continue;
    s.pts.forEach((v, i) => {
      const corner = hostEndAt(hosts, v);
      if (corner) return void j.rooms.push({ id: s.id, i, end: corner });
      const f = followerEnds.find((e) => dist(e.p, v) < TOL);
      if (f) return void j.rooms.push({ id: s.id, i, end: { id: f.id, key: f.key } });
      const h = hosts.find((w) => distToSeg(v, w.a, w.b) < TOL);
      if (h) j.rooms.push({ id: s.id, i, host: h.id, p0: { ...v } });
    });
  }
  return j;
}

function hostEndAt(hosts: WallShape[], p: Pt): { id: string; key: End } | null {
  for (const h of hosts) for (const key of ENDS) if (dist(h[key], p) < TOL) return { id: h.id, key };
  return null;
}

/** Move everything captured so it is joined to the walls' current positions again. */
export function followJoins(doc: Doc, j: Joins) {
  if (!j.corners.length && !j.tees.length && !j.rooms.length) return;
  const byId = new Map<string, Shape>(doc.shapes.map((s) => [s.id, s]));
  const wall = (id: string) => { const s = byId.get(id); return s?.type === 'wall' ? s : null; };
  for (const c of j.corners) {
    const w = wall(c.id), h = wall(c.host);
    if (w && h) moveWallEnd(doc, w, c.key, h[c.hostKey]);
  }
  for (const t of j.tees) {
    const w = wall(t.id), h = wall(t.host);
    if (w && h) moveWallEnd(doc, w, t.key, teePoint(w[other(t.key)], t.dir, h.a, h.b, t.p0));
  }
  for (const r of j.rooms) {
    const room = byId.get(r.id);
    if (room?.type !== 'room' || !room.pts[r.i]) continue;
    let p: Pt | null = null;
    if (r.end) { const w = wall(r.end.id); if (w) p = w[r.end.key]; }
    else if (r.host && r.p0) { const h = wall(r.host); if (h) p = projectOnLine(r.p0, h.a, h.b); }
    if (p) room.pts[r.i] = { x: p.x, y: p.y };
  }
}

/**
 * Where a T's stem meets its wall again: the stem keeps its direction (it stretches or shrinks
 * along itself) and its end lands on the wall's line. If the two are nearly parallel, the end
 * moves square to the wall instead.
 */
export function teePoint(stemFrom: Pt, dir: Pt, a: Pt, b: Pt, p0: Pt): Pt {
  const ab = sub(b, a);
  const den = dir.x * ab.y - dir.y * ab.x;
  const lens = Math.hypot(dir.x, dir.y) * Math.hypot(ab.x, ab.y);
  if (lens < 1e-9 || Math.abs(den) / lens < MIN_SIN) return projectOnLine(p0, a, b);
  const ap = sub(a, stemFrom);
  const s = (ap.x * ab.y - ap.y * ab.x) / den;
  return add(stemFrom, mul(dir, s));
}

/** Closest point to p on the (infinite) line through a and b. */
export function projectOnLine(p: Pt, a: Pt, b: Pt): Pt {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < 1e-12) return { ...a };
  return add(a, mul(ab, dot(sub(p, a), ab) / l2));
}
