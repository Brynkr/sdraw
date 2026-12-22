import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { canvasToDataUrl, stripExtension, type NewUnderlay } from './image';

let workerReady = false;
function ensureWorker() {
  if (workerReady) return;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  workerReady = true;
}

const RENDER_DPI = 150;
const MAX_DIM = 6000; // px, keeps memory and localStorage sane
/** 1 PDF point = 1/72 in = 0.3528 mm on paper; at an assumed 1:100 scale that is 0.03528 m of house. */
const METRES_PER_POINT_AT_1_100 = (25.4 / 72 / 1000) * 100;

/** Render one page (default: page 1) of a PDF to a PNG underlay. */
export async function pdfToUnderlay(name: string, data: ArrayBuffer, pageNumber = 1): Promise<NewUnderlay> {
  ensureWorker();
  const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    const msg = (e as Error)?.message ?? String(e);
    if ((e as Error)?.name === 'PasswordException') throw new Error('This PDF is password protected.');
    throw new Error(`Could not open this PDF (${msg}).`);
  }
  try {
    const page = await doc.getPage(Math.min(Math.max(1, Math.round(pageNumber)), doc.numPages));
    const base = page.getViewport({ scale: 1 });
    let scale = RENDER_DPI / 72;
    scale = Math.min(scale, MAX_DIM / Math.max(base.width, base.height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available in this browser.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, canvas, viewport }).promise;
    const { width: pixelWidth, height: pixelHeight } = canvas;
    return {
      name: stripExtension(name),
      dataUrl: await canvasToDataUrl(canvas),
      pixelWidth,
      pixelHeight,
      metersPerPixel: METRES_PER_POINT_AT_1_100 / scale,
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      opacity: 0.6,
      visible: true,
    };
  } finally {
    void task.destroy();
  }
}
