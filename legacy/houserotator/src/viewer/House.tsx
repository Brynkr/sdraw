import { memo, useEffect, useMemo } from 'react';
import { DoubleSide, MeshStandardMaterial, BufferGeometry, Float32BufferAttribute, type Group } from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { useStore } from '../core/store';
import {
  levelWallPieces, levelSlabs, openingPanel, computeRoofGeometry,
  type WallBox, type Slab,
} from '../core/geometry';
import type { Level, Material, Project, RoofSettings } from '../core/model';
import { computeLowerRoof, upperLevelOf } from '../core/roofs';
import { buildSlabGeometry } from './slabGeometry';
import Site from './Site';

/* ---------------- materials ---------------- */

const SEL_COLOR = '#ff9d2e';

class MaterialCache {
  private base = new Map<string, MeshStandardMaterial>();
  private sel = new Map<string, MeshStandardMaterial>();
  constructor(private mats: Record<string, Material>) {}
  private make(key: string, color: string, roughness: number, extra?: Partial<MeshStandardMaterial>) {
    const m = new MeshStandardMaterial({ color, roughness, side: DoubleSide });
    if (extra) Object.assign(m, extra);
    this.base.set(key, m);
    return m;
  }
  get(id: string | undefined, selected: boolean, fallback = '#bdbdbd'): MeshStandardMaterial {
    const key = id ?? '__none';
    let m = this.base.get(key);
    if (!m) {
      const d = id ? this.mats[id] : undefined;
      m = this.make(key, d?.color ?? fallback, d?.roughness ?? 0.9);
    }
    return selected ? this.selected(key, m) : m;
  }
  glass(selected: boolean) {
    let m = this.base.get('__glass');
    if (!m) {
      const g = this.mats['mat-glass'];
      m = this.make('__glass', g?.color ?? '#9ec9e8', 0.05, { transparent: true, opacity: 0.35, depthWrite: false });
    }
    return selected ? this.selected('__glass', m) : m;
  }
  door(selected: boolean) {
    let m = this.base.get('__door');
    if (!m) m = this.make('__door', this.mats['mat-timber']?.color ?? '#8b5a2b', 0.7);
    return selected ? this.selected('__door', m) : m;
  }
  private selected(key: string, m: MeshStandardMaterial) {
    let s = this.sel.get(key);
    if (!s) {
      s = m.clone();
      s.emissive.set(SEL_COLOR);
      s.emissiveIntensity = 0.45;
      this.sel.set(key, s);
    }
    return s;
  }
  dispose() {
    this.base.forEach((m) => m.dispose());
    this.sel.forEach((m) => m.dispose());
  }
}

function useMaterialCache(materials: Record<string, Material>) {
  const cache = useMemo(() => new MaterialCache(materials), [materials]);
  useEffect(() => () => cache.dispose(), [cache]);
  return cache;
}

/* ---------------- interaction ---------------- */

const setCursor = (c: string) => { document.body.style.cursor = c; };
function clickHandlers(onSelect: () => void) {
  return {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      if (e.delta < 4) onSelect();
    },
    onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setCursor('pointer'); },
    onPointerOut: () => setCursor('auto'),
  };
}

/* ---------------- walls ---------------- */

const num = (n: number) => n.toFixed(4);
const pieceSig = (p: WallBox) => `${p.center.map(num)}|${p.size.map(num)}|${num(p.rotationY)}`;

const WallView = memo(function WallView(props: {
  id: string; sig: string; pieces: WallBox[]; mat: MeshStandardMaterial;
}) {
  const { id, pieces, mat } = props;
  const select = useStore.getState().select;
  const h = useMemo(() => clickHandlers(() => select('wall', id)), [id, select]);
  return (
    <group>
      {pieces.map((p, i) => (
        <mesh key={i} position={p.center} rotation={[0, p.rotationY, 0]} material={mat} castShadow receiveShadow {...h}>
          <boxGeometry args={p.size} />
        </mesh>
      ))}
    </group>
  );
}, (a, b) => a.id === b.id && a.sig === b.sig && a.mat === b.mat);

