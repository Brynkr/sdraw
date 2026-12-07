export type ID = string;
export interface Vec2 { x: number; y: number }

export interface Project {
  version: 1;
  name: string;
  levels: Level[];                 // ordered bottom → top
  materials: Record<ID, Material>;
  underlays: Underlay[];
  roof: RoofSettings;
  /** Land boundary and fencing. Missing = no boundary drawn. */
  site?: SiteSettings;
  meta: { createdAt: string; modifiedAt: string };
}

export type FenceType =
  | 'none' | 'paling' | 'picket' | 'postRail' | 'postWire' | 'metal' | 'glass' | 'block' | 'hedge';

export interface FenceSpec {
  type: FenceType;
  height: number;                  // m
}

export interface BoundaryPoint extends Vec2 {
  /** fence on the side from this point to the next one. Missing = site.fence */
  fence?: FenceSpec;
}

export interface SiteSettings {
  boundary: BoundaryPoint[];       // closed polygon, at least 3 points
  showLine: boolean;               // draw the boundary line on the ground
  fence: FenceSpec;                // default for every side
}

export interface Level {
  id: ID;
  name: string;                    // "Ground floor"
  elevation: number;               // m, floor level above ground
  height: number;                  // m, default wall height for new walls
  slabThickness: number;           // m, default 0.2
  walls: Wall[];
  openings: Opening[];
  rooms: Room[];
  /** Roof over the parts of this level that have no level above them. Missing = { type: 'auto' }. Ignored on the top level. */
  lowerRoof?: LowerRoofSettings;
  /** Eave outline read from a roof drawing, used by hip roofs. Missing = the walls' bounding box plus the roof overhang. */
  roofOutline?: RoofOutline;
}

/** Axis-aligned rectangle in plan metres. */
export interface PlanRect { x0: number; y0: number; x1: number; y1: number }

export interface RoofOutline {
  rects: PlanRect[];               // their union is the area under the roof, out to the eaves
  overhang: number;                // m, eave edge to outer wall face
}

export interface LowerRoofSettings {
  type: 'auto' | 'none' | 'flat' | 'gable' | 'hip' | 'skillion';   // auto = hip under a hip roof; else skillion against the upper storey, or gable
  pitchDeg: number;                // gable / hip / skillion
  materialId?: ID;                 // default: project.roof.materialId
}

export interface Wall {
  id: ID;
  start: Vec2;
  end: Vec2;
  thickness: number;               // m, default 0.2 (exterior), 0.1 (interior)
  height: number;                  // m
  materialId: ID;                  // both faces in the MVP
}

export interface Opening {
  id: ID;
  wallId: ID;
  kind: 'door' | 'window';
  offset: number;                  // m from wall.start to opening centre, along the wall
  width: number;                   // door default 0.9, window 1.2
  height: number;                  // door 2.1, window 1.2
  sillHeight: number;              // door 0, window 0.9
}

export interface Room {
  id: ID;
  name: string;
  polygon: Vec2[];                 // closed polygon, counter-clockwise
  floorMaterialId: ID;
}

export interface Material {
  id: ID;
  name: string;
  color: string;                   // #rrggbb
  roughness: number;               // 0..1
  kind: 'wall' | 'floor' | 'roof' | 'any';
}

export interface Underlay {
  id: ID;
  levelId: ID;
  name: string;
  dataUrl: string;                 // PNG/JPEG data URL (PDFs are rasterised on import)
  pixelWidth: number;
  pixelHeight: number;
  metersPerPixel: number;          // set by calibration
  position: Vec2;                  // plan coordinate of the image's top-left corner
  rotationDeg: number;
  opacity: number;                 // 0..1
  visible: boolean;
}

export interface RoofSettings {
  type: 'none' | 'flat' | 'gable' | 'hip';
  pitchDeg: number;                // gable / hip, default 30
  overhang: number;                // m, default 0.3
  materialId: ID;
  ridgeAxis: 'x' | 'y' | 'auto';   // auto = along the longer side
}
