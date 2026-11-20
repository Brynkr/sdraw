# HouseRotator

A 3D house viewer and editor. Load a floor plan (project file, DXF drawing, or a PDF/image you trace over), see the house in 3D, rotate it freely, walk through it, and try design changes: move walls, add doors and windows, change heights, materials and roofs, add storeys. It runs as a Windows desktop app (Electron) and as a static web app from the same code.

Stack: TypeScript, React 18, react-three-fiber / three.js, zustand + immer, Vite, Electron, Vitest.

## Prerequisites

- Node.js 20 or newer. On this machine a portable Node lives at `C:\Users\Bryn\tools\node` and is not on PATH. In Git Bash:
  `export PATH="/c/Users/Bryn/tools/node:$PATH"`
  In PowerShell: `$env:Path = "C:\Users\Bryn\tools\node;$env:Path"`
- `npm install` once (also downloads the Electron binary; if that step was skipped run `node node_modules/electron/install.js`).

## Running

| Goal | Command |
|---|---|
| Web dev server | `npm run dev` (http://localhost:5173) |
| Desktop dev (hot reload) | `npm run electron:dev` |
| Static web build | `npm run build` (output in `dist/`) |
| Desktop production run | `npm run build && npm run electron:compile && node_modules/electron/dist/electron.exe .` |
| Packaged Windows build | `npm run electron:build` (output in `release/`) |
| Unpacked build only | `npx electron-builder --win --dir` -> `release/win-unpacked/HouseRotator.exe` |
| Tests / typecheck | `npm test` / `npm run typecheck` |

If packaging fails on code signing, set `CSC_IDENTIFY_AUTO_DISCOVERY=false`.

## Features

- Load: new project, `.house.json` projects, two bundled samples (bungalow, two-storey family house), PNG/JPEG/PDF underlays with scale calibration, DXF import (units, layers, thickness, height).
- 3D: free orbit/pan/zoom, view presets (Top, Front, Back, Left, Right, Iso, Fit), auto-rotate, roof toggle, level cutaway, first-person walk mode, click to select walls/openings/rooms, sun with shadows.
- 2D plan editor: pan/zoom, grid, snapping, wall / door / window / room tools, drag walls and endpoints, calibration of underlays.
- Properties: wall thickness, height, length, material; opening size/sill/offset/kind; room name and floor material; levels (add with copied walls, rename, delete); roof (none, flat, gable, pitch, overhang, ridge axis, material); material colours.
- Undo/redo (200 steps), autosave to local storage with restore prompt, Save / Save As, unsaved-changes confirmation.
- Export: PNG screenshot, GLB model.

## Keyboard shortcuts

`V` select, `W` wall, `D` door, `N` window, `R` room, `Del` delete, `Esc` cancel / clear / close dialogs, `Ctrl+Z` undo, `Ctrl+Y` or `Ctrl+Shift+Z` redo, `Ctrl+S` save, `Ctrl+Shift+S` save as, `Ctrl+O` open, `1` / `2` / `3` 2D / 3D / Split, `F` fit, `T` top view, `I` iso view. Space+drag or middle-drag pans the plan. In walk mode: WASD or arrows move, Shift runs, mouse looks, `Esc` leaves (tool shortcuts are disabled while walking).

## Project file format

`*.house.json` is a JSON object (SPEC section 3): `version: 1`, `name`, `levels[]` (each with `elevation`, `height`, `slabThickness`, `walls[]`, `openings[]`, `rooms[]`), `materials` (id -> colour/roughness/kind), `underlays[]` (images as data URLs, `metersPerPixel`, position, rotation, opacity), `roof` (type, pitch, overhang, material, ridge axis) and `meta`. Units are metres; plan `(x, y)` maps to 3D `(X, Z)`, height to Y. Loading validates the file, fills defaults, drops unknown fields and skips invalid entities with a warning.

## User test script

Sample DXF: `samples/test-plan.dxf` (10 m x 8 m outline on layer WALLS, two interior walls on INTERIOR, a FURNITURE line; drawing units mm).

1. Launch (web: `npm run dev`, or the desktop exe). The Welcome card appears. Close it with the x, Esc or a click outside; reopen it from Import > Welcome / Samples.
2. Choose "Open sample: Family house". It appears in 3D with roof, doors and windows. Gable end triangles should be wall coloured.
3. Drag in 3D to turn a full 360 degrees, tilt to look from above, scroll to zoom, right-drag to pan.
4. Click Top, Front, Iso, Fit in the 3D overlay; the camera animates each time.
5. Untick Roof; choose Levels > "Up to Ground floor"; click Walk, click the 3D view and walk with WASD (you should start inside a room facing open space). Esc leaves walk mode and the Walk button un-highlights.
6. In 2D press `W`, click twice to draw a wall (Esc ends the chain); it shows in 3D at once. Press `V`, drag the wall, change its height in Properties, press `D` and click on the wall for a door, `N` for a window. Press `Ctrl+Z` several times, then `Ctrl+Y`.
7. Select a wall and change its material colour; select a room and change its floor material.
8. In Levels click "+ Add", keep "Copy walls from the level below", Add. A second storey stacks in 3D and the roof moves to the top. Draw an extra wall on it.
9. Image plan: Import > Image underlay, pick a PNG floor plan. Click two points of known distance on it, type the real distance (for example `3.2`) and Apply. Trace three walls with the wall tool. For a PDF use Import > PDF underlay (page 1 is rendered) and calibrate the same way. Adjust opacity/visibility in the underlay panel.
10. DXF: File > New (confirm discard if asked), Import > DXF drawing, pick `samples/test-plan.dxf`. Units should read Millimetres; keep all layers; Import. The outline should measure 10 m by 8 m (check with the scale bar and wall length in Properties).
11. Save (Ctrl+S; web downloads a `.house.json`). Choose New, then Open the saved file; everything matches. Reload the page: the Welcome card offers "Restore last session".
12. Export > PNG screenshot and Export > GLB 3D model. Open the GLB in any glTF viewer (for example https://gltf-viewer.donmccurdy.com); no orange selection tint should be present.
13. Narrow the window to about 900 px: toolbar labels collapse to icons, nothing wraps and the page does not scroll horizontally.

## Known limitations

- No automatic wall detection from images or PDFs; plans are traced by hand.
- Only gable and flat roofs, one roof for the whole house (on the topmost level with walls); no stairs, curved walls or furniture.
- Walls are plain boxes around openings (no mitred corners); "copy walls" does not copy openings.
- Walk mode collides with the active level only. Pointer lock needs a click in the 3D view.
- Autosave uses local storage (large underlay images may be dropped from the autosave).
- The packaged app is unsigned (Windows SmartScreen may warn) and uses the default Electron icon.
- Not tested on macOS or Linux.
