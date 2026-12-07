import type { Underlay, Vec2 } from '../core/model';

/**
 * New scale/position after the user states that plan points p1,p2 (measured at the current scale) are `real` metres apart.
 * The underlay is scaled about p1 so that point stays put.
 */
export function calibrateUnderlay(
  u: Pick<Underlay, 'metersPerPixel' | 'position'>,
  p1: Vec2,
  p2: Vec2,
  real: number,
): { metersPerPixel: number; position: Vec2 } | null {
  const measured = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (!(measured > 1e-9) || !(real > 0) || !isFinite(real)) return null;
  const r = real / measured;
  return {
    metersPerPixel: u.metersPerPixel * r,
    position: { x: p1.x + (u.position.x - p1.x) * r, y: p1.y + (u.position.y - p1.y) * r },
  };
}

/** Parse "3.2", "3,2 m", "3200mm", "320 cm", "10ft", `5'`, "12in" into metres; null when invalid. */
export function parseDistance(text: string): number | null {
  const m = text.trim().toLowerCase().replace(',', '.').match(/^([0-9]*\.?[0-9]+(?:e[+-]?\d+)?)\s*(mm|cm|m|ft|in|'|")?$/);
  if (!m) return null;
  const v = parseFloat(m[1]);
  const f: Record<string, number> = { mm: 0.001, cm: 0.01, m: 1, ft: 0.3048, "'": 0.3048, in: 0.0254, '"': 0.0254 };
  const out = v * (f[m[2] ?? 'm']);
  return out > 0 && isFinite(out) ? out : null;
}
