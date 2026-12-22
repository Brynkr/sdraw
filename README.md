# SDraw

Simple, precise drawing for floor plans, with a live 3D house beside the plan. Since 0.4 it includes everything from HouseRotator: storeys, roofs, materials, walk-through, land boundary and fences, and importing plans from PDF, images and DXF. Runs as a desktop app on macOS, Windows and Linux (Electron), or in a browser during development.

## Using it

| Key | Tool | |
|---|---|---|
| V | Select | click, shift-click, drag a box (left→right = enclosed, right→left = touching) |
| H | Pan | or hold Space and drag, or middle-drag |
| W | Wall | click-click-click; walls join cleanly at corners; Enter / Esc / double-click / right-click ends the run |
| O | Door | click a wall; point at either side of the wall to pick the swing; Tab flips the hinge |
| N | Window | click a wall |
| L | Line | |
| P | Polyline | click the first point to close it |
| R | Rectangle | Shift = square |
| E | Ellipse | Shift = circle |
| D | Dimension | click a wall or line to dimension it, or click two points; Tab = aligned / horizontal / vertical |
| T | Text | double-click text with Select to edit |
| M | Room | click inside walls to make a room of the space they enclose, or click the corners; a room gets a name (double-click it with Select to rename), an area label and a floor in 3D |
| B | Land boundary | click the corners of the land; set fences per side afterwards |

**Getting started.** An empty drawing shows how to start: draw walls, import a plan, open a sample house or open a drawing (and pick the units). Press **?** at any time for the list of keyboard shortcuts. Right-click a shape for its common actions (flip a door, rename a room, move to another layer or storey, delete…), or an empty spot for undo, paste, zoom and the 3D view.

**Typing exact sizes.** After the first click, type a value and press Enter. Values go straight into the measurement box at the bottom left.
- Lines, walls and polylines: `3600`, `3.6m`, `12'6"`, `2400+100`, or `3600<90` for a length at an angle (degrees, counter-clockwise from the right).
- Rectangles and ellipses: `3600, 2400`.
- Dimensions: an offset.

