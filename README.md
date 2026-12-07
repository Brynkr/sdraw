# SDraw

Simple, precise 2D drawing for floor plans and diagrams. Runs as a desktop app on macOS, Windows and Linux (Electron), or in a browser during development.

## Using it

| Key | Tool | |
|---|---|---|
| V | Select | click, shift-click, drag a box (left→right = enclosed, right→left = touching) |
| H | Pan | or hold Space and drag, or middle-drag |
| W | Wall | click-click-click; walls join cleanly at corners; Enter / Esc / double-click ends the run |
| O | Door | click a wall; point at either side of the wall to pick the swing; Tab flips the hinge |
| N | Window | click a wall |
| L | Line | |
| P | Polyline | click the first point to close it |
| R | Rectangle | Shift = square |
| E | Ellipse | Shift = circle |
| D | Dimension | click a wall or line to dimension it, or click two points; Tab = aligned / horizontal / vertical |
| T | Text | double-click text with Select to edit |

**Typing exact sizes.** After the first click, type a value and press Enter. Values go straight into the measurement box at the bottom left.
- Lines, walls and polylines: `3600`, `3.6m`, `12'6"`, `2400+100`, or `3600<90` for a length at an angle (degrees, counter-clockwise from the right).
- Rectangles and ellipses: `3600, 2400`.
- Dimensions: an offset.

Plain numbers use the drawing's units. You can add a unit to any value (`mm`, `cm`, `m`, `in`/`"`, `ft`/`'`).

**Snapping.** Snaps to endpoints, midpoints, centres, intersections, alignment with other points (dashed pink guides), 15° angles and the grid. Hold Shift to lock to 45°, or Alt to turn snapping off. Use the toggles in the status bar to switch individual snaps on or off.

**Doors and windows** sit inside a wall and cut a gap in it. They snap along the wall so the distance from the nearer wall end lands on the grid, and the preview shows the distance to both ends. You can also type a distance from the nearer end and press Enter. Drag one to slide it along its wall, or drag a jamb to resize it. The properties panel switches between door, window and plain opening, sets the width or exact distances, and flips the swing side or hinge. Deleting a wall deletes its doors and windows; copying or duplicating a wall brings them along.

**Joined walls stay joined.** Moving a wall, or dragging one of its ends, stretches the walls whose ends meet it. Doors and windows keep their place on the plan. (Walls that meet in a T, against the middle of another wall, don't follow yet.)

**3D view.**
- Press F3, or View → Show 3D View, to see the plan as a 3D house beside the drawing. Shift+F3 shows the 3D view on its own.
- It rebuilds live as you draw. Drag to orbit, right-drag to pan, scroll to zoom. The buttons give Iso/Top/Front/Back/Left/Right views and switch the roof on or off.
- With nothing selected, the properties panel has a **3D model** section: default wall height, plus roof type (none/flat/gable/hip), pitch and overhang.
- Walls have their own Height (3D). Doors and windows have a height and sill; defaults are 2100 mm doors and 1200 mm windows on a 900 mm sill.
- Tick **Room (floor in 3D)** on a rectangle or closed polyline to give it a floor and a name. Without rooms, a floor is laid under all the walls.
- Hide a layer to leave its shapes out of the 3D view.

**HouseRotator.** File → Export for HouseRotator writes a `.house.json` that HouseRotator opens directly. File → Export 3D Model writes a `.glb` for any glTF viewer. The 3D geometry comes from HouseRotator's own core (walls around openings, slabs, roofs), copied into `src/house3d/core`; see the README there for the commit it came from.

**Dimensions stay attached.** A dimension placed on a wall or on snapped points follows those shapes when they move.

**Scale.** Line weights (mm) and text sizes (pt) are paper sizes at the drawing scale (default 1:50). Exports come out at true scale: an SVG exported at 1:50 prints at 1:50.

**Layers.** The highlighted layer receives new shapes. The eye icon hides a layer and the padlock locks it. Double-click a name to rename it. To move shapes to another layer, select them and use the Layer dropdown in the properties panel.

**Files.** Drawings are saved as `.sdraw` (readable JSON). Export to SVG or PNG from the File menu.

## Development

```bash
npm install
npm run dev        # browser at http://localhost:5173 (no native menus; files download/upload)
npm run app        # desktop app with live reload
npm start          # production build in the desktop app
npm run typecheck
```

Code layout (`src/`); the 3D view and HouseRotator export are in `src/house3d/` (`adapter.ts` converts the drawing, `viewer.ts` draws it with three.js, `core/` is HouseRotator's geometry):
- `model.ts`: shapes, layers, geometry and attached dimensions
- `render.ts`: canvas drawing
- `export.ts`: SVG/PNG
- `snap.ts`: snapping
- `tools.ts`: drawing tools
- `canvas.ts`: view and input
- `ui.ts`: panels
- `commands.ts`: menu and shortcut commands
- `app.ts`: state and undo

The desktop shell is in `electron/`.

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

**Linux and the sandbox.** Ubuntu 23.10+ restricts the sandbox Chromium normally uses. The `.deb` installs an AppArmor profile, so the installed app keeps the full sandbox; install it with `sudo apt install ./release/sdraw_*_amd64.deb`. Where that isn't possible (`npm start`, the unpacked build, the AppImage), SDraw detects the restriction and starts without the OS-level sandbox instead of crashing. It only ever loads its own local files.

**Package metadata.** `homepage` and `author` in `package.json` are placeholders (`example.com`); replace them before publishing anything.

`SDRAW_SMOKE=1 npx electron .` (or `SDRAW_SMOKE=1 ./release/linux-unpacked/sdraw`) loads the app without showing a window, prints a status line and quits. It's a quick check that a build works.

Regenerate the app icon with `npm run icon`.
