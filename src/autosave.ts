// Autosave: unsaved work is copied to local storage every few seconds, and offered
// back on the next launch if the app closed without saving (crash, power cut...).

import { app, docRev, isDirty, loadDoc, markUnsaved } from './app';
import { validateDoc, type Doc } from './model';
import { choose, toast } from './dialog';
import { zoomToFit } from './canvas';

const KEY = 'sdraw.autosave';
const EVERY_MS = 15000;

interface Saved { doc: Doc; fileName: string; filePath: string | null; savedAt: string }

export function clearAutosave() {
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

/** Browsers allow about this many characters; images past it can't be kept. */
const MAX_CHARS = 5_000_000;
/** What was written last, so an idle drawing isn't written again and again. */
let written = '';

function write() {
  const key = `${docRev()} ${app.filePath} ${app.fileName}`;
  if (key === written || !isDirty()) return;
  written = key;
  const saved: Saved = { doc: app.doc, fileName: app.fileName, filePath: app.filePath, savedAt: new Date().toISOString() };
  const noImages = (): Saved => ({ ...saved, doc: { ...app.doc, underlays: [] } });
  const tooBig = app.doc.underlays.reduce((n, u) => n + u.dataUrl.length, 0) > MAX_CHARS;
  try {
    localStorage.setItem(KEY, JSON.stringify(tooBig ? noImages() : saved));
  } catch {
    // Over the storage quota because of big underlay images: keep the drawing without them.
    try { localStorage.setItem(KEY, JSON.stringify(noImages())); } catch { /* give up quietly */ }
  }
}

/** Offer to restore a previous session's unsaved work (if there is any). Resolves true if it was restored. */
export async function offerRestore(): Promise<boolean> {
  let saved: Saved | null = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { saved = null; }
  if (!saved?.doc) return false;
  const when = new Date(saved.savedAt).toLocaleString();
  const n = Array.isArray(saved.doc.shapes) ? saved.doc.shapes.length : 0;
  const choice = await choose('Restore unsaved work?',
    `SDraw closed without saving changes to “${saved.fileName}”. A copy from ${when} (${n} shape${n === 1 ? '' : 's'}) was kept.`, [
      { label: 'Discard it', value: 'discard' as const, danger: true },
      { label: 'Restore', value: 'restore' as const, primary: true },
    ]);
  if (choice !== 'restore') {
    // Esc leaves the copy alone until something new is drawn; Discard drops it now.
    if (choice === 'discard') clearAutosave();
    return false;
  }
  try {
    loadDoc(validateDoc(saved.doc), saved.filePath, saved.fileName);
    // Still unsaved: mark the restored state as changed so Save is offered.
    markUnsaved();
    zoomToFit();
    return true;
  } catch (e) {
    clearAutosave();
    toast(`Could not restore the unsaved copy: ${(e as Error).message}`);
    return false;
  }
}

export function startAutosave() {
  // In a quiet moment, so it doesn't interrupt drawing.
  const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 0));
  setInterval(() => idle(write, { timeout: 5000 }), EVERY_MS);
}
