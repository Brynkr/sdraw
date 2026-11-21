/** Shared types for the PDF plan detector. All page-space values are PDF points, origin top-left, y down. */

export interface Pt { x: number; y: number }

export interface LineSeg {
  a: Pt;
  b: Pt;
  /** stroke width in page points (after CTM scaling) */
  lw: number;
  /** stroke colour #rrggbb */
  color: string;
  dashed: boolean;
}

export interface FillPoly {
  pts: Pt[];
  /** fill colour #rrggbb; null for pattern fills */
  color: string | null;
  alpha: number;
  /** true when the same paint op also stroked the path */
  stroked: boolean;
  /** subpaths painted by the same operator share an id (needed for even-odd holes) */
  pathId: number;
}

/** A stroked subpath containing curves, flattened to a polyline. */
export interface CurvePath {
  pts: Pt[];
  lw: number;
  color: string;
  dashed: boolean;
}

export interface TextItem {
  str: string;
  /** text origin (baseline start) in page space */
  x: number;
  y: number;
  /** axis-aligned bounding box in page space */
  x0: number; y0: number; x1: number; y1: number;
  /** font size in points */
  size: number;
  /** reading direction in degrees on the page (0 = left to right, -90 = bottom to top) */
  angle: number;
}

export interface PagePrims {
  width: number;
  height: number;
  segs: LineSeg[];
  fills: FillPoly[];
  curves: CurvePath[];
  texts: TextItem[];
  imageCount: number;
}

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** Wall in page space (points) before conversion to metres. */
export interface RawWall {
  a: Pt;
  b: Pt;
  thickness: number; // pt
  exterior: boolean;
}

/** Plan-space (metres, y down) results. */
export interface PlanWall { id: number; a: Pt; b: Pt; thickness: number; exterior: boolean }
export interface PlanOpening {
  wallIndex: number;
  kind: 'door' | 'window';
  offset: number;
  width: number;
  height: number;
  sillHeight: number;
}
export interface PlanRoom { name: string; polygon: Pt[]; areaLabel?: number }
