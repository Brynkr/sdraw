# HouseRotator — Project Specification & Build Plan

Version 0.1 (MVP) · 2026-11-20

## 1. Product summary

HouseRotator is a desktop app (Windows first; macOS/Linux follow from the same code) with a web version built from the same codebase. A homeowner, renovator or designer loads their house plans, sees the house as a 3D model they can rotate freely, and makes simple design changes: moving walls, adding doors and windows, changing heights, colours and materials, adding storeys.

### 1.1 Target users
- **Homeowners and renovators** with a PDF or image of their floor plan who want to "see" the house and try ideas.
- **Small builders / designers** with DXF drawings who want a quick 3D preview to show clients.

### 1.2 MVP goals
1. Load a plan (native project file, a DXF drawing, or a PDF/image traced in-app) and get a 3D house.
2. Rotate, pan and zoom the house with no restrictions, jump to preset views, and walk through it in first person.
3. Make basic edits in 2D and see them in 3D straight away. Edits support undo/redo.
4. Save and reopen projects. Export a screenshot and a GLB 3D model.
5. The same app runs as an Electron desktop app and as a static web app.

### 1.3 Non-goals for the MVP
- Automatic recognition of walls from raster images or PDFs (ML/vision). The MVP uses tracing over an underlay.
- Structural, cost or energy calculations; BIM/IFC; real-time collaboration; cloud accounts.
- Furniture libraries, stairs geometry, curved walls, complex roofs (hip, mansard, multi-ridge).
- Photorealistic rendering or ray tracing.

## 2. Platforms and architecture

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) | One language for desktop and web |
| UI | React 18 | Mature, good 3D bindings |
| 3D | three.js via @react-three/fiber + @react-three/drei | Declarative scene, OrbitControls, PointerLockControls, GLTFExporter |
| State | zustand + immer | Small, snapshot-friendly undo/redo |
| Build | Vite | Fast dev server, static web build |
| Desktop | Electron (main + preload with contextBridge) | Same renderer bundle as web |
| Tests | Vitest | Shares Vite config |
| DXF | dxf-parser | Pure JS |
| PDF | pdfjs-dist | Renders page 1 to an image underlay |

### 2.1 Layering

```
src/
  core/        pure, framework-free: model types, store, commands, geometry, validation
  platform/    file open/save + environment (web vs electron) behind one interface
  io/          import/export: project JSON, DXF, image, PDF, samples
  viewer/      3D: mesh building, scene, camera controls, selection, walk mode, export
  editor/      2D: SVG plan editor, tools, snapping, underlay + calibration
  ui/          app chrome: toolbar, tool palette, properties, levels, materials, status bar
  app/         App.tsx layout + bootstrapping
electron/      main.ts, preload.ts
samples/       bundled demo houses (JSON)
```

Rules:
- `core/` imports nothing from React, three.js, the DOM or other `src/` folders. It is unit-tested.
- `viewer/` and `editor/` read state from the store and change it only through store actions.
- Only `platform/` knows whether it runs in Electron or a browser.
- The viewer exposes scene functions (screenshot, GLB export, camera presets) through `core/bridge.ts`, a small registry, so the UI never imports viewer internals.

### 2.2 Web vs desktop differences
| Feature | Web | Desktop |
|---|---|---|
| Open file | `<input type=file>` | Native dialog via IPC |
| Save | Download (`.house.json`) | Native Save / Save As dialog; remembers path |
| Autosave | localStorage, last project | localStorage too (MVP) |
| Window title | document.title | Shows file name and an unsaved-changes marker |

## 3. Domain model

Units are **metres**. Plan coordinates are 2D `(x, y)`. In 3D, plan `x → X`, plan `y → Z`, height `→ Y` (Y-up). Angles are in degrees in the UI and radians internally.

```ts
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
```

File format: `*.house.json` holds the `Project` object above as JSON, with `version` for future migrations. The file loader validates and normalises it (missing defaults are filled in, unknown fields dropped, invalid entities reported and skipped).