Plain numbers use the drawing's units. You can add a unit to any value (`mm`, `cm`, `m`, `in`/`"`, `ft`/`'`).

**Snapping.** Snaps to endpoints, midpoints, centres, intersections, anywhere along a wall's centreline ("On wall", so a wall can start or end in the middle of another), alignment with other points (dashed pink guides), 15° angles and the grid. Hold Shift to lock to 45°, or Alt to turn snapping off. Use the toggles in the status bar to switch individual snaps on or off.

**Doors and windows** sit inside a wall and cut a gap in it. They snap along the wall so the distance from the nearer wall end lands on the grid, and the preview shows the distance to both ends. You can also type a distance from the nearer end and press Enter. Drag one to slide it along its wall, or drag a jamb to resize it. The properties panel switches between door, window and plain opening, sets the width or exact distances, and flips the swing side or hinge. Deleting a wall deletes its doors and windows; copying or duplicating a wall brings them along.

**Joined walls stay joined.** Moving a wall (by dragging, with the arrow keys or in the properties panel), or dragging one of its ends, stretches the walls whose ends meet it, at a corner or in a T against its middle. Rooms drawn on the walls keep their corners on them. Doors and windows keep their place on the plan.

**Storeys.** The Storeys panel lists the floors, top first. Click one to edit it: only that storey is drawn and edited, and the one below shows faintly so you can line walls up (you can snap to it). **＋** adds a storey on top and can copy the walls, doors and windows of the one below. Double-click to rename. With nothing selected, the properties panel sets the storey's floor level, wall height, slab and the roof over any part with nothing above it. Move shapes to another storey with the Storey menu in their properties. Every shape also has a layer, which says what kind of thing it is (walls, rooms, dimensions…); the two are independent.

**3D view.**
- Press F3, or View → Show 3D View, to see the house beside the plan. Shift+F3 shows the 3D view on its own.
- It rebuilds live as you draw. Drag to orbit, right-drag to pan, scroll to zoom. The buttons give Iso/Top/Front/Back/Left/Right views, switch the roof on or off, and cut away the upper storeys ("Up to Ground floor").
- Click a wall, door, window, room or fence in 3D to select it in the plan.
- **Walk** puts you inside the active storey: WASD or the arrow keys to move, Shift to run, the mouse to look, Esc to stop. Walls block you; doorways don't.
- With nothing selected, the properties panel has **Roof** settings (none/flat/gable/hip, pitch, overhang, ridge direction, material) and **Materials** (the colours used in 3D). Walls have a height and material; rooms a floor material; doors and windows a height and sill.
- Hide a layer to leave its shapes out of 3D.

**Importing plans** (File → Import, the Import button, or drop a file on the window):
- **PDF (auto-detect):** reads CAD-exported vector PDFs (HouseRotator's detector). A review dialog shows each floor plan it found, with a thumbnail, scale and counts. Choose and order the floors, set the wall height, and it builds a drawing with one storey per plan and that part of the PDF as an underlay to check against. Scanned plans can't be read this way.
- **Image or PDF page to trace:** puts a PNG/JPEG or one PDF page under the active storey. Click two points a known distance apart, type the distance, and the image is scaled to match. Then trace over it with the Wall tool. Underlays are listed under "Tracing underlays" (with nothing selected): show/hide, opacity, position, rotation, set scale again.
- **DXF:** lines become walls on the active storey, with the units guessed and a choice of layers, thickness and height.

**Land boundary.** Draw it with the Boundary tool (B) or "Add boundary around house" in the Land section. Select it to set a fence for all sides (paling, picket, post and rail, post and wire, steel, glass, block wall, hedge or none) and override any side; Split side adds a corner. Fences show in 3D and are labelled in the plan.

**HouseRotator files.** Open accepts HouseRotator `.house.json` projects as well as `.sdraw` drawings, and File → Open Sample House has its two samples. Saving keeps the file's format. Save As can write either; a `.house.json` only holds walls, doors, windows, rooms, storeys, roof, materials, site and underlays, so SDraw warns before dropping dimensions, text and other shapes. File → Export 3D Model writes a `.glb` for any glTF viewer.

**Autosave.** Unsaved work is kept every 15 seconds and offered back (Restore or Discard) if SDraw closes without saving.

**Dimensions stay attached.** A dimension placed on a wall or on snapped points follows those shapes when they move.

**Scale.** Line weights (mm) and text sizes (pt) are paper sizes at the drawing scale (default 1:50). Exports come out at true scale: an SVG exported at 1:50 prints at 1:50.

**Layers.** The highlighted layer receives new shapes. Picking a tool makes its layer the active one (Wall, Door and Window: Walls; Room: Rooms; Dimension: Dimensions; Text: Notes; Boundary: Site); click another layer to draw on that instead. The eye icon hides a layer and the padlock locks it. Double-click a name to rename it. To move shapes to another layer, select them and use the Layer dropdown in the properties panel.

**Appearance.** SDraw follows the system's light or dark appearance. The drawing itself stays a white sheet in both, as it prints and exports.

**Performance.** SDraw suits itself to the computer: with 4 GB of memory or two processor cores it saves both, and with 8 GB and eight cores or more it uses finer 3D shadows, full screen resolution, larger image exports and more undo steps. While you turn the 3D view on slow graphics, it's drawn a little coarser and sharpens when you stop. View → Performance overrides this (Automatic, Save Memory and Power, Best Quality). A PNG of a very large drawing may come out below 200 dpi to fit the memory allowed; SDraw says so when it does.

**Files.** Drawings are saved as `.sdraw` (readable JSON; 0.4 writes version 2, and older drawings are upgraded when opened). SVG and PNG export show the active storey.

## Development

```bash
npm install
npm run dev        # browser at http://localhost:5173 (no native menus; files download/upload)
npm run app        # desktop app with live reload
npm start          # production build in the desktop app
npm run typecheck
npm test           # unit tests (Vitest): geometry, roofs, plan detection, converters, file upgrades
```

Code layout (`src/`):
- `model.ts`: the drawing: shapes, layers, storeys, materials, roof, underlays; geometry; file upgrades
- `render.ts`, `export.ts`: canvas drawing; SVG/PNG
- `snap.ts`, `tools.ts`, `canvas.ts`: snapping, tools, view and input
- `ui.ts`, `dialog.ts`, `contextmenu.ts`, `help.ts`, `commands.ts`, `imports.ts`, `autosave.ts`: panels, dialogs, right-click menu, shortcut list, commands, importers, autosave
- `joins.ts`, `roomdetect.ts`: keeping walls and rooms joined when walls move; finding the spaces walls enclose
- `app.ts`, `snapshot.ts`: state and undo (each undo step shares whatever didn't change with the one before)
- `perf.ts`: how much memory and graphics power to use on this computer
- `house3d/`: the 3D view. `adapter.ts` converts between SDraw drawings and HouseRotator projects; `viewer.ts` draws them with three.js (walls, roofs, fences, picking, walk mode); `batch.ts` merges the parts into one mesh per material
- `hr/`: code that came from HouseRotator (its git history is part of this repo's). `hr/core` is the house geometry: walls around openings, slabs, roofs, hips, fences, the project validator and samples. `hr/io` has the PDF plan detector, DXF/image/PDF readers. `hr/editor` has calibration and boundary helpers.

The desktop shell is in `electron/`.

To measure speed, run `npm run dev`, then `npx electron scripts/bench-run.cjs small` (or `medium`, `big`) in another terminal. It times hovering, drawing, undo, 3D and so on with a generated plan, in a window that isn't shown.

`three`, `pdfjs-dist` and `dxf-parser` are dev dependencies on purpose: Vite bundles them into `dist/`, so the packaged app doesn't need their folders as well.

## Building installers

Builds run locally (not on CI). The output goes to `release/`.

| Target | Command | Where it can be built |
|---|---|---|
| Linux .deb + AppImage | `npm run dist:linux` | Linux |
| Windows portable .zip | `npm run build && npx electron-builder --win zip --x64` | any OS |
| Windows installer (.exe) | `npm run dist:win` | Windows, or Linux/macOS with Wine installed |
| macOS .dmg + .zip (universal) | `npm run dist:mac` | macOS only |
| macOS .zip (Intel or Apple Silicon) | `npm run build && npx electron-builder --mac zip --x64` (or `--arm64`) | any OS, but unsigned (see below) |

**Code signing.** None of the builds are signed yet.
- **macOS:** on first launch, right-click the app and choose Open. Copies built on Linux aren't even ad-hoc signed, and Apple Silicon Macs may report them as "damaged". To fix that, run `xattr -cr /Applications/SDraw.app && codesign --force --deep -s - /Applications/SDraw.app`, or build on a Mac with `npm run dist:mac`.
- **Windows:** SmartScreen will warn; click "More info → Run anyway".
- **Real distribution:** you'll need an Apple Developer ID (plus notarisation) and a Windows code-signing certificate.

**Linux and the sandbox.** Ubuntu 23.10+ can restrict the sandbox Chromium normally uses. The `.deb` installs an AppArmor profile, so the installed app keeps the full sandbox; install it with `sudo apt install ./release/sdraw_*_amd64.deb`. Elsewhere (`npm start`, the unpacked build, the AppImage) SDraw tests whether the sandbox can actually start, and only if it can't does it run without the OS-level sandbox instead of crashing. It only ever loads its own local files.

**Package metadata.** `homepage` and `author` in `package.json` are placeholders (`example.com`); replace them before publishing anything.

`SDRAW_SMOKE=1 npx electron .` (or `SDRAW_SMOKE=1 ./release/linux-unpacked/sdraw`) loads the app without showing a window, opens the 3D view, prints a status line and quits. It's a quick check that a build works. Add `SDRAW_SMOKE_PDF=/path/to/plan.pdf` to also drop a PDF on the window and report what the import found.

Regenerate the app icon with `npm run icon`.
