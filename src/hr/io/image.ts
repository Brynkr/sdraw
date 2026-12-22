import type { Underlay } from '../core/model';

export type NewUnderlay = Omit<Underlay, 'id' | 'levelId'>;

export const DEFAULT_IMAGE_MPP = 0.02;

export function mimeFromName(name: string): string | null {
  const n = name.toLowerCase();
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg';
  return null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the image file.'));
    r.readAsDataURL(blob);
  });
}

/** A canvas as a PNG data URL. Encodes in the background, then empties the canvas (it can hold 100 MB or more). */
export async function canvasToDataUrl(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error('There was not enough memory to make the image.');
  return blobToDataUrl(blob);
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This file could not be decoded as an image.'));
    img.src = url;
  });
}

export function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '') || name;
}

/** PNG/JPEG bytes -> underlay (not yet calibrated: 0.02 m per pixel, at the origin). */
export async function imageToUnderlay(name: string, data: ArrayBuffer): Promise<NewUnderlay> {
  const mime = mimeFromName(name);
  if (!mime) throw new Error('Unsupported image type. Use a PNG or JPEG file.');
  if (data.byteLength === 0) throw new Error('The image file is empty.');
  const dataUrl = await blobToDataUrl(new Blob([data], { type: mime }));
  const img = await loadImage(dataUrl);
  const w = img.naturalWidth, h = img.naturalHeight;
  if (!w || !h) throw new Error('The image has no size.');
  return {
    name: stripExtension(name),
    dataUrl,
    pixelWidth: w,
    pixelHeight: h,
    metersPerPixel: DEFAULT_IMAGE_MPP,
    position: { x: 0, y: 0 },
    rotationDeg: 0,
    opacity: 0.6,
    visible: true,
  };
}