### 3.1 Derived geometry (core/geometry.ts, pure)
- **Wall pieces around openings:** a wall is split along its length into solid boxes: the full-height parts between openings, plus below-sill and above-head pieces at each opening. No CSG, so it is robust and fast. Openings that overlap or run past the wall's ends are clamped, and validation reports them.
- **Wall joins:** where wall endpoints meet (within 1 cm), each wall is extended by half the other wall's thickness so corners close. MVP: simple overlap, no mitring.
- **Floor slab:** each level gets one slab per room polygon. With no rooms, it gets one slab over the convex hull of the wall endpoints.
- **Roof:** sits on the top level's bounding rectangle, grown by the overhang. Flat is a slab. Gable is two pitched planes plus gable-end triangles; the ridge runs along the longer side.
- **Helpers:** wall length/direction/normal, point-to-segment distance, projecting a point onto a wall (for placing openings), polygon area/centroid/orientation, snapping utilities, bounding box of a level or project.

## 4. Features (MVP scope)

### 4.1 Loading plans
| # | Feature | Detail |
|---|---|---|
| L1 | New project | Empty project with one "Ground floor" level and default materials |
| L2 | Open project | `.house.json` through the platform open dialog; validated |
| L3 | Sample houses | At least 2 bundled: single-storey bungalow, two-storey family house with rooms, doors and windows |
| L4 | Import image underlay | PNG/JPEG becomes an underlay on the active level, then the calibration prompt opens |
| L5 | Import PDF underlay | Page 1 rendered at ~150 DPI (pdfjs) becomes an underlay, then calibration |
| L6 | Calibrate underlay | Click two points on the underlay and type the real distance; this sets `metersPerPixel`. Adjust opacity, visibility, move and rotate |
| L7 | Import DXF | LINE, LWPOLYLINE and POLYLINE segments become walls. Dialog: drawing units (mm/cm/m/in/ft), layer filter (checklist of layers), default thickness and height. Very short segments (< 5 cm) are skipped and nearly coincident endpoints merged |
| L8 | Autosave/restore | Debounced save to localStorage; on start, offer to restore the last session |

### 4.2 3D viewing
| # | Feature | Detail |
|---|---|---|
| V1 | Free orbit | Full 360° turn, near-full tilt (stops short of upside-down), pan, zoom to cursor, damping |
| V2 | View presets | Top, Front, Back, Left, Right, Isometric, plus "Fit to house". Animated camera moves |
| V3 | Auto-rotate | Toggle for a slow turntable spin |
| V4 | Level visibility | Show all levels or cut away to "up to level N" (dollhouse view); roof toggle |
| V5 | Walk-through | First-person mode: pointer lock, WASD/arrow keys, eye height 1.6 m above the active level, Esc to leave |
| V6 | Selection in 3D | Click a wall or opening to select it (outlined/tinted); the selection syncs with the 2D view and the properties panel |
| V7 | Lighting | Sun light with shadows, hemisphere fill, ground plane with grid, sky-tinted background |
| V8 | Screenshot | Save the current 3D view as PNG |
| V9 | GLB export | Export the generated house as a `.glb` (GLTFExporter, binary) |

