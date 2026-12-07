/** Registry through which the UI talks to the 3D viewer without importing it. */
export type ViewPreset = 'top' | 'front' | 'back' | 'left' | 'right' | 'iso';

export interface ViewerApi {
  screenshot(): Promise<Blob>;
  exportGLB(): Promise<ArrayBuffer>;
  setPreset(p: ViewPreset): void;
  fit(): void;
}

let current: ViewerApi | null = null;

/** Register the viewer (call on mount). Returns an unregister function (call on unmount). */
export function registerViewer(api: ViewerApi): () => void {
  current = api;
  return () => {
    if (current === api) current = null;
  };
}

/** The registered viewer, or null if the 3D view is not mounted (e.g. viewMode '2d'). */
export function getViewer(): ViewerApi | null {
  return current;
}
