import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { PointerLockControls } from '@react-three/drei';
import { Vector3 } from 'three';
import { useStore, getActiveLevel } from '../core/store';
import { levelWallPieces, polygonCentroid } from '../core/geometry';
import { resolveCollisions, walkVector, chooseWalkStart, type FootBox, type SceneBounds } from './cameraMath';

const EYE = 1.6;
const RADIUS = 0.25;
const WALK = 2.5;
const RUN = 5;

/** First-person mode. Mounted only while ui.walkMode is true. */
export default function Walk({ bounds }: { bounds: SceneBounds }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target: Vector3; enabled: boolean; update(): void } | null;
  const setWalkMode = useStore((s) => s.setWalkMode);
  const level = useStore((s) => getActiveLevel(s));
  const keys = useRef(new Set<string>());
  const saved = useRef<{ pos: Vector3; tgt: Vector3 } | null>(null);

  const boxes = useMemo<FootBox[]>(() => {
    if (!level) return [];
    const out: FootBox[] = [];
    for (const list of Object.values(levelWallPieces(level))) {
      for (const p of list) {
        // pieces that reach down to the floor / below head height block movement; lintels do not
        if (p.kind === 'above') continue;
        out.push({ cx: p.center[0], cz: p.center[2], halfLen: p.size[0] / 2, halfThick: p.size[2] / 2, rotY: p.rotationY });
      }
    }
    return out;
  }, [level]);
  const boxesRef = useRef(boxes);
  boxesRef.current = boxes;
  const elevRef = useRef(0);
  elevRef.current = level?.elevation ?? 0;

  // enter: remember orbit camera, drop to the start position; exit: restore
  useEffect(() => {
    if (controls) {
      saved.current = { pos: camera.position.clone(), tgt: controls.target.clone() };
      controls.enabled = false;
    }
    const act = getActiveLevel(useStore.getState());
    const cands: Array<[number, number]> = [];
    for (const r of act?.rooms ?? []) {
      const c = polygonCentroid(r.polygon);
      cands.push([c.x, c.y]);
    }
    cands.push([bounds.center[0], bounds.center[2]]);
    const st = chooseWalkStart(cands, boxesRef.current, 0.5);
    camera.position.set(st.x, elevRef.current + EYE, st.z);
    camera.rotation.set(0, 0, 0);
    camera.lookAt(st.x - Math.sin(st.yaw), elevRef.current + EYE, st.z - Math.cos(st.yaw));
    return () => {
      if (controls && saved.current) {
        camera.position.copy(saved.current.pos);
        controls.target.copy(saved.current.tgt);
        controls.enabled = true;
        controls.update();
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Escape') { (document.activeElement as HTMLElement | null)?.blur?.(); useStore.getState().setWalkMode(false); }
      else if (!typing(e)) keys.current.add(e.code);
    };
    const up = (e: KeyboardEvent) => { keys.current.delete(e.code); };
    const blur = () => keys.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  const dir = useRef(new Vector3());
  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const k = keys.current;
    const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const str = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    if (fwd || str) {
      const speed = k.has('ShiftLeft') || k.has('ShiftRight') ? RUN : WALK;
      camera.getWorldDirection(dir.current);
      const yaw = Math.atan2(-dir.current.x, -dir.current.z);
      const [mx, mz] = walkVector(yaw, fwd, str, speed, dt);
      const [nx, nz] = resolveCollisions(camera.position.x + mx, camera.position.z + mz, RADIUS, boxesRef.current);
      camera.position.x = nx;
      camera.position.z = nz;
    }
    const targetY = elevRef.current + EYE;
    camera.position.y += (targetY - camera.position.y) * Math.min(1, dt * 8);
  });

  return <PointerLockControls selector=".hr-viewer-canvas" onUnlock={() => setWalkMode(false)} />;
}
