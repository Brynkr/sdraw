/**
 * Platform abstraction: the only place that knows whether we run in Electron or a browser.
 *
 * NOTE (pdfjs worker): installed pdfjs-dist ships `pdfjs-dist/build/pdf.worker.min.mjs`.
 * Use in src/io:  import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
 *                 pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
 */
export interface OpenFileOptions {
  /** extensions like ['.json', '.house.json'] or mime patterns like 'image/*' */
  accept: string[];
  description?: string;
}
export interface OpenedFile { name: string; path?: string; data: ArrayBuffer }

export interface SaveFileOptions {
  suggestedName: string;
  data: Blob | ArrayBuffer | string;
  mimeType: string;
  /** Existing path: desktop saves silently to it (Save); omit for Save As. */
  path?: string;
  filters?: { name: string; extensions: string[] }[];
}

export interface Platform {
  isDesktop: boolean;
  openFile(opts: OpenFileOptions): Promise<OpenedFile | null>;
  saveFile(opts: SaveFileOptions): Promise<{ path?: string } | null>;
  setTitle(title: string): void;
}

function acceptToFilters(accept: string[], description?: string) {
  const exts = new Set<string>();
  for (const a of accept) {
    if (a.startsWith('.')) exts.add(a.split('.').pop()!.toLowerCase());
    else if (a === 'image/*') ['png', 'jpg', 'jpeg'].forEach((e) => exts.add(e));
    else if (a === 'application/pdf') exts.add('pdf');
  }
  const extensions = [...exts];
  return extensions.length ? [{ name: description ?? 'Files', extensions }] : [{ name: 'All files', extensions: ['*'] }];
}

async function toBytes(data: Blob | ArrayBuffer | string): Promise<Uint8Array | string> {
  if (typeof data === 'string') return data;
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  return new Uint8Array(data);
}

const webPlatform: Platform = {
  isDesktop: false,
  openFile(opts) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = opts.accept.join(',');
      input.style.display = 'none';
      document.body.appendChild(input);
      const cleanup = () => input.remove();
      input.addEventListener('change', async () => {
        const f = input.files?.[0];
        cleanup();
        if (!f) return resolve(null);
        resolve({ name: f.name, data: await f.arrayBuffer() });
      });
      input.addEventListener('cancel', () => { cleanup(); resolve(null); });
      input.click();
    });
  },
  async saveFile(opts) {
    const blob =
      opts.data instanceof Blob ? opts.data : new Blob([opts.data as BlobPart], { type: opts.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = opts.suggestedName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return {};
  },
  setTitle(title) {
    document.title = title;
  },
};

const electronPlatform: Platform = {
  isDesktop: true,
  async openFile(opts) {
    const r = await window.houseRotator!.openFile({ filters: acceptToFilters(opts.accept, opts.description) });
    if (!r) return null;
    const u8 = r.data;
    const data = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    return { name: r.name, path: r.path, data };
  },
  async saveFile(opts) {
    const data = await toBytes(opts.data);
    const filters = opts.filters ?? [{ name: 'File', extensions: [opts.suggestedName.split('.').pop() ?? '*'] }];
    const r = await window.houseRotator!.saveFile({ defaultName: opts.suggestedName, filters, data, path: opts.path });
    return r ? { path: r.path } : null;
  },
  setTitle(title) {
    document.title = title;
    void window.houseRotator!.setTitle(title);
  },
};

export function getPlatform(): Platform {
  return typeof window !== 'undefined' && window.houseRotator ? electronPlatform : webPlatform;
}
