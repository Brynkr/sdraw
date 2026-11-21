export type ID = string;
export interface Vec2 { x: number; y: number }

export interface Project {
  version: 1;
  name: string;
  levels: Level[];                 // ordered bottom → top
  materials: Record<ID, Material>;
  underlays: Underlay[];
  roof: RoofSettings;
  meta: { createdAt: string; modifiedAt: string };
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
}

export interface LowerRoofSettings {
  type: 'auto' | 'none' | 'flat' | 'gable' | 'skillion';   // auto = skillion against the upper storey, else gable
  pitchDeg: number;                // gable / skillion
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
  type: 'none' | 'flat' | 'gable';
  pitchDeg: number;                // gable, default 30
  overhang: number;                // m, default 0.3
  materialId: ID;
  ridgeAxis: 'x' | 'y' | 'auto';   // auto = along the longer side
}