### 4.3 Editing (2D plan editor + properties)
| # | Feature | Detail |
|---|---|---|
| E1 | Plan view | SVG, pan (middle-drag / space+drag), zoom to cursor (wheel), 1 m grid with 0.1 m minor lines, metre rulers, scale bar |
| E2 | Select tool | Click to select walls, openings or rooms; drag a wall to move it (connected walls stretch); drag endpoints; Delete removes; Esc clears the selection |
| E3 | Wall tool | Click-click to draw chained walls; Esc or double-click ends the chain; live length label; snaps to grid, existing endpoints, the wall midline and 15° angles (hold Shift to force 0/90°) |
| E4 | Door / Window tool | Hover a wall to preview, click to place; drag along the wall to slide. Opening widths are clamped to fit the wall |
| E5 | Room tool | Click polygon points and close on the first point; name the room; room area label |
| E6 | Properties panel | Edit numbers for the selected entity: wall thickness, height, length, material; opening width, height, sill, offset, kind; room name, floor material. Edits made by typing count as one undo step per field commit |
| E7 | Levels | Add level (copies the walls of the level below on request), rename, delete, set height/elevation; active-level switcher; other levels shown faded in 2D |
| E8 | Materials | Preset palette (plaster white, brick red, timber, concrete, slate roof, oak floor, tile, etc.); colour picker to edit; assign to a wall, room floor or roof |
| E9 | Roof | Type (none, flat, gable), pitch, overhang, ridge axis, material |
| E10 | Undo/redo | Ctrl+Z / Ctrl+Y (and Ctrl+Shift+Z), at least 100 steps; dragging counts as one step |
| E11 | View modes | 2D only, 3D only, or Split (default: side by side, resizable) |

### 4.4 Saving and export
| # | Feature | Detail |
|---|---|---|
| S1 | Save / Save As | `.house.json`; desktop remembers the path; Ctrl+S |
| S2 | Unsaved changes | A dirty flag in the title; confirm before New/Open discards unsaved changes |
| S3 | Exports | PNG screenshot (V8), GLB (V9) |

### 4.5 Keyboard shortcuts
`V` select · `W` wall · `D` door · `N` window · `R` room · `Del` delete · `Esc` cancel · `Ctrl+Z/Y` undo/redo · `Ctrl+S` save · `Ctrl+O` open · `1/2/3` view mode 2D/3D/Split · `F` fit · `T` top view · `I` iso view.

## 5. UX layout

```
┌──────────────────────────────────────────────────────────────────────┐
│ Toolbar: [New][Open][Save][Import ▾][Export ▾] | [Undo][Redo] | [2D|3D|Split] │
├────┬───────────────────────────────────────────────────┬─────────────┤
│Tool│                                                   │ Properties  │
│ V  │      2D plan editor      │      3D viewer         │ (selection) │
│ W  │                          │  [view presets bar]    │─────────────│
│ D  │                          │                        │ Levels      │
│ N  │                          │                        │─────────────│
│ R  │                          │                        │ Roof/Mater. │
├────┴───────────────────────────────────────────────────┴─────────────┤
│ Status: tool hint · cursor x,y (m) · level · snap on/off            │
└──────────────────────────────────────────────────────────────────────┘
```
First run shows a welcome card: "Open sample house", "Import a plan (PDF/image/DXF)", "Start blank", "Open project".

Visual style: calm neutral UI (light theme, dark viewport option later), 13–14 px system font, clear focus states, no layout jump when panels change.

## 6. Store and commands (core/store.ts)

zustand store with two slices:
- `doc`: `{ project, history: { past: Project[], future: Project[] }, dirty, filePath? }`
- `ui`: `{ activeTool, selection: { kind: 'wall'|'opening'|'room'|null, id }, activeLevelId, viewMode, levelCutaway: number|null, showRoof, autoRotate, walkMode, snapEnabled, cursor? }`

Every document change goes through an action that creates an immutable snapshot (immer `produce`) and pushes the previous one to `past` (capped at 200). Transactions: `beginTransaction()` / `commitTransaction()` let drags commit one history entry.

Actions (minimum): `newProject, loadProject, setProjectName, addWall, updateWall, moveWallEndpoint (moves connected endpoints), moveWall, splitWall, deleteSelection, addOpening, updateOpening, addRoom, updateRoom, addLevel, updateLevel, deleteLevel, setActiveLevel, addUnderlay, updateUnderlay, deleteUnderlay, upsertMaterial, setRoof, undo, redo, select, setTool, setViewMode, …`

