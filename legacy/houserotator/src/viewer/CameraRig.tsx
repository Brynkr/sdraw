import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { PerspectiveCamera, Vector3, type Group, type Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { registerViewer, type ViewPreset } from '../core/bridge';
import { useStore } from '../core/store';
import { easeInOutCubic, lerp3, presetCamera, DEFAULT_FOV, type SceneBounds, type V3 } from './cameraMath';

interface Anim { t0: number; dur: number; fromPos: V3; fromTgt: V3; toPos: V3; toTgt: V3 }
type ControlsLike = { target: Vector3; update(): void; addEventListener(t: string, f: () => void): void; removeEventListener(t: string, f: () => void): void };

/** Camera animation, auto-fit on project load, and bridge registration. Lives inside the Canvas. */
export default function CameraRig({ bounds, houseRef, projectKey }: {
  bounds: SceneBounds; houseRef: React.RefObject<Group>; projectKey: string;
}) {
  const get = useThree((s) => s.get);
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const anim = useRef<Anim | null>(null);

  const goTo = (pos: V3, tgt: V3, animate: boolean) => {
    const { camera, controls } = get();
    const c = controls as unknown as ControlsLike | null;
    if (!c) return;
    if (!animate) {
      camera.position.set(...pos);
      c.target.set(...tgt);
      c.update();
      anim.current = null;
      return;
    }
    anim.current = {
      t0: performance.now(), dur: 600,
      fromPos: camera.position.toArray() as V3, fromTgt: c.target.toArray() as V3,
      toPos: pos, toTgt: tgt,
    };
  };

  const doPreset = (p: ViewPreset, animate = true) => {
    const { camera, size } = get();
    const fov = (camera as PerspectiveCamera).fov ?? DEFAULT_FOV;
    const r = presetCamera(p, boundsRef.current, fov, size.width / Math.max(1, size.height));
    goTo(r.position, r.target, animate);
  };

  // Auto-fit when a different project is loaded (and once on mount, after controls exist)
  const lastKey = useRef<string | null>(null);
  const controls = useThree((s) => s.controls);
  useEffect(() => {
    if (!controls) return;
    if (lastKey.current !== projectKey) {
      const first = lastKey.current === null;
      lastKey.current = projectKey;
      doPreset('iso', !first);
    }
  }, [projectKey, controls]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stop animating when the user grabs the controls
  useEffect(() => {
    const c = controls as unknown as ControlsLike | null;
    if (!c) return;
    const stop = () => { anim.current = null; };
    c.addEventListener('start', stop);
    return () => c.removeEventListener('start', stop);
  }, [controls]);

  useFrame(() => {
    const a = anim.current;
    if (!a) return;
    const c = get().controls as unknown as ControlsLike | null;
    if (!c) return;
    const t = Math.min(1, (performance.now() - a.t0) / a.dur);
    const e = easeInOutCubic(t);
    get().camera.position.set(...lerp3(a.fromPos, a.toPos, e));
    c.target.set(...lerp3(a.fromTgt, a.toTgt, e));
    c.update();
    if (t >= 1) anim.current = null;
  });

  // Bridge
  useEffect(() => {
    const api = {
      screenshot: () =>
        new Promise<Blob>((resolve, reject) => {
          const { gl, scene, camera } = get();
          gl.render(scene, camera);
          gl.domElement.toBlob((b) => (b ? resolve(b) : reject(new Error('Screenshot failed'))), 'image/png');
        }),
      exportGLB: () =>
        new Promise<ArrayBuffer>((resolve, reject) => {
          const house = houseRef.current as Object3D | null;
          if (!house) return reject(new Error('Nothing to export'));
          // strip the selection highlight (emissive tint) for the export, then restore it
          const restore: Array<() => void> = [];
          house.traverse((o) => {
            const mesh = o as Mesh;
            if (!mesh.isMesh) return;
            for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
              const sm = m as MeshStandardMaterial;
              if (sm.emissive && sm.emissiveIntensity > 0 && sm.emissive.getHex() !== 0) {
                const hex = sm.emissive.getHex();
                const inten = sm.emissiveIntensity;
                sm.emissive.setHex(0);
                sm.emissiveIntensity = 0;
                restore.push(() => { sm.emissive.setHex(hex); sm.emissiveIntensity = inten; });
              }
            }
          });
          const done = () => restore.forEach((f) => f());
          new GLTFExporter().parse(
            house,
            (res) => { done(); res instanceof ArrayBuffer ? resolve(res) : reject(new Error('GLB export returned JSON')); },
            (err) => { done(); reject(err instanceof Error ? err : new Error(String(err))); },
            { binary: true },
          );
        }),
      setPreset: (p: ViewPreset) => {
        if (useStore.getState().ui.walkMode) useStore.getState().setWalkMode(false);
        doPreset(p);
      },
      fit: () => {
        if (useStore.getState().ui.walkMode) useStore.getState().setWalkMode(false);
        doPreset('iso');
      },
    };
    return registerViewer(api);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
