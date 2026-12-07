import type { Project } from '../core/model';
import { isProjectEmpty } from '../core/defaults';
import { validateProject } from '../core/validate';

export const AUTOSAVE_KEY = 'houserotator.autosave';

interface Stored { savedAt: string; project: Project }

export function writeAutosave(project: Project): boolean {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), project } satisfies Stored));
    return true;
  } catch {
    // probably quota (big underlays): retry without underlay images
    try {
      const slim = { ...project, underlays: [] };
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), project: slim } satisfies Stored));
      return true;
    } catch {
      return false;
    }
  }
}

/** The autosaved project (validated), or null when none / empty / unreadable. */
export function readAutosave(): { project: Project; savedAt: string } | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    const { project } = validateProject(parsed.project);
    if (isProjectEmpty(project)) return null;
    return { project, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

export function clearAutosave(): void {
  try { localStorage.removeItem(AUTOSAVE_KEY); } catch { /* ignore */ }
}

/** Debounced autosave of a project source. Returns a stop function. */
export function startAutosave(
  subscribe: (cb: (project: Project) => void) => () => void,
  delayMs = 1000,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsub = subscribe((project) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { if (!isProjectEmpty(project)) writeAutosave(project); }, delayMs);
  });
  return () => { unsub(); if (timer) clearTimeout(timer); };
}
