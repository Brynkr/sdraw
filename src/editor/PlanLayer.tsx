import { memo, useMemo } from 'react';
import type { Level, Material, Opening, Underlay, Wall } from '../core/model';
import { polygonArea, polygonCentroid, wallLength } from '../core/geometry';
import { levelWallOutlines, pointsAttr } from './outline';
import type { Selection } from '../core/store';

const NS = { vectorEffect: 'non-scaling-stroke' as const };
const WALL_FILL = '#6b7280';
const ACCENT = '#2f6fed';

/** Opening symbol in wall-local coordinates (x along the wall, y across; metres). */
export function OpeningSymbol({ wall, opening, selected, tint }: { wall: Wall; opening: Pick<Opening, 'kind' | 'offset' | 'width'>; selected?: boolean; tint?: string }) {
  const len = wallLength(wall);
  const ang = (Math.atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x) * 180) / Math.PI;
  const t = wall.thickness;
  const w = Math.min(opening.width, Math.max(len, 0.01));
  const x0 = opening.offset - w / 2;
  const stroke = tint ?? (selected ? ACCENT : '#1f2430');
  const sw = selected ? 2 : 1.25;
  return (
    <g transform={`translate(${wall.start.x} ${wall.start.y}) rotate(${ang})`} fill="none" stroke={stroke} strokeWidth={sw}>
      <rect x={x0} y={-t / 2} width={w} height={t} fill={tint ? 'rgba(255,255,255,0.7)' : '#fbfbfa'} stroke="none" {...NS} />
      {opening.kind === 'door' ? (
        <>
          <line x1={x0} y1={0} x2={x0} y2={w} {...NS} />
          <path d={`M ${x0 + w} 0 A ${w} ${w} 0 0 1 ${x0} ${w}`} strokeDasharray="4 3" {...NS} />
          <line x1={x0} y1={-t / 2} x2={x0} y2={t / 2} {...NS} />
          <line x1={x0 + w} y1={-t / 2} x2={x0 + w} y2={t / 2} {...NS} />
        </>
      ) : (
        <>
          <rect x={x0} y={-t / 2} width={w} height={t} {...NS} />
          <line x1={x0} y1={-t / 6} x2={x0 + w} y2={-t / 6} {...NS} />
          <line x1={x0} y1={t / 6} x2={x0 + w} y2={t / 6} {...NS} />
        </>
      )}
    </g>
  );
}

interface Props {
  level: Level | undefined;
  below: Level | undefined;
  underlays: Underlay[];
  materials: Record<string, Material>;
  selection: Selection;
  k: number;
  ox: number;
  oy: number;
}

function PlanLayerImpl({ level, below, underlays, materials, selection, k, ox, oy }: Props) {
  const outlines = useMemo(() => (level ? levelWallOutlines(level.walls) : {}), [level]);
  const belowOutlines = useMemo(() => (below ? levelWallOutlines(below.walls) : {}), [below]);
  const wallById = useMemo(() => new Map((level?.walls ?? []).map((w) => [w.id, w])), [level]);
  const selWall = selection.kind === 'wall' ? selection.id : null;

  return (
    <>
      <g transform={`scale(${k}) translate(${-ox} ${-oy})`}>
        {underlays.filter((u) => u.visible).map((u) => (
          <image
            key={u.id}
            href={u.dataUrl}
            x={u.position.x}
            y={u.position.y}
            width={u.pixelWidth * u.metersPerPixel}
            height={u.pixelHeight * u.metersPerPixel}
            opacity={u.opacity}
            preserveAspectRatio="none"
            transform={`rotate(${u.rotationDeg} ${u.position.x} ${u.position.y})`}
            style={{ pointerEvents: 'none' }}
          />
        ))}
        {below && (
          <g opacity={0.25} style={{ pointerEvents: 'none' }}>
            {below.walls.map((w) => (
              <polygon key={w.id} points={pointsAttr(belowOutlines[w.id])} fill={WALL_FILL} stroke={WALL_FILL} strokeWidth={1} {...NS} />
            ))}
          </g>
        )}
        {level?.rooms.map((r) => {
          const c = materials[r.floorMaterialId]?.color ?? '#c49a62';
          const sel = selection.kind === 'room' && selection.id === r.id;
          return (
            <polygon key={r.id} points={pointsAttr(r.polygon)} fill={c} fillOpacity={sel ? 0.6 : 0.35}
              stroke={sel ? ACCENT : 'none'} strokeWidth={2} {...NS} />
          );
        })}
        {level && (
          <>
            {/* outline pass, then fill pass hides inner joint strokes */}
            {level.walls.map((w) => (
              <polygon key={'o' + w.id} points={pointsAttr(outlines[w.id])} fill="none"
                stroke={w.id === selWall ? ACCENT : '#1f2430'} strokeWidth={w.id === selWall ? 4 : 3} strokeLinejoin="miter" {...NS} />
            ))}
            {level.walls.map((w) => (
              <polygon key={'f' + w.id} points={pointsAttr(outlines[w.id])} fill={w.id === selWall ? '#9db9f5' : '#8a8f98'} stroke="none" />
            ))}
            {level.openings.map((o) => {
              const w = wallById.get(o.wallId);
              return w ? <OpeningSymbol key={o.id} wall={w} opening={o} selected={selection.kind === 'opening' && selection.id === o.id} /> : null;
            })}
          </>
        )}
      </g>
      {k >= 8 && level?.rooms.map((r) => {
        if (r.polygon.length < 3) return null;
        const c = polygonCentroid(r.polygon);
        const sx = (c.x - ox) * k, sy = (c.y - oy) * k;
        return (
          <text key={'t' + r.id} x={sx} y={sy} textAnchor="middle" fontSize={12} fill="#1f2430" style={{ pointerEvents: 'none', userSelect: 'none' }}>
            <tspan x={sx} dy="-0.2em" fontWeight={600}>{r.name}</tspan>
            <tspan x={sx} dy="1.25em" fill="#4b5563">{polygonArea(r.polygon).toFixed(1)} m²</tspan>
          </text>
        );
      })}
    </>
  );
}

export const PlanLayer = memo(PlanLayerImpl);
