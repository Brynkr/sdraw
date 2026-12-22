// Bridge to the desktop shell (Electron preload). Falls back to browser
// downloads/uploads when running as a plain web page (e.g. `npm run dev`).

import { choose, alertModal } from './dialog';

export interface FileFilter { name: string; extensions: string[] }

interface DesktopApi {
  platform: string;
  openFile(): Promise<{ path: string; name: string; data: string } | null>;
  readFile(path: string): Promise<{ path: string; name: string; data: string }>;
  saveFile(path: string, data: string): Promise<{ path: string; name: string }>;
  saveFileAs(defaultName: string, data: string | Uint8Array, filters: FileFilter[]): Promise<{ path: string; name: string } | null>;
  openBinary(title: string, filters: FileFilter[]): Promise<{ path: string; name: string; data: Uint8Array } | null>;
  /** Ask where to save (nothing is written). */
  chooseSavePath(defaultName: string, filters: FileFilter[]): Promise<{ path: string; name: string } | null>;
  askUnsaved(name: string): Promise<'save' | 'discard' | 'cancel'>;
  showError(message: string): Promise<void>;
  setState(state: { title: string; dirty: boolean; path: string | null }): void;
  /** Tick the right item in View > Performance. */
  setPerformance(mode: string): void;
  onMenu(cb: (cmd: string) => void): void;
  onOpenPath(cb: (path: string) => void): void;
  nativeEdit(cmd: string): void;
  closeWindow(): void;
}

declare global {
  interface Window { sdraw?: DesktopApi }
}

export const desktop = window.sdraw ?? null;
export const isDesktop = !!desktop;
const platformName = desktop?.platform ?? (navigator.platform || '');
export const isMac = /^darwin$|mac/i.test(platformName);
/** Label for the primary shortcut modifier. */
export const MOD = isMac ? '⌘' : 'Ctrl+';

export async function openFile(): Promise<{ path: string | null; name: string; data: string } | null> {
  if (desktop) return desktop.openFile();
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.sdraw,.json,application/json';
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { path: null, name: f.name, data: await f.text() } : null);
    };
    input.click();
  });
}

function download(name: string, data: string | Uint8Array, mime: string) {
  const blob = new Blob([data as BlobPart], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Save to an existing path, or ask where. Returns the saved location or null if cancelled. */
export async function saveFile(path: string | null, defaultName: string, data: string): Promise<{ path: string | null; name: string } | null> {
  if (desktop) {
    if (path) return desktop.saveFile(path, data);
    return desktop.saveFileAs(defaultName, data, [{ name: 'SDraw drawing', extensions: ['sdraw'] }]);
  }
  download(defaultName, data, 'application/json');
  return { path: null, name: defaultName };
}

export async function exportFile(defaultName: string, data: string | Uint8Array, filter: FileFilter, mime: string) {
  if (desktop) return desktop.saveFileAs(defaultName, data, [filter]);
  download(defaultName, data, mime);
  return { path: null, name: defaultName };
}

export async function askUnsaved(name: string): Promise<'save' | 'discard' | 'cancel'> {
  if (desktop) return desktop.askUnsaved(name);
  return (await choose('Unsaved changes', `Do you want to save the changes you made to “${name}”?\n\nYour changes will be lost if you don't save them.`, [
    { label: "Don't save", value: 'discard' as const, danger: true },
    { label: 'Cancel', value: 'cancel' as const },
    { label: 'Save', value: 'save' as const, primary: true },
  ])) ?? 'cancel';
}

export async function showError(message: string) {
  if (desktop) return desktop.showError(message);
  return alertModal('SDraw', message);
}

/** Pick a file and read its bytes (plans: PDF, images, DXF). */
export async function openBinary(title: string, filters: FileFilter[]): Promise<{ name: string; data: ArrayBuffer } | null> {
  if (desktop) {
    const f = await desktop.openBinary(title, filters);
    if (!f) return null;
    const d = f.data;
    return { name: f.name, data: d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer };
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = filters.flatMap((f) => f.extensions.map((e) => `.${e}`)).join(',');
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, data: await f.arrayBuffer() } : null);
    };
    input.click();
  });
}
