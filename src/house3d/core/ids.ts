// Vendored from houserotator (see README.md here). Changed: crypto instead of nanoid.

/** New unique id, optionally prefixed (e.g. newId('w') -> 'w_V1StGXR8'). */
export function newId(prefix?: string): string {
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  return prefix ? `${prefix}_${id}` : id;
}
