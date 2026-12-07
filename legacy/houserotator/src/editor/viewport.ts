import type { Vec2 } from '../core/model';
import type { BBox } from '../core/geometry';

/** Plan->screen: screen = (plan - origin) * k  (k = pixels per metre; plan y grows downwards on screen). */
export interface View { ox: number; oy: number; k: number }

export const MIN_K = 0.02;
export const MAX_K = 5000;

export const toScreen = (v: View, p: Vec2): Vec2 => ({ x: (p.x - v.ox) * v.k, y: (p.y - v.oy) * v.k });
export const toPlan = (v: View, sx: number, sy: number): Vec2 => ({ x: sx / v.k + v.ox, y: sy / v.k + v.oy });

export function clampK(k: number): number {
  if (!isFinite(k)) return 50;
  return Math.min(MAX_K, Math.max(MIN_K, k));
}

/** Zoom by `factor` keeping the plan point under screen (sx,sy) fixed. */
export function zoomAt(v: View, sx: number, sy: number, factor: number): View {
  const k = clampK(v.k * factor);
  const p = toPlan(v, sx, sy);
  return { k, ox: p.x - sx / k, oy: p.y - sy / k };
}

export function panBy(v: View, dxPx: number, dyPx: number): View {
  return { ...v, ox: v.ox - dxPx / v.k, oy: v.oy - dyPx / v.k };
}

export function fitView(b: BBox | null, w: number, h: number, pad = 48): View {
  if (!b || w <= 0 || h <= 0) return { ox: -1, oy: -1, k: 50 };
  const bw = Math.max(b.max.x - b.min.x, 0.5);
  const bh = Math.max(b.max.y - b.min.y, 0.5);
  const k = clampK(Math.min(Math.max(w - 2 * pad, 20) / bw, Math.max(h - 2 * pad, 20) / bh));
  const cx = (b.min.x + b.max.x) / 2;
  const cy = (b.min.y + b.max.y) / 2;
  return { k, ox: cx - w / 2 / k, oy: cy - h / 2 / k };
}

/** Smallest 1-2-5 x 10^n value >= x. */
export function niceStep(x: number): number {
  if (!(x > 0) || !isFinite(x)) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 2, 5, 10]) if (m * pow >= x * (1 - 1e-9)) return m * pow;
  return 10 * pow;
}

/** Grid spacing (m) for a zoom level. Minor is null when lines would be too dense. */
export function gridLevels(k: number): { major: number; minor: number | null } {
  const major = k >= 40 ? 1 : niceStep(40 / k);
  const minor = (major * k) / 10 >= 7 ? major / 10 : null;
  return { major, minor };
}

/** Scale bar: nice length in metres and its pixel width, aiming for ~targetPx. */
export function scaleBar(k: number, targetPx = 100): { metres: number; px: number } {
  const metres = niceStep(targetPx / k);
  return { metres, px: metres * k };
}

export function formatMetres(m: number): string {
  const a = Math.abs(m);
  if (a >= 1000) return `${(m / 1000).toFixed(a >= 10000 ? 0 : 1)} km`;
  if (a >= 1 || a === 0) return `${+m.toFixed(2)} m`;
  return `${Math.round(m * 100)} cm`;
}
