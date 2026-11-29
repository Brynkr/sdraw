import { useEffect, useMemo } from 'react';
import { BufferGeometry, DoubleSide, Float32BufferAttribute, MeshBasicMaterial, MeshStandardMaterial } from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { useStore } from '../core/store';
import { MeshBuilder } from '../core/geometry';
import { addSideBox, boundaryDashes, fenceBoxes, sideEnds, sideFence, sideLength, type FenceFinish } from '../core/site';
import type { SiteSettings } from '../core/model';

const FINISH: Record<FenceFinish, { color: string; roughness: number; opacity?: number }> = {
  timber: { color: '#9a7650', roughness: 0.85 },
  paint: { color: '#f4f2ec', roughness: 0.7 },
  wire: { color: '#8d9296', roughness: 0.4 },
  steel: { color: '#3f464c', roughness: 0.5 },
  glass: { color: '#bfe0ee', roughness: 0.05, opacity: 0.3 },
  block: { color: '#a9a69e', roughness: 0.95 },
  cap: { color: '#8c8981', roughness: 0.9 },
  hedge: { color: '#46703a', roughness: 1 },
};
const LINE_COLOR = '#e0462e';
const SEL_COLOR = '#ff9d2e';

function toGeometry(mb: MeshBuilder) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(mb.positions, 3));
  g.setIndex(mb.indices);
  g.computeVertexNormals();
  return g;
}

function useFinishMaterials() {
  const mats = useMemo(() => {
    const make = (selected: boolean) =>
      Object.fromEntries(
        Object.entries(FINISH).map(([k, f]) => {
          const m = new MeshStandardMaterial({ color: f.color, roughness: f.roughness, side: DoubleSide });
          if (f.opacity !== undefined) Object.assign(m, { transparent: true, opacity: f.opacity, depthWrite: false });
          if (selected) { m.emissive.set(SEL_COLOR); m.emissiveIntensity = 0.45; }
          return [k, m];
        }),
      ) as Record<FenceFinish, MeshStandardMaterial>;
    return { base: make(false), selected: make(true), line: new MeshBasicMaterial({ color: LINE_COLOR, side: DoubleSide }) };
  }, []);
  useEffect(() => () => {
    Object.values(mats.base).forEach((m) => m.dispose());
    Object.values(mats.selected).forEach((m) => m.dispose());
    mats.line.dispose();
  }, [mats]);
  return mats;
}

function Side({ site, index, selected, mats }: {
  site: SiteSettings; index: number; selected: boolean; mats: ReturnType<typeof useFinishMaterials>;
}) {
  const [a, b] = sideEnds(site, index);
  const spec = sideFence(site, index);
  const len = sideLength(site, index);
  const key = `${a.x},${a.y},${b.x},${b.y},${spec.type},${spec.height}`;

  const fence = useMemo(() => {
    const byFinish = new Map<FenceFinish, MeshBuilder>();
    for (const box of fenceBoxes(len, spec)) {
      let mb = byFinish.get(box.finish);
      if (!mb) byFinish.set(box.finish, (mb = new MeshBuilder()));
      addSideBox(mb, a, b, box);
    }
    return [...byFinish].map(([finish, mb]) => ({ finish, geom: toGeometry(mb) }));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => fence.forEach((f) => f.geom.dispose()), [fence]);

  const line = useMemo(() => {
    if (!site.showLine) return null;
    const mb = new MeshBuilder();
    for (const d of boundaryDashes(len)) addSideBox(mb, a, b, { ...d, bottom: 0, top: 0.025, thick: 0.14, shift: 0, finish: 'cap' });
    return toGeometry(mb);
  }, [key, site.showLine]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => line?.dispose(), [line]);

  const handlers = {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      if (e.delta < 4) useStore.getState().select('boundary', String(index));
    },
    onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); document.body.style.cursor = 'pointer'; },
    onPointerOut: () => { document.body.style.cursor = 'auto'; },
  };

  return (
    <group name={`boundary-side-${index + 1}`}>
      {fence.map((f) => (
        <mesh key={f.finish} geometry={f.geom} material={(selected ? mats.selected : mats.base)[f.finish]}
          castShadow={f.finish !== 'glass'} receiveShadow {...handlers} />
      ))}
      {line && <mesh geometry={line} material={mats.line} {...handlers} />}
    </group>
  );
}

/** The land boundary line and its fences. */
export default function Site() {
  const site = useStore((s) => s.doc.project.site);
  const show = useStore((s) => s.ui.showSite);
  const selected = useStore((s) => (s.ui.selection.kind === 'boundary' ? s.ui.selection.id : null));
  const mats = useFinishMaterials();
  if (!site || !show) return null;
  return (
    <group name="site">
      {site.boundary.map((_, i) => <Side key={i} site={site} index={i} selected={selected === String(i)} mats={mats} />)}
    </group>
  );
}
