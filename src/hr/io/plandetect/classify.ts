import type { TextItem } from './types';

/** Metres per PDF point at a drawing scale of 1:n. */
export const metersPerPoint = (scaleDenominator: number) => (0.0254 / 72) * scaleDenominator;

export interface ScaleInfo {
  /** denominator, e.g. 100 for 1:100; null when none found */
  denominator: number | null;
  /** all distinct scales mentioned on the page */
  all: number[];
}

const SCALE_RE = /(?:^|[^\d])1\s*:\s*(\d{1,4})(?!\d)/;

/** Parse the sheet scale from the title block ("Scale: 1:100", "Scale 1 : 50", an isolated "1:100" next to a "Scale" label...). */
export function parseScale(texts: TextItem[]): ScaleInfo {
  const found: { n: number; item: TextItem; labelled: boolean }[] = [];
  const labels = texts.filter((t) => /^\s*scales?\s*:?\s*$/i.test(t.str) || /\bscales?\b/i.test(t.str));
  for (const t of texts) {
    const m = SCALE_RE.exec(t.str);
    if (!m) continue;
    const n = parseInt(m[1], 10);
    if (n < 5 || n > 5000) continue;
    const near = labels.some((l) => l === t || Math.hypot((l.x1 + l.x0) / 2 - (t.x1 + t.x0) / 2, (l.y0 + l.y1) / 2 - (t.y0 + t.y1) / 2) < 90);
    found.push({ n, item: t, labelled: /scale/i.test(t.str) || near });
  }
  const all = [...new Set(found.map((f) => f.n))];
  if (!found.length) return { denominator: null, all };
  const labelled = found.filter((f) => f.labelled);
  if (labelled.length) {
    // prefer the labelled scale that sits closest to the bottom-right (title blocks)
    labelled.sort((p, q) => (q.item.x0 + q.item.y0) - (p.item.x0 + p.item.y0));
    return { denominator: labelled[0].n, all };
  }
  // otherwise the most frequent one
  const count = new Map<number, number>();
  for (const f of found) count.set(f.n, (count.get(f.n) ?? 0) + 1);
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return { denominator: best, all };
}

/* --------------------------------- sheets --------------------------------- */

const EXCLUDE = /\b(framing|foundation|midfloor|mid-floor|roof|drainage|site|elevations?|sections?|bracing|schedule|details?|notes|cover|topograph\w*|topo|bedding|electrical|plumbing|lighting|ceiling|landscape|survey|contents?|index|specification)\b/i;
const FLOOR_PLAN = /\bfloor\s*plans?\b|\bplans?\s*view\b|\bgeneral\s*arrangement\b/i;
export const VIEW_TITLE_RE = /^\s*(?:(?:ground|first|second|third|fourth|upper|lower|top|mid|main|basement|attic|loft|mezzanine|level\s*\d+|floor\s*\d+)\s*(?:floor|level|plan)?(?:\s*plan)?|(?:floor|level)\s*\d+(?:\s*plan)?)\s*$/i;
const ROOM_WORDS = /^(bed ?room|kitchen|living|lounge|dining|bath(?:room)?|ensuite|en-suite|wc|toilet|laundry|hall(?:way)?|entry|garage|study|office|pantry|robe|wir|landing|store|storage|family|utility|corridor|foyer|master|linen|rumpus|sitting)\b/i;
export const isRoomWord = (s: string) => ROOM_WORDS.test(s.trim());

export interface SheetInfo {
  page: number;
  title: string;
  scale: ScaleInfo;
  score: number;
  excluded: boolean;
  viewTitleCount: number;
  roomLabelCount: number;
}

/** The sheet title: the largest text near the title block's "Scale" label, falling back to the largest text on the page. */
export function sheetTitleOf(texts: TextItem[], pageWidth: number, pageHeight: number): string {
  const cands = texts.filter((t) => t.str.trim().length >= 3 && /[A-Za-z]{3}/.test(t.str) && t.size >= 8 && Math.abs(t.angle) < 5);
  if (!cands.length) return '';
  const label = texts.find((t) => /^\s*scale/i.test(t.str)) ?? texts.find((t) => /sheet\s*no/i.test(t.str));
  let pool = cands;
  if (label) {
    const near = cands.filter((t) => Math.abs((t.x0 + t.x1) / 2 - label.x0) < 320 && Math.abs(t.y0 - label.y0) < 80);
    if (near.length) pool = near;
  } else {
    const low = cands.filter((t) => t.y0 > pageHeight * 0.75 || t.x0 > pageWidth * 0.75);
    if (low.length) pool = low;
  }
  pool = pool.slice().sort((a, b) => b.size - a.size || a.x0 - b.x0);
  // join neighbouring lines at the same size (multi-line titles)
  const top = pool[0];
  const parts = pool.filter((t) => Math.abs(t.size - top.size) < 0.3 && Math.abs(t.y0 - top.y0) < top.size * 2.2 && Math.abs(t.x0 - top.x0) < 40);
  parts.sort((a, b) => a.y0 - b.y0);
  return parts.map((p) => p.str.trim()).join(' ').trim();
}

export function classifySheet(page: number, texts: TextItem[], pageWidth: number, pageHeight: number): SheetInfo {
  const title = sheetTitleOf(texts, pageWidth, pageHeight);
  const scale = parseScale(texts);
  let viewTitleCount = 0, roomLabelCount = 0;
  for (const t of texts) {
    if (VIEW_TITLE_RE.test(t.str) && t.size >= 7) viewTitleCount++;
    if (isRoomWord(t.str) && t.str.trim().length < 28) roomLabelCount++;
  }
  const excluded = !!title && EXCLUDE.test(title) && !FLOOR_PLAN.test(title);
  let score = 0;
  if (FLOOR_PLAN.test(title)) score += 60;
  else if (/\bplans?\b/i.test(title) && !excluded) score += 25;
  if (excluded) score -= 80;
  score += Math.min(viewTitleCount, 3) * 12;
  score += Math.min(roomLabelCount, 8) * 4;
  if (scale.denominator && scale.denominator >= 50 && scale.denominator <= 200) score += 5;
  return { page, title, scale, score, excluded, viewTitleCount, roomLabelCount };
}

/** Level rank from a view title: ground = 0, first = 1 ...; null when unknown. Basement is negative. */
export function levelRank(title: string | null): number | null {
  if (!title) return null;
  const t = title.toLowerCase();
  if (/basement|lower ground|cellar/.test(t)) return -1;
  if (/ground|lower|main|entry/.test(t)) return 0;
  if (/\bfirst\b|\b1st\b|upper/.test(t)) return 1;
  if (/\bsecond\b|\b2nd\b/.test(t)) return 2;
  if (/\bthird\b|\b3rd\b/.test(t)) return 3;
  if (/attic|loft|top/.test(t)) return 4;
  const m = /(?:level|floor)\s*(\d+)/.exec(t);
  if (m) return parseInt(m[1], 10);
  return null;
}
