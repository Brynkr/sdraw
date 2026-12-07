import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../core/store';
import { isProjectEmpty } from '../core/defaults';
import { getPlatform } from '../platform';
import Viewer3D from '../viewer/Viewer3D';
import PlanEditor2D from '../editor/PlanEditor2D';
import Toolbar from '../ui/Toolbar';
import ToolPalette from '../ui/ToolPalette';
import PropertiesPanel from '../ui/PropertiesPanel';
import LevelsPanel from '../ui/LevelsPanel';
import RoofMaterialsPanel from '../ui/RoofMaterialsPanel';
import SitePanel from '../ui/SitePanel';
import StatusBar from '../ui/StatusBar';
import WelcomeDialog from '../ui/WelcomeDialog';
import { useGlobalShortcuts } from '../ui/shortcuts';
import { ErrorBoundary } from './ErrorBoundary';

export default function App() {
  useGlobalShortcuts();
  const viewMode = useStore((s) => s.ui.viewMode);
  const welcomeOpen = useStore((s) => s.ui.welcomeOpen);
  const setWelcomeOpen = useStore((s) => s.setWelcomeOpen);
  const name = useStore((s) => s.doc.project.name);
  const dirty = useStore((s) => s.doc.dirty);
  const filePath = useStore((s) => s.doc.filePath);

  // First run: empty project -> welcome card
  useEffect(() => {
    if (isProjectEmpty(useStore.getState().doc.project)) setWelcomeOpen(true);
  }, [setWelcomeOpen]);

  // Resizable split
  const [split, setSplit] = useState(0.5); // fraction for the 2D pane
  const areaRef = useRef<HTMLDivElement>(null);
  const onDividerDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    const el = areaRef.current;
    if (!el) return;
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      setSplit(Math.min(0.85, Math.max(0.15, (ev.clientX - r.left) / r.width)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, []);

  const show2D = viewMode === '2d' || viewMode === 'split';
  const show3D = viewMode === '3d' || viewMode === 'split';

  return (
    <div className="app">
      <Toolbar />
      <div className="app-body">
        <ToolPalette />
        <div className="viewport-area" ref={areaRef}>
          {show2D && (
            <div className="pane pane-2d" style={viewMode === 'split' ? { flex: `0 0 ${split * 100}%` } : { flex: 1 }}>
              <ErrorBoundary name="2D editor"><PlanEditor2D /></ErrorBoundary>
            </div>
          )}
          {viewMode === 'split' && (
            <div className="divider" role="separator" aria-orientation="vertical" onPointerDown={onDividerDown} />
          )}
          {show3D && (
            <div className="pane pane-3d" style={{ flex: 1 }}>
              <ErrorBoundary name="3D viewer"><Viewer3D /></ErrorBoundary>
            </div>
          )}
        </div>
        <aside className="side-panels">
          <ErrorBoundary name="Properties"><PropertiesPanel /></ErrorBoundary>
          <ErrorBoundary name="Levels"><LevelsPanel /></ErrorBoundary>
          <ErrorBoundary name="Land boundary"><SitePanel /></ErrorBoundary>
          <ErrorBoundary name="Roof and materials"><RoofMaterialsPanel /></ErrorBoundary>
        </aside>
      </div>
      <StatusBar />
      {welcomeOpen && <WelcomeDialog />}
    </div>
  );
}
