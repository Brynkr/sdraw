// How much of the computer to use. "Automatic" sizes things to the machine: a small one spends
// less memory and graphics power, a big one gets sharper shadows, longer undo and larger exports.
// View > Performance overrides it. The drawing itself is the same either way.

export type PerfMode = 'auto' | 'low' | 'high';
export type Tier = 'low' | 'medium' | 'high';

export interface Budget {
  tier: Tier;
  /** Undo steps kept. */
  undoSteps: number;
  /** 3D: most pixels per CSS pixel (screens can report 2 to 4). */
  maxPixelRatio: number;
  /** 3D: shadow map side, in pixels. */
  shadowSize: number;
  softShadows: boolean;
  powerPreference: 'low-power' | 'default' | 'high-performance';
  /** 3D: draw with fewer pixels while the view is moving if frames take too long. */
  adaptive: boolean;
  /** How long a closed 3D view keeps its graphics memory (ms). */
  keep3dMs: number;
  /** Largest PNG export, in pixels (4 bytes each while it is being made). */
  exportPixels: number;
}

const BUDGETS: Record<Tier, Omit<Budget, 'tier'>> = {
  low: {
    undoSteps: 300, maxPixelRatio: 1.5, shadowSize: 1024, softShadows: false, powerPreference: 'low-power',
    adaptive: true, keep3dMs: 15_000, exportPixels: 40e6,
  },
  medium: {
    undoSteps: 300, maxPixelRatio: 2, shadowSize: 2048, softShadows: true, powerPreference: 'default',
    adaptive: true, keep3dMs: 120_000, exportPixels: 100e6,
  },
  high: {
    undoSteps: 1000, maxPixelRatio: Infinity, shadowSize: 4096, softShadows: true, powerPreference: 'high-performance',
    adaptive: true, keep3dMs: Infinity, exportPixels: 144e6,
  },
};

/** What Automatic picks. memory is in GB (undefined where the browser won't say). */
export function tierFor(memory: number | undefined, cores: number): Tier {
  if (cores <= 2 || (memory !== undefined && memory <= 4)) return 'low';
  return memory !== undefined && memory >= 8 && cores >= 8 ? 'high' : 'medium';
}

const KEY = 'sdraw.performance';
let mode: PerfMode = 'auto';
try {
  const v = localStorage.getItem(KEY);
  if (v === 'low' || v === 'high') mode = v;
} catch { /* storage unavailable */ }

let current: Budget | null = null;
const listeners: (() => void)[] = [];
export const onPerfChange = (f: () => void) => { listeners.push(f); };

export const perfMode = () => mode;
export function budget(): Budget {
  if (!current) {
    const nav = (globalThis as { navigator?: Navigator & { deviceMemory?: number } }).navigator;
    const tier = mode === 'auto' ? tierFor(nav?.deviceMemory, nav?.hardwareConcurrency ?? 4) : mode;
    current = { tier, ...BUDGETS[tier] };
    // Asked for best quality: never trade it for speed.
    if (mode === 'high') current.adaptive = false;
  }
  return current;
}

export function setPerfMode(m: PerfMode) {
  if (m === mode) return;
  mode = m;
  current = null;
  try {
    if (m === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, m);
  } catch { /* storage unavailable */ }
  listeners.forEach((f) => f());
}
