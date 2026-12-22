// Compact copies of a drawing, for undo and for "are there unsaved changes?".
//
// A snapshot holds one piece of JSON per shape and per setting. Snapshots taken one after another
// share every piece that didn't change, so a step costs memory for what it changed, not for the
// whole drawing.

import type { Doc, Shape } from './model';

export interface Snapshot {
  /** JSON of everything but the shapes, by property name. */
  readonly rest: Readonly<Record<string, string>>;
  readonly shapes: readonly string[];
}

/**
 * Underlay images (often megabytes each) never change once added, so snapshots refer to them by
 * a key instead of copying them.
 */
const images = new Map<string, string>();
const IMAGE_REF = '@sdraw-image:';
export const forgetImages = () => images.clear();

function writeImage(this: { id?: string }, k: string, v: unknown) {
  if (k !== 'dataUrl' || typeof v !== 'string' || v.length < 1024) return v;
  const ref = `${IMAGE_REF}${this.id}:${v.length}`;
  if (!images.has(ref)) images.set(ref, v);
  return ref;
}
const readImage = (k: string, v: unknown) =>
  (k === 'dataUrl' && typeof v === 'string' && v.startsWith(IMAGE_REF) ? images.get(v) ?? '' : v);

const write = (key: string, v: unknown): string | undefined => (key === 'underlays' ? JSON.stringify(v, writeImage) : JSON.stringify(v));
const read = (key: string, json: string): unknown => (key === 'underlays' ? JSON.parse(json, readImage) : JSON.parse(json));

/** Copy a drawing. Returns `prev` itself if nothing differs from it. */
export function takeSnapshot(doc: Doc, prev: Snapshot | null = null): Snapshot {
  let same = !!prev;
  const rest: Record<string, string> = {};
  for (const [k, v] of Object.entries(doc)) {
    if (k === 'shapes') continue;
    const json = write(k, v);
    if (json === undefined) continue;
    const old = prev?.rest[k];
    if (old === json) rest[k] = old;
    else { rest[k] = json; same = false; }
  }
  if (prev && Object.keys(rest).length !== Object.keys(prev.rest).length) same = false;

  let sameShapes = !!prev && prev.shapes.length === doc.shapes.length;
  let pool: Map<string, string> | null = null;
  const shapes = doc.shapes.map((s, i) => {
    const json = JSON.stringify(s);
    if (!prev) return json;
    if (prev.shapes[i] === json) return prev.shapes[i];
    sameShapes = false;
    // Changed, or only shifted along by something added or removed before it.
    pool ??= new Map(prev.shapes.map((x) => [x, x]));
    return pool.get(json) ?? json;
  });
  if (prev && same && sameShapes) return prev;
  return { rest, shapes: prev && sameShapes ? prev.shapes : shapes };
}

/** The same snapshot with some plain settings updated from the drawing. */
export function withSettings(snap: Snapshot, doc: Doc, keys: (keyof Doc)[]): Snapshot {
  const rest = { ...snap.rest };
  let same = true;
  for (const k of keys) {
    const json = JSON.stringify(doc[k]);
    if (rest[k] !== json) { rest[k] = json; same = false; }
  }
  return same ? snap : { rest, shapes: snap.shapes };
}

/**
 * Put a drawing back to a snapshot, in place. `now` must be a snapshot of the drawing as it is:
 * whatever matches it is left alone, and only the differences are read back.
 */
export function restoreSnapshot(doc: Doc, to: Snapshot, now: Snapshot) {
  const d = doc as unknown as Record<string, unknown>;
  for (const k of Object.keys(now.rest)) if (!(k in to.rest)) delete d[k];
  for (const [k, json] of Object.entries(to.rest)) if (now.rest[k] !== json) d[k] = read(k, json);
  if (to.shapes === now.shapes) return;
  const live = new Map<string, Shape>();
  now.shapes.forEach((json, i) => { if (!live.has(json)) live.set(json, doc.shapes[i]); });
  doc.shapes = to.shapes.map((json) => {
    const s = live.get(json);
    if (!s) return JSON.parse(json) as Shape;
    live.delete(json); // each shape object goes in the list once
    return s;
  });
}

/** Do two snapshots hold the same drawing? `ignore`: settings that don't count. */
export function sameContent(a: Snapshot, b: Snapshot, ignore: ReadonlySet<string>): boolean {
  if (a === b) return true;
  for (const k of new Set([...Object.keys(a.rest), ...Object.keys(b.rest)])) {
    if (!ignore.has(k) && a.rest[k] !== b.rest[k]) return false;
  }
  return a.shapes === b.shapes || (a.shapes.length === b.shapes.length && a.shapes.every((s, i) => s === b.shapes[i]));
}