`core/bridge.ts`: `registerViewer(api)` / `getViewer()` with `{ screenshot(): Promise<Blob>; exportGLB(): Promise<ArrayBuffer>; setPreset(p); fit() }`.

## 7. Quality

- **Tests (Vitest):** core geometry (wall pieces with 0/1/many openings, joins, polygon area), store actions plus undo/redo, project validation/migration, DXF→walls conversion with fixture files, sample projects load without errors.
- **Typecheck:** `tsc --noEmit` is clean in strict mode.
- **Performance:** a 200-wall house holds 60 fps orbiting on integrated graphics. Geometry rebuilds are memoised per wall, so editing one wall rebuilds only that wall.
- **Robustness:** bad files show a readable error and never crash the app; a React error boundary wraps the viewer and editor.
- **Accessibility:** all toolbar buttons have labels/tooltips; the app works by keyboard except the canvas drawing itself.

## 8. Build and run

| Script | Does |
|---|---|
| `npm run dev` | Web dev server (Vite) at http://localhost:5173 |
| `npm run build` | Static web build into `dist/` |
| `npm run electron:dev` | Vite + Electron together (hot reload) |
| `npm run electron:build` | Builds the renderer and Electron main, then packages a Windows build with electron-builder (into `release/`) |
| `npm test` | Vitest |
| `npm run typecheck` | tsc |

## 9. Delivery plan

The work is split so parallel agents own separate folders and never edit the same files.

| Phase | Owner | Scope | Exit criteria |
|---|---|---|---|
| 0 | Lead | This spec | Approved |
| 1 Foundation | Agent F | Tooling, Electron shell, `platform/`, all of `core/` (model, defaults, validation, geometry, store, bridge) with tests, `samples/`, `app/App.tsx` layout with stub components in each folder, all npm dependencies installed | `npm test`, `typecheck`, `dev` all work; stubs render |
| 2a Viewer | Agent V | `src/viewer/**` | V1–V9 |
| 2b Editor | Agent E | `src/editor/**` | E1–E5, L6 |
| 2c UI + I/O | Agent U | `src/ui/**`, `src/io/**` | L1–L5, L7, L8, E6–E11, S1–S3, shortcuts |
| 3 Integration | Agent Q | Whole repo | Clean typecheck/tests/build, bugs fixed, README with a user test script |
| 4 Acceptance | Lead | Manual run in the browser and Electron | MVP acceptance checklist passes |

Phase 2 agents may only touch files in their folders. If they need a change to `core/`, they make the smallest additive change (a new action or helper) and say so in their report.

## 10. MVP acceptance checklist

1. Launch the web build and the desktop build; the welcome card appears.
2. Open the two-storey sample; it shows in 3D with roof, doors and windows.
3. Rotate a full 360° around the house, tilt to look from above, zoom in and out, pan.
4. Click Top / Front / Iso / Fit; the camera animates to each.
5. Turn off the roof, cut away to the ground floor, walk through in first person.
6. In 2D, draw a new wall; it appears in 3D straight away. Move it, change its height in the properties panel, add a door and a window to it, then undo/redo.
7. Change a wall's material colour and a room's floor material.
8. Add a level; draw walls; see the storey stack in 3D.
9. Import a PNG floor plan, calibrate it, trace three walls.
10. Import a DXF; walls are created at the right scale.
11. Save, start a new project, reopen the saved file: everything matches.
12. Export PNG and GLB; the GLB opens in a standard glTF viewer.

## 11. Roadmap after the MVP
- Automatic wall detection from images/PDF (vision model or classical line detection), with tracing as the fallback
- Stairs, curved walls, hip roofs, roof per level, terraces
- Furniture and fixtures library, drag-and-drop
- Measurements and dimension annotations, printable plan sheets
- Textures (PBR), daylight simulation by date and location
- IFC/OBJ/SketchUp export, cloud sync and share links for the web version
- Mac/Linux packaging, auto-update
