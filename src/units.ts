// Length formatting and parsing. Internally everything is millimetres.

export type Units = 'mm' | 'cm' | 'm' | 'in' | 'ft';

export const UNIT_MM: Record<Units, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
export const UNIT_LABEL: Record<Units, string> = {
  mm: 'Millimetres',
  cm: 'Centimetres',
  m: 'Metres',
  in: 'Inches',
  ft: 'Feet & inches',
};
export const isImperial = (u: Units) => u === 'in' || u === 'ft';

function trimNum(n: number, decimals: number): string {
  const s = n.toFixed(decimals);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** Inches as a whole number plus a fraction, to the nearest 1/16. */
function fmtInches(inches: number): string {
  const sixteenths = Math.round(inches * 16);
  const whole = Math.floor(sixteenths / 16);
  let num = sixteenths % 16;
  let den = 16;
  while (num && num % 2 === 0) { num /= 2; den /= 2; }
  if (!num) return `${whole}`;
  return whole ? `${whole} ${num}/${den}` : `${num}/${den}`;
}

/** Format a length (mm) for display in the given units. */
export function formatLen(mm: number, units: Units, withUnit = true): string {
  const neg = mm < 0 ? '-' : '';
  const v = Math.abs(mm);
  switch (units) {
    case 'mm': return neg + trimNum(v, 1) + (withUnit ? ' mm' : '');
    case 'cm': return neg + trimNum(v / 10, 2) + (withUnit ? ' cm' : '');
    case 'm': return neg + trimNum(v / 1000, 3) + (withUnit ? ' m' : '');
    case 'in': return neg + fmtInches(v / 25.4) + '"';
    case 'ft': {
      let totalSixteenths = Math.round((v / 25.4) * 16);
      const ft = Math.floor(totalSixteenths / (12 * 16));
      totalSixteenths -= ft * 12 * 16;
      const inch = fmtInches(totalSixteenths / 16);
      if (!ft) return `${neg}${inch}"`;
      return `${neg}${ft}' ${inch}"`;
    }
  }
}

/** Plain number in the document's units, for editable fields. */
export function formatField(mm: number, units: Units): string {
  if (units === 'ft') return formatLen(mm, 'ft');
  if (units === 'in') return trimNum(mm / 25.4, 4);
  return trimNum(mm / UNIT_MM[units], units === 'mm' ? 2 : 4);
}

const SUFFIX: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, '"': 25.4, ft: 304.8, "'": 304.8 };

function parseInchPart(s: string): number | null {
  s = s.trim().replace(/("|in)$/, '').trim();
  if (!s) return 0;
  const m = s.match(/^(\d+(?:\.\d+)?)?\s*(?:(\d+)\/(\d+))?$/);
  if (!m || (!m[1] && !m[2])) return null;
  const whole = m[1] ? parseFloat(m[1]) : 0;
  const frac = m[2] ? parseInt(m[2]) / parseInt(m[3]) : 0;
  return (whole + frac) * 25.4;
}

function parseTerm(raw: string, units: Units): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  // 12' 6 1/2"   or 12'6"
  const ftIn = s.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(.*)$/);
  if (ftIn) {
    const inch = parseInchPart(ftIn[2]);
    return inch === null ? null : parseFloat(ftIn[1]) * 304.8 + inch;
  }
  const withUnit = s.match(/^(\d*\.?\d+)\s*(mm|cm|m|in|"|ft|')$/);
  if (withUnit) return parseFloat(withUnit[1]) * SUFFIX[withUnit[2]];
  // fractional inches: 6 1/2"  or 1/2
  if (/\//.test(s) || /("|in)$/.test(s)) return parseInchPart(s);
  if (/^\d*\.?\d+$/.test(s)) return parseFloat(s) * UNIT_MM[units];
  return null;
}

/**
 * Parse a user-typed length into mm. Accepts unit suffixes (3.6m, 450mm, 12'6", 6 1/2")
 * and simple sums/differences (2400+100). Bare numbers are in the document's units.
 */
export function parseLen(input: string, units: Units): number | null {
  // 12'-6" is a common way of writing feet-inches; that hyphen is not a minus sign.
  const s = input.trim().replace(/'\s*-\s*(?=\d)/g, "' ");
  if (!s) return null;
  const terms = s.match(/[+-]?[^+-]+/g);
  if (!terms) return null;
  let total = 0;
  for (const t of terms) {
    const sign = t.startsWith('-') ? -1 : 1;
    const v = parseTerm(t.replace(/^[+-]/, ''), units);
    if (v === null || !isFinite(v)) return null;
    total += sign * v;
  }
  return total;
}

/** Default grid spacing (mm) and major-line interval for a unit system. */
export function defaultGrid(units: Units): { grid: number; major: number } {
  return isImperial(units) ? { grid: 152.4, major: 2 } : { grid: 100, major: 10 };
}

/** Floor area: m² for metric drawings, ft² for imperial. */
export function formatArea(mm2: number, units: Units): string {
  return isImperial(units) ? `${(mm2 / 92903.04).toFixed(1)} ft²` : `${(mm2 / 1e6).toFixed(2)} m²`;
}
