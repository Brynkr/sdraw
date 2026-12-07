# 0.4: Merging HouseRotator into SDraw

**Status: done (0.4.0).** All stages below shipped on the `v0.4-merge` branch. Deviations: the land boundary became an SDraw shape (boundary tool, per-side fences) rather than a separate site object, and HouseRotator's React UI was removed once its features were rebuilt (its history is still in git).

Decided (2026-12-07):
- **Base:** SDraw (plain TypeScript).
- **Repository:** this repo, with HouseRotator's git history merged in.
- **Name:** SDraw.
- **Scope:** all four HouseRotator feature groups, in stages.

## What each app brings

| | SDraw (base) | HouseRotator (brought in) |
|---|---|---|
| 2D editing | Precise drafting: typed lengths, snapping (points, intersections, alignment, angles), attached dimensions, layers, line weights, text, generic shapes, doors/windows, joined walls | Simpler wall/door/window/room/boundary editor (replaced by SDraw's) |
| Building model | Single storey; walls, openings, rooms flagged on shapes | Storeys, materials, rooms, roofs incl. lower roofs and hips, site and fences |
| 3D | Live view using HR's core (0.3) | Walk mode, click-to-select, level cutaway, shadows |
| Import | — | PDF plan auto-detection, DXF, image/PDF underlays with calibration, `.house.json` |
| Export | SVG, PNG, `.house.json`, GLB | PNG, GLB |
| Platforms | macOS, Windows, Linux packages | Windows package, web |
| Tests | none | ~1,700 lines (Vitest) |

## Architecture

**Two models, one bridge.**
- **SDraw's document stays the editing model.** It's in millimetres, with drawing layers and annotations.
- **HouseRotator's `Project` becomes the interchange model.** It's in metres. The geometry core, roofs, validator and every HR importer (PDF detection, DXF, `.house.json`) work on `Project`.
- **Two converters connect them:**
  - `toHouseProject(doc)` already exists. It gets extended to multiple storeys, materials and site.
  - `fromHouseProject(project)` is new.
- **HR's importers come over unchanged.** Every one of them produces a `Project`, so `fromHouseProject` is enough to open their output in SDraw.

**Document v2 (`.sdraw`, version 2):**
- `levels[]`: name, elevation, height, slab thickness, lower-roof settings, roof outline. Every shape gets a `level`, the same way it has a `layer`.
- **Layers stay global annotation groups across all storeys.** A storey is "where in the building" and a layer is "what kind of thing", so they stay separate concepts.
- A new **room** shape type: polygon, name and floor material. Rectangles and closed polylines that 0.3 flagged as rooms are converted when the file opens.
- `materials` (id → name, colour, roughness, kind). Walls carry `materialId`, rooms `floorMaterialId`, and the roof `materialId`.
- `roof` (replaces 0.3's `model3d`), `site` (boundary and fences), and `underlays[]` (per storey).
- Version-1 files are migrated on open.

**Code layout:**
- `src/hr/core`: HR's geometry, roofs, hip, site and validate. It becomes owned code, so the "vendored" note is retired.
- `src/hr/io`: DXF, PDF, image and plan detection.
- `src/house3d`: the vanilla three.js viewer, plus walk mode and picking ported from HR's React viewer.
- **HR's React panels are rewritten as plain TypeScript panels in SDraw's style:** Levels, Roof and Materials, Site, Underlays, the PDF import review dialog, and Welcome/Samples.

## Stages (each one ships as a usable build)

0. **Repository and tests.**
   - Merge HR's history into this repo under `legacy/houserotator/`, with `git merge --allow-unrelated-histories` after moving its files into that folder.
   - Move HR's pure modules and their tests into `src/hr/`, add Vitest, and get HR's tests passing in the new location.
   - The houserotator GitHub repo is left untouched; archiving it is your call later.
1. **Storeys, materials, 3D.**
   - Document v2 and migration.
   - Levels panel: add (optionally copying walls and openings from below), rename, delete, elevation/height, active storey. The storey below shows faintly in the plan.
   - Materials on walls, floors and roof; lower roofs.
   - In 3D: cutaway by storey, click to select (synced with the plan), and walk mode.
   - Autosave with restore.
2. **`.house.json` open and save.**
   - Open accepts `.house.json`, and Save As can write it.
   - Saving to `.house.json` loses SDraw-only content (dimensions, text, generic shapes, layers), so the app warns first.
3. **Import.**
   - Image and PDF underlays with calibration: click two points and type the real distance in the measurement box.
   - DXF import dialog.
   - PDF auto-detection with a review dialog.
   - `pdfjs-dist` (about 1 MB) loads only when needed. The page's Content Security Policy must allow its worker.
4. **Site.** Boundary tool (`B`), fences per side, shown in the plan and in 3D.
5. **Release 0.4.0.** Packages for all three platforms, built locally.

## Conflicts and defaults

- **Shortcuts:** SDraw's keys stay: `D` dimension, `O` door, `N` window, `R` rectangle, `T` text, `F3` 3D.
  - HR's room tool becomes `M` and its boundary tool keeps `B`.
  - HR's `1`/`2`/`3` view keys are dropped because digits start a typed length; the 3D toolbar has the view presets instead.
- **Units:** millimetres inside SDraw and metres inside HR code. Only the converters translate between them.
- **Joined walls and stretching** work within one storey.
- **HR's 2D editor is retired.** Everything it did is covered by SDraw's tools plus the room, calibration and boundary tools above.

## Risks

- The PDF review dialog is the largest UI rewrite. Plan detection itself moves over unchanged, with its tests.
- pdfjs workers under Electron's `file://` and SDraw's Content Security Policy need checking on all three platforms.
- Multiple storeys touch every tool (each needs to work on the active storey only). Tests for the converters and the v1→v2 migration go in with stage 1.
- None of this has been run on macOS or Windows yet.
