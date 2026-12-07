import type { SiteSettings } from '../core/model';
import { sideEnds, sideLength } from '../core/site';
import { formatMetres, toScreen, type View } from './viewport';

const LINE = '#d13b25';
const ACCENT = '#2f6fed';

/** The land boundary on the 2D plan: dash-dot sides with lengths; corner handles while a side is selected. */
export function BoundaryLayer({ site, view, selected, faded }: { site: SiteSettings; view: View; selected: number | null; faded: boolean }) {
  return (
    <g style={{ pointerEvents: 'none' }} opacity={faded ? 0.35 : 1}>
      {site.boundary.map((_, i) => {
        const [a, b] = sideEnds(site, i);
        const p = toScreen(view, a), q = toScreen(view, b);
        const on = selected === i;
        let angle = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
        if (angle > 90) angle -= 180;
        if (angle <= -90) angle += 180;
        const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
        return (
          <g key={i}>
            <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={on ? ACCENT : LINE} strokeWidth={on ? 3.5 : 2} strokeDasharray="14 4 3 4" />
            {Math.hypot(q.x - p.x, q.y - p.y) > 60 && (
              <text transform={`translate(${mx} ${my}) rotate(${angle})`} y={-5} textAnchor="middle" fontSize={11}
                fill={on ? ACCENT : LINE} stroke="#fff" strokeWidth={3} paintOrder="stroke">{formatMetres(sideLength(site, i))}</text>
            )}
          </g>
        );
      })}
      {selected !== null && site.boundary.map((c, i) => {
        const s = toScreen(view, c);
        return <rect key={i} x={s.x - 5} y={s.y - 5} width={10} height={10} fill="#fff" stroke={ACCENT} strokeWidth={2} />;
      })}
    </g>
  );
}
