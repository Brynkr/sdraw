import { useStore, type Tool } from '../core/store';

const TOOLS: { tool: Tool; label: string; key: string; path: string }[] = [
  { tool: 'select', label: 'Select', key: 'V', path: 'M5 3l14 7-6 2-2 6z' },
  { tool: 'wall', label: 'Wall', key: 'W', path: 'M3 8h18v8H3z M9 8v8 M15 8v8' },
  { tool: 'door', label: 'Door', key: 'D', path: 'M6 21V4h10v17 M6 21h12 M13 12.5h.01' },
  { tool: 'window', label: 'Window', key: 'N', path: 'M5 4h14v16H5z M12 4v16 M5 12h14' },
  { tool: 'room', label: 'Room', key: 'R', path: 'M4 5l12-1 4 6-2 9-12 1z' },
  { tool: 'boundary', label: 'Boundary', key: 'B', path: 'M4 3v18 M12 3v18 M20 3v18 M2 8h20 M2 16h20' },
];

export default function ToolPalette() {
  const active = useStore((s) => s.ui.activeTool);
  const setTool = useStore((s) => s.setTool);
  return (
    <nav className="tool-palette" aria-label="Tools">
      {TOOLS.map((t) => (
        <button key={t.tool} className={'tool-btn' + (active === t.tool ? ' active' : '')} aria-pressed={active === t.tool}
          title={`${t.label} (${t.key})`} aria-label={`${t.label} tool`} onClick={() => setTool(t.tool)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={t.path} /></svg>
          <kbd>{t.key}</kbd>
        </button>
      ))}
    </nav>
  );
}
