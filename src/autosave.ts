// Autosave: unsaved work is copied to local storage every few seconds, and offered
// back on the next launch if the app closed without saving (crash, power cut...).

import { app, isDirty, loadDoc } from './app';
import { validateDoc, type Doc } from './model';

const KEY = 'sdraw.autosave';
const EVERY_MS = 15000;

interface Saved { doc: Doc; fileName: string; filePath: string | null; savedAt: string }

export function clearAutosave() {
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

function write() {
  if (!isDirty()) return;
  const saved: Saved = { doc: app.doc, fileName: app.fileName, filePath: app.filePath, savedAt: new Date().toISOString() };
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Probably over the storage quota because of big underlay images: keep the drawing without them.
    try { localStorage.setItem(KEY, JSON.stringify({ ...saved, doc: { ...app.doc, underlays: [] } })); } catch { /* give up quietly */ }
  }
}

/** Offer to restore a previous session's unsaved work. Returns true if it was restored. */
export function offerRestore(): boolean {
  let saved: Saved | null = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { saved = null; }
  if (!saved?.doc) return false;
  const when = new Date(saved.savedAt).toLocaleString();
  if (!confirm(`SDraw found unsaved changes to “${saved.fileName}” from ${when}. Restore them?`)) {
    clearAutosave();
    return false;
  }
  try {
    loadDoc(validateDoc(saved.doc), saved.filePath, saved.fileName);
    // Still unsaved: mark the restored state as changed so Save is offered.
    app.savedSnapshot = '';
    return true;
  } catch {
    clearAutosave();
    return false;
  }
}

export function startAutosave() {
  setInterval(write, EVERY_MS);
}