const OpeningView = memo(function OpeningView(props: {
  id: string; kind: 'door' | 'window'; sig: string;
  center: [number, number, number]; size: [number, number, number]; rotationY: number;
  mat: MeshStandardMaterial;
}) {
  const { id, kind, center, size, rotationY, mat } = props;
  const select = useStore.getState().select;
  const h = useMemo(() => clickHandlers(() => select('opening', id)), [id, select]);
  return (
    <mesh position={center} rotation={[0, rotationY, 0]} material={mat} castShadow={kind === 'door'} {...h}>
      <boxGeometry args={size} />
    </mesh>
  );
}, (a, b) => a.id === b.id && a.sig === b.sig && a.mat === b.mat && a.kind === b.kind);

const SlabView = memo(function SlabView(props: {
  slab: Slab; sig: string; mat: MeshStandardMaterial;
}) {
  const { slab, mat } = props;
  const select = useStore.getState().select;
  const geom = useMemo(() => buildSlabGeometry(slab), [props.sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => geom?.dispose(), [geom]);
  const roomId = slab.roomId;
  const h = useMemo(
    () => (roomId ? clickHandlers(() => select('room', roomId)) : {}),
    [roomId, select],
  );
  if (!geom) return null;
  return <mesh geometry={geom} material={mat} receiveShadow castShadow {...h} />;
}, (a, b) => a.sig === b.sig && a.mat === b.mat);

const slabSig = (s: Slab) =>
  `${s.roomId ?? ''}|${num(s.top)}|${num(s.bottom)}|${s.polygon.map((p) => num(p.x) + ',' + num(p.y)).join(';')}`;

const LevelView = memo(function LevelView(props: {
  level: Level; cache: MaterialCache; selKind: string | null; selId: string | null;
}) {
  const { level, cache, selKind, selId } = props;
  const pieces = useMemo(() => levelWallPieces(level), [level]);
  const wallSigs = useMemo(() => {
    const out: Record<string, string> = {};
    for (const w of level.walls) out[w.id] = (pieces[w.id] ?? []).map(pieceSig).join('#');
    return out;
  }, [level.walls, pieces]);
  const panels = useMemo(() => {
    const byId = new Map(level.walls.map((w) => [w.id, w]));
    const out: Array<{ id: string; kind: 'door' | 'window'; sig: string; p: NonNullable<ReturnType<typeof openingPanel>> }> = [];
    for (const o of level.openings) {
      const w = byId.get(o.wallId);
      if (!w) continue;
      const p = openingPanel(w, o, level.elevation);
      if (p) out.push({ id: o.id, kind: o.kind, sig: `${o.kind}|${p.center.map(num)}|${p.size.map(num)}|${num(p.rotationY)}`, p });
    }
    return out;
  }, [level.walls, level.openings, level.elevation]);
  const slabs = useMemo(() => levelSlabs(level), [level]);

  return (
    <group>
      {level.walls.map((w) => (
        <WallView
          key={w.id}
          id={w.id}
          sig={wallSigs[w.id]}
          pieces={pieces[w.id] ?? []}
          mat={cache.get(w.materialId, selKind === 'wall' && selId === w.id)}
        />
      ))}
      {panels.map(({ id, kind, sig, p }) => (
        <OpeningView
          key={id}
          id={id}
          kind={kind}
          sig={sig}
          center={p.center}
          size={p.size}
          rotationY={p.rotationY}
          mat={kind === 'window' ? cache.glass(selKind === 'opening' && selId === id) : cache.door(selKind === 'opening' && selId === id)}
        />
      ))}
      {slabs.map((s, i) => {
        const room = s.roomId ? level.rooms.find((r) => r.id === s.roomId) : undefined;
        return (
          <SlabView
            key={s.roomId ?? `slab-${i}`}
            slab={s}
            sig={slabSig(s)}
            mat={cache.get(s.materialId ?? room?.floorMaterialId ?? 'mat-concrete', selKind === 'room' && !!s.roomId && selId === s.roomId, '#a8a29a')}
          />
        );
      })}
    </group>
  );
});

/* ---------------- roof ---------------- */

function Roof({ levels, roof, cache, visible }: { levels: Level[]; roof: RoofSettings; cache: MaterialCache; visible: boolean }) {
  const built = useMemo(() => {
    const g = computeRoofGeometry({ levels, roof } as Project);
    if (!g) return null;
    const bg = new BufferGeometry();
    bg.setAttribute('position', new Float32BufferAttribute(g.positions, 3));
    bg.setIndex(g.indices);
    bg.computeVertexNormals();
    if (g.gableEndStart !== undefined) {
      // group 0 = roof planes (roof material), group 1 = gable-end triangles (wall material)
      bg.addGroup(0, g.gableEndStart, 0);
      bg.addGroup(g.gableEndStart, g.indices.length - g.gableEndStart, 1);
    }
    let wallMat: string | undefined;
    for (let i = levels.length - 1; i >= 0 && !wallMat; i--) wallMat = levels[i].walls[0]?.materialId;
    return { bg, split: g.gableEndStart !== undefined, wallMat: wallMat ?? 'mat-plaster' };
  }, [levels, roof]);
  useEffect(() => () => built?.bg.dispose(), [built]);
  if (!built || !visible) return null;
  const roofMat = cache.get(roof.materialId, false, '#4b4f57');
  const material = built.split ? [roofMat, cache.get(built.wallMat, false, '#e8e4dc')] : roofMat;
  return <mesh geometry={built.bg} material={material} castShadow receiveShadow />;
}

function LowerRoof({ level, upper, roof, cache }: { level: Level; upper: Level; roof: RoofSettings; cache: MaterialCache }) {
  const built = useMemo(() => {
    const g = computeLowerRoof(level, upper, roof);
    if (!g) return null;
    const bg = new BufferGeometry();
    bg.setAttribute('position', new Float32BufferAttribute(g.positions, 3));
    bg.setIndex(g.indices);
    bg.computeVertexNormals();
    if (g.gableEndStart !== undefined) {
      bg.addGroup(0, g.gableEndStart, 0);
      bg.addGroup(g.gableEndStart, g.indices.length - g.gableEndStart, 1);
    }
    const wallMat = level.walls[0]?.materialId ?? 'mat-plaster';
    return { bg, split: g.gableEndStart !== undefined, wallMat, materialId: g.materialId };
  }, [level, upper, roof]);
  useEffect(() => () => built?.bg.dispose(), [built]);
  if (!built) return null;
  const roofMat = cache.get(built.materialId, false, '#4b4f57');
  const material = built.split ? [roofMat, cache.get(built.wallMat, false, '#e8e4dc')] : roofMat;
  // not selectable: no pointer handlers, and excluded from raycasts
  return <mesh geometry={built.bg} material={material} castShadow receiveShadow raycast={() => null} />;
}

/** Whether the lower roof of level `i` shows: roof toggle on, and the level above it is visible in the cutaway. */
export function lowerRoofVisible(showRoof: boolean, cutaway: number | null, upperIndex: number) {
  return showRoof && (cutaway === null || upperIndex <= cutaway);
}

/* ---------------- house ---------------- */

export function roofVisible(showRoof: boolean, cutaway: number | null, levelCount: number) {
  return showRoof && (cutaway === null || cutaway >= levelCount - 1);
}

export default function House({ groupRef }: { groupRef: React.Ref<Group> }) {
  const levels = useStore((s) => s.doc.project.levels);
  const materials = useStore((s) => s.doc.project.materials);
  const roof = useStore((s) => s.doc.project.roof);
  const cutaway = useStore((s) => s.ui.levelCutaway);
  const showRoof = useStore((s) => s.ui.showRoof);
  const selKind = useStore((s) => s.ui.selection.kind);
  const selId = useStore((s) => s.ui.selection.id);
  const cache = useMaterialCache(materials);

  return (
    <group ref={groupRef} name="house">
      {levels.map((l, i) =>
        cutaway !== null && i > cutaway ? null : (
          <LevelView key={l.id} level={l} cache={cache} selKind={selKind} selId={selId} />
        ),
      )}
      {levels.map((l, i) => {
        const upper = upperLevelOf(levels, i);
        if (!upper || !lowerRoofVisible(showRoof, cutaway, levels.indexOf(upper))) return null;
        return <LowerRoof key={l.id} level={l} upper={upper} roof={roof} cache={cache} />;
      })}
      <Roof levels={levels} roof={roof} cache={cache} visible={roofVisible(showRoof, cutaway, levels.length)} />
      <Site />
    </group>
  );
}
