import { useEffect, useMemo, useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Grid } from '@react-three/drei';
import { PCFSoftShadowMap, type Group } from 'three';
import { useStore } from '../core/store';
import { bboxOfProject, projectTopY, computeRoofGeometry } from '../core/geometry';
import type { Project } from '../core/model';
import House from './House';
import CameraRig from './CameraRig';
import Walk from './Walk';
import Overlay from './Overlay';
import { boundsFromPlan, orbitLimits } from './cameraMath';

const SUN_DIR: [number, number, number] = [0.6, 1, 0.45];

function Sun({ center, radius }: { center: [number, number, number]; radius: number }) {
  const s = radius * 1.4 + 2;
  return (
    <directionalLight
      castShadow
      intensity={2.2}
      position={[center[0] + SUN_DIR[0] * radius * 3, center[1] + SUN_DIR[1] * radius * 3, center[2] + SUN_DIR[2] * radius * 3]}
      target-position={center}
      shadow-mapSize={[2048, 2048]}
      shadow-camera-left={-s}
      shadow-camera-right={s}
      shadow-camera-top={s}
      shadow-camera-bottom={-s}
      shadow-camera-near={0.5}
      shadow-camera-far={radius * 8 + 20}
      shadow-bias={-0.0004}
      shadow-normalBias={0.03}
    />
  );
}

export default function Viewer3D() {
  const levels = useStore((s) => s.doc.project.levels);
  const roof = useStore((s) => s.doc.project.roof);
  const boundary = useStore((s) => (s.ui.showSite ? s.doc.project.site?.boundary : undefined));
  const autoRotate = useStore((s) => s.ui.autoRotate);
  const walkMode = useStore((s) => s.ui.walkMode);
  const houseRef = useRef<Group>(null);
  const downPos = useRef<[number, number]>([0, 0]);

  const wallCount = useMemo(() => levels.reduce((n, l) => n + l.walls.length, 0), [levels]);

  const bounds = useMemo(() => {
    const p = { levels, roof } as Project;
    let bbox = wallCount ? bboxOfProject(p) : null;
    // fit the whole section when its boundary is showing
    if (boundary?.length) {
      const pts = [...boundary, ...(bbox ? [bbox.min, bbox.max] : [])];
      const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
      bbox = { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
    }
    let top = projectTopY(p);
    const rg = wallCount ? computeRoofGeometry(p) : null;
    if (rg) top = Math.max(top, rg.ridgeY ?? rg.baseY + 0.15);
    return boundsFromPlan(bbox, top);
  }, [levels, roof, wallCount, boundary]);

  // Refit only when a different project is loaded: level ids / file path identify it (not edits or renames).
  const filePath = useStore((s) => s.doc.filePath);
  const keyForRig = `${levels.map((l) => l.id).join(',')}|${filePath ?? ''}`;

  useEffect(() => () => { document.body.style.cursor = 'auto'; }, []);

  const lim = orbitLimits(bounds);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0, overflow: 'hidden', background: '#cfe3f2' }}>
      <div
        className="hr-viewer-canvas"
        style={{ position: 'absolute', inset: 0 }}
        onPointerDownCapture={(e) => { downPos.current = [e.clientX, e.clientY]; }}
      >
        <Canvas
          shadows={{ type: PCFSoftShadowMap }}
          dpr={[1, 2]}
          gl={{ antialias: true, preserveDrawingBuffer: true }}
          camera={{ fov: 45, near: 0.1, far: 1000, position: [12, 10, 12] }}
          onPointerMissed={(e) => {
            const [x, y] = downPos.current;
            if (Math.hypot(e.clientX - x, e.clientY - y) < 4) useStore.getState().clearSelection();
          }}
        >
          <color attach="background" args={['#cfe3f2']} />
          <fog attach="fog" args={['#cfe3f2', 80, 400]} />
          <hemisphereLight args={['#dbeeff', '#7a8a6a', 0.9]} />
          <Sun center={bounds.center} radius={bounds.footprint} />

          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow raycast={() => null}>
            <planeGeometry args={[600, 600]} />
            <meshStandardMaterial color="#9fb88a" roughness={1} />
          </mesh>
          <Grid
            position={[0, -0.01, 0]}
            args={[200, 200]}
            cellSize={1}
            cellThickness={0.6}
            cellColor="#7e9570"
            sectionSize={5}
            sectionThickness={1}
            sectionColor="#5f7a52"
            fadeDistance={60}
            fadeStrength={1.5}
            infiniteGrid
            raycast={() => null}
          />

          <House groupRef={houseRef} />

          <OrbitControls
            makeDefault
            enabled={!walkMode}
            enableDamping
            dampingFactor={0.12}
            autoRotate={autoRotate && !walkMode}
            autoRotateSpeed={1.2}
            zoomToCursor
            minPolarAngle={0}
            maxPolarAngle={Math.PI * 0.495}
            minDistance={lim.minDistance}
            maxDistance={lim.maxDistance}
          />
          <CameraRig bounds={bounds} houseRef={houseRef} projectKey={keyForRig} />
          {walkMode && <Walk bounds={bounds} />}
        </Canvas>
      </div>
      <Overlay empty={wallCount === 0} levelCount={levels.length} />
    </div>
  );
}
