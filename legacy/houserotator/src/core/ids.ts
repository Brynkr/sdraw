import { nanoid } from 'nanoid';

/** New unique id, optionally prefixed (e.g. newId('w') -> 'w_V1StGXR8'). */
export function newId(prefix?: string): string {
  const id = nanoid(10);
  return prefix ? `${prefix}_${id}` : id;
}
