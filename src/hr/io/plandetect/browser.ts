/** Browser-side glue: pdf.js worker setup, progress-reporting detection and canvas rendering of plan regions. */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { detectPlans, type DetectedView, type DetectionResult, type DetectProgress, type PdfjsLike, type UnderlayImage } from './index';
import type { Rect } from './types';
import { canvasToDataUrl } from '../image';

let workerReady = false;
function ensureWorker() {
  if (workerReady) return;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  workerReady = true;
}

export function detectInBrowser(data: ArrayBuffer, onProgress?: (p: DetectProgress) => void): Promise<DetectionResult> {
  ensureWorker();
  return detectPlans(data, { pdfjs: pdfjs as unknown as PdfjsLike }, onProgress);
}

/** Opens a PDF once and renders regions of its pages to PNG data URLs. Call destroy() when done. */
export class PdfRenderer {
  private task: ReturnType<typeof pdfjs.getDocument>;
  private doc: Promise<any>;
  constructor(data: ArrayBuffer) {
    ensureWorker();
    this.task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), verbosity: 0 });
    this.doc = this.task.promise;
  }
  async pageCount(): Promise<number> {
    return (await this.doc).numPages;
  }
  async pageSize(pageNo: number): Promise<{ width: number; height: number }> {
    const page = await (await this.doc).getPage(pageNo);
    const vp = page.getViewport({ scale: 1 });
    return { width: vp.width, height: vp.height };
  }
  /** Render `clip` (page points, top-left origin) at `pxPerPt` pixels per point. */
  async renderClip(pageNo: number, clip: Rect, pxPerPt: number): Promise<{ dataUrl: string; pixelWidth: number; pixelHeight: number; pxPerPt: number }> {
    const page = await (await this.doc).getPage(pageNo);
    const w = Math.max(1, Math.ceil((clip.x1 - clip.x0) * pxPerPt)), h = Math.max(1, Math.ceil((clip.y1 - clip.y0) * pxPerPt));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available in this browser.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    const viewport = page.getViewport({ scale: pxPerPt });
    await page.render({ canvasContext: ctx, canvas, viewport, transform: [1, 0, 0, 1, -clip.x0 * pxPerPt, -clip.y0 * pxPerPt] }).promise;
    return { dataUrl: await canvasToDataUrl(canvas), pixelWidth: w, pixelHeight: h, pxPerPt };
  }
  /** A small preview of a view's clip region. */
  async thumbnail(view: DetectedView, maxPx = 220): Promise<string> {
    const c = view.clipRect;
    const s = maxPx / Math.max(c.x1 - c.x0, c.y1 - c.y0);
    return (await this.renderClip(view.page, c, s)).dataUrl;
  }
  async pageThumbnail(pageNo: number, maxPx = 220): Promise<string> {
    const { width, height } = await this.pageSize(pageNo);
    return (await this.renderClip(pageNo, { x0: 0, y0: 0, x1: width, y1: height }, maxPx / Math.max(width, height))).dataUrl;
  }
  /** Underlay images for the given views at ~2.5 px per point (about 180 dpi). */
  async underlays(views: DetectedView[]): Promise<Record<string, UnderlayImage>> {
    const out: Record<string, UnderlayImage> = {};
    for (const v of views) {
      const c = v.clipRect;
      const px = Math.min(2.5, 3200 / Math.max(c.x1 - c.x0, c.y1 - c.y0));
      out[v.id] = await this.renderClip(v.page, c, px);
    }
    return out;
  }
  destroy() {
    void this.task.destroy();
  }
}
