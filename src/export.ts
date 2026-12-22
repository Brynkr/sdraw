// SVG and PNG export, both at true drawing scale.

import { Box, emptyBox, unionBox, boxValid } from './geom';
import { Doc, Shape, Style, WallShape, bounds, isVisible, textHeight, textLines, FONT_FAMILY } from './model';
import { budget } from './perf';
import { renderDoc, dimParts, dashArray, wallStrokes, openingParts, roomLabel, boundaryLabels } from './render';

const MARGIN_PAPER_MM = 10;

function exportBounds(doc: Doc): Box {
  let b = emptyBox();
  for (const s of doc.shapes) if (isVisible(doc, s)) b = unionBox(b, bounds(s, doc));
  if (!boxValid(b)) b = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  const m = MARGIN_PAPER_MM * doc.scale;
  return { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const n = (v: number) => +v.toFixed(3);

function strokeAttrs(style: Style, doc: Doc): string {
  const lw = style.strokeWidth * doc.scale;
  const dash = dashArray(style, doc, lw);
  let a = `stroke="${style.stroke}" stroke-width="${n(lw)}"`;
  if (dash.length) a += ` stroke-dasharray="${dash.map(n).join(' ')}"`;
  if (style.dash === 'dotted') a += ' stroke-linecap="round"';
  return a;
}

function shapeSVG(doc: Doc, s: Shape): string {
  const fill = (st: Style) => `fill="${st.fill ?? 'none'}"`;
  switch (s.type) {
    case 'line':
      return `<line x1="${n(s.a.x)}" y1="${n(s.a.y)}" x2="${n(s.b.x)}" y2="${n(s.b.y)}" ${strokeAttrs(s.style, doc)}/>`;
    case 'rect':
      return `<rect x="${n(s.x)}" y="${n(s.y)}" width="${n(s.w)}" height="${n(s.h)}" ${fill(s.style)} ${strokeAttrs(s.style, doc)}/>`;
    case 'ellipse':
      return `<ellipse cx="${n(s.cx)}" cy="${n(s.cy)}" rx="${n(s.rx)}" ry="${n(s.ry)}" ${fill(s.style)} ${strokeAttrs(s.style, doc)}/>`;
    case 'poly': {
      const pts = s.pts.map((p) => `${n(p.x)},${n(p.y)}`).join(' ');
      return s.closed
        ? `<polygon points="${pts}" ${fill(s.style)} ${strokeAttrs(s.style, doc)} stroke-linejoin="miter"/>`
        : `<polyline points="${pts}" fill="none" ${strokeAttrs(s.style, doc)} stroke-linejoin="miter"/>`;
    }
    case 'text': {
      const h = textHeight(s, doc);
      const spans = textLines(s)
        .map((l, i) => `<tspan x="${n(s.x)}" y="${n(s.y + h * 0.82 + i * h * 1.2)}">${esc(l)}</tspan>`)
        .join('');
      return `<text font-family='${FONT_FAMILY}' font-size="${n(h)}" fill="${s.style.stroke}">${spans}</text>`;
    }
    case 'dim': {
      const p = dimParts(doc, s);
      const d = p.lines.map(([a, b, c, e]) => `M${n(a)} ${n(b)}L${n(c)} ${n(e)}`).join('');
      const deg = (p.textAngle * 180) / Math.PI;
      return `<g><path d="${d}" stroke="${s.style.stroke}" stroke-width="${n(s.style.strokeWidth * doc.scale)}" fill="none"/>` +
        `<text transform="translate(${n(p.textPos.x)} ${n(p.textPos.y)}) rotate(${n(deg)})" text-anchor="middle" dominant-baseline="central" ` +
        `font-family='${FONT_FAMILY}' font-size="${n(p.textH)}" fill="${s.style.stroke}">${esc(p.text)}</text></g>`;
    }
    case 'wall':
      return wallsSVG(doc, [s]);
    case 'boundary': {
      const pts = s.pts.map((p) => `${n(p.x)},${n(p.y)}`).join(' ');
      const labels = boundaryLabels(doc, s).map((l) =>
        `<text transform="translate(${n(l.at.x)} ${n(l.at.y)}) rotate(${n((l.angle * 180) / Math.PI)})" text-anchor="middle" dominant-baseline="central" font-family='${FONT_FAMILY}' font-size="${n(l.h)}" fill="${s.style.stroke}">${esc(l.text)}</text>`).join('');
      return `<g><polygon points="${pts}" fill="none" ${strokeAttrs(s.style, doc)}/>${labels}</g>`;
    }
    case 'room': {
      const l = roomLabel(doc, s);
      const pts = s.pts.map((p) => `${n(p.x)},${n(p.y)}`).join(' ');
      return `<g><polygon points="${pts}" ${fill(s.style)} ${strokeAttrs(s.style, doc)}/>` +
        `<text x="${n(l.at.x)}" y="${n(l.at.y - l.h * 0.6)}" text-anchor="middle" dominant-baseline="central" font-family='${FONT_FAMILY}' font-weight="600" font-size="${n(l.h)}" fill="#5b616b">${esc(l.name)}</text>` +
        `<text x="${n(l.at.x)}" y="${n(l.at.y + l.h * 0.6)}" text-anchor="middle" dominant-baseline="central" font-family='${FONT_FAMILY}' font-size="${n(l.h * 0.85)}" fill="#5b616b">${esc(l.area)}</text></g>`;
    }
    case 'opening': {
      const p = openingParts(doc, s);
      if (!p) return '';
      const lw = s.style.strokeWidth * doc.scale;
      const d = p.lines.map(([a, b, c, e]) => `M${n(a)} ${n(b)}L${n(c)} ${n(e)}`).join('');
      const arcs = p.arcs.map((a) => `M${n(a.x0)} ${n(a.y0)}A${n(a.r)} ${n(a.r)} 0 0 ${a.ccw ? 0 : 1} ${n(a.x1)} ${n(a.y1)}`).join('');
      if (!d && !arcs) return '';
      let out = '';
      if (d) out += `<path d="${d}" stroke="${s.style.stroke}" stroke-width="${n(lw)}" fill="none"/>`;
      if (arcs) out += `<path d="${arcs}" stroke="${s.style.stroke}" stroke-width="${n(lw * 0.6)}" fill="none"/>`;
      return out;
    }
  }
}

function wallsSVG(doc: Doc, walls: WallShape[]): string {
  const { outline, fill } = wallStrokes(doc, walls, (w) => w.style.strokeWidth * doc.scale);
  const seg = (s: { a: { x: number; y: number }; b: { x: number; y: number }; color: string; width: number }) =>
    `<line x1="${n(s.a.x)}" y1="${n(s.a.y)}" x2="${n(s.b.x)}" y2="${n(s.b.y)}" stroke="${s.color}" stroke-width="${n(s.width)}"/>`;
  return `<g stroke-linecap="butt">${outline.map(seg).join('')}${fill.map(seg).join('')}</g>`;
}

export function toSVG(doc: Doc): string {
  const b = exportBounds(doc);
  const w = b.x1 - b.x0, h = b.y1 - b.y0;
  const out: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w / doc.scale)}mm" height="${n(h / doc.scale)}mm" viewBox="${n(b.x0)} ${n(b.y0)} ${n(w)} ${n(h)}">`,
    `<!-- SDraw export at 1:${doc.scale}; model units are millimetres -->`,
    `<rect x="${n(b.x0)}" y="${n(b.y0)}" width="${n(w)}" height="${n(h)}" fill="#ffffff"/>`,
  ];
  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    const shapes = doc.shapes.filter((s) => s.layer === layer.id && s.level === doc.activeLevel);
    if (!shapes.length) continue;
    out.push(`<g id="${esc(layer.name.replace(/\s+/g, '_'))}">`);
    for (const s of shapes) if (s.type === 'room') out.push(shapeSVG(doc, s));
    const walls = shapes.filter((s): s is WallShape => s.type === 'wall');
    if (walls.length) out.push(wallsSVG(doc, walls));
    for (const s of shapes) if (s.type !== 'wall' && s.type !== 'room') out.push(shapeSVG(doc, s));
    out.push('</g>');
  }
  out.push('</svg>');
  return out.join('\n');
}

/**
 * Render to PNG at a given resolution (dots per inch of paper at the drawing scale), or the best
 * this computer's memory allows. Returns the resolution used.
 */
export async function toPNG(doc: Doc, dpi = 200): Promise<{ data: Uint8Array; dpi: number }> {
  const b = exportBounds(doc);
  let pxPerMm = dpi / 25.4 / doc.scale;
  const maxSide = 12000;
  const w = b.x1 - b.x0, h = b.y1 - b.y0;
  pxPerMm = Math.min(pxPerMm, maxSide / w, maxSide / h, Math.sqrt(budget().exportPixels / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((b.x1 - b.x0) * pxPerMm));
  canvas.height = Math.max(1, Math.round((b.y1 - b.y0) * pxPerMm));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  renderDoc(ctx, doc, { z: pxPerMm, tx: -b.x0 * pxPerMm, ty: -b.y0 * pxPerMm, minPx: 1 });
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  canvas.width = canvas.height = 0; // give the pixels back now
  if (!blob) throw new Error('Could not create the PNG image.');
  return { data: new Uint8Array(await blob.arrayBuffer()), dpi: Math.round(pxPerMm * 25.4 * doc.scale) };
}
