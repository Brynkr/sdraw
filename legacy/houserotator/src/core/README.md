# core API reference

Pure TS (no React/three/DOM). Types in `model.ts` match SPEC §3 verbatim. Coordinates: plan `(x,y)` -> 3D `(X,Z)`, height -> Y. Metres.

## Store (`store.ts`)
`import { useStore } from '../core/store'`. Flat zustand store: `{ doc, ui, ...actions }`.
React: `useStore(s => s.doc.project)`. Outside React: `useStore.getState().addWall(...)`.

```ts
doc: { project; history:{past,future}; dirty; filePath?; savedProject; transactionBase }
ui:  { activeTool: 'select'|'wall'|'door'|'window'|'room'; selection:{kind:'wall'|'opening'|'room'|null; id:ID|null};
       activeLevelId; viewMode:'2d'|'3d'|'split'; levelCutaway:number|null /*index of highest visible level*/;
       showRoof; autoRotate; walkMode; snapEnabled; cursor:Vec2|null; welcomeOpen }
```
Selectors/helpers: `getActiveLevel(state)`, `canUndo(state)`, `canRedo(state)`, `findWall(project,id)->{level,wall}`,
`findOpening`, `findRoom`, `findLevelOfWall`, `HISTORY_LIMIT=200`.
Types: `WallInput = {start,end} & Partial<{thickness,height,materialId}>`, `OpeningInput`, `RoomInput`.

Actions (every doc action = one undo step unless inside a transaction; IDs returned where noted):
```
newProject(name?) loadProject(project, filePath?) markSaved(filePath?) setProjectName(name)
addWall(input, levelId?) => ID            addWalls(inputs[], levelId?) => ID[]   (one history entry; use for DXF import)
updateWall(id, patch)
moveWallEndpoint(wallId, 'start'|'end', to: Vec2)   // also moves every coincident (<=1cm) endpoint on the level
moveWall(wallId, delta: Vec2)                        // connected walls' endpoints follow
splitWall(wallId, offsetFromStart) => newWallId|null  // openings redistributed
deleteWall(id)   // deletes its openings
addOpening({wallId,kind,offset,width?,height?,sillHeight?}) => ID|null   // clamps width/offset to wall, kind defaults 0.9x2.1 / 1.2x1.2 sill 0.9
updateOpening(id, patch)  deleteOpening(id)
addRoom({polygon,name?,floorMaterialId?}, levelId?) => ID   // polygon forced CCW
updateRoom(id, patch)  deleteRoom(id)
deleteSelection()        // wall(+openings) / opening / room; clears selection
addLevel({name?, copyWallsFromBelow?}) => ID   // stacks on top, becomes active
updateLevel(id, {name?,elevation?,height?,slabThickness?})
deleteLevel(id)          // no-op for the last level; also removes its underlays
setActiveLevel(id)
moveLevel(levelId, dx, dy)   // translate a level's walls, rooms and underlays by (dx,dy) metres; one undo step
addUnderlay(u /*Underlay minus id; levelId optional=active*/) => ID   updateUnderlay(id, patch)  deleteUnderlay(id)
upsertMaterial(m)  setRoof(patch)  setLevelLowerRoof(levelId, patch)   // creates Level.lowerRoof from defaults when missing
undo() redo()
beginTransaction() commitTransaction() cancelTransaction()   // drags: begin on pointer-down, mutate freely, commit on pointer-up
select(kind|null, id?)  clearSelection()  setTool(t)  setViewMode(m)  setLevelCutaway(i|null)
setShowRoof(b) setAutoRotate(b) setWalkMode(b) setSnapEnabled(b) setCursor(p|null) setWelcomeOpen(b)
```
`dirty` is true iff project !== last saved snapshot (undoing back to the saved state clears it). After undo/redo, selection/activeLevel are reconciled.

## Bridge (`bridge.ts`)
```ts
type ViewPreset = 'top'|'front'|'back'|'left'|'right'|'iso'
interface ViewerApi { screenshot(): Promise<Blob>; exportGLB(): Promise<ArrayBuffer>; setPreset(p: ViewPreset): void; fit(): void }
registerViewer(api): () => void   // returns unregister; call in effect cleanup
getViewer(): ViewerApi | null     // null when 3D view not mounted
```

## Geometry (`geometry.ts`)
```ts
// math
sub add scale dist lerp clamp; wallLength(w) wallDirection(w) wallNormal(w) wallMidpoint(w)
projectPointOnSegment(p,a,b) => {point,t,distance}   distancePointToSegment(p,a,b)
projectPointOnWall(p, wall) => {offset /*m from start*/, point, distance}
signedArea polygonArea polygonCentroid isCCW ensureCCW pointInPolygon convexHull triangulatePolygon(poly)=>[i,j,k][]
// bbox
bboxOfLevel(level): BBox|null (walls inflated by thickness/2 + room polygons)  bboxOfProject(project)  bboxSize(b)
levelTopY(level)  projectTopY(project)
// snapping
snapToGrid(p, step=0.1)  snapAngle(origin, p, stepDeg=15)  snapOrtho(origin,p)
findNearestEndpoint(p, walls, radius, excludeWallId?) => {point,wallId,which,distance}|null
findNearestWallPoint(p, walls, radius, excludeWallId?) => {point,wallId,offset,distance}|null
// walls
computeJoinExtensions(walls) => Record<wallId,{start,end}>      // metres to lengthen each end
wallPieces(wall, openings, joinExt?, elevation=0) => WallBox[]
levelWallPieces(level) => Record<wallId, WallBox[]>           // joins + elevation applied
clampOpening(opening, wall) => {from,to,bottom,top,clamped}|null   resolveWallOpenings(wall, openings)
openingPanel(wall, opening, elevation) => {center,size,rotationY}|null   // thin glass/door-leaf box
// slabs & roof
levelSlabs(level) => Slab[]   // {roomId?, polygon(CCW), top=elevation, bottom=elevation-slabThickness, materialId?}
computeRoofGeometry(project) => {type, positions:number[], indices:number[], baseY, ridgeY?, ridgeAxis?, wallBox, roofBox}|null
```
`WallBox = { kind:'solid'|'below'|'above', openingId?, from, to, bottom, top, center:[X,Y,Z], size:[len,height,thickness], rotationY }`.
Build with `new BoxGeometry(...size)`, position = `center`, `rotation.y = rotationY` (world Y already includes level elevation).

Roof: vertices are non-shared per face (flat shading after `computeVertexNormals()`); use `side: DoubleSide`. Gable = 2 planes + 2 end triangles, sits on the top level that has walls; baseY = its wall tops.

## Lower roofs (`roofs.ts`)
`Level.lowerRoof?: {type:'auto'|'none'|'flat'|'gable'|'skillion', pitchDeg, materialId?}` (missing = auto; auto + project.roof 'none' = none).
```ts
rectDifference(a, b): BBox[]            // a minus b, <=4 rects, fewest usable pieces then largest
uncoveredRegions(level, upper): BBox[]  // level bbox minus upper bbox, pieces < MIN_LOWER_ROOF_PIECE (0.8 m) dropped
upperLevelOf(levels, i): Level|null     // first level above i with walls
hasUncovered(levels, i): boolean
resolveLowerRoof(level, roof) => {type, pitchDeg?, materialId}
computeLowerRoof(level, upper, roof) => {positions, indices, gableEndStart?, baseY, materialId, pieces[]}|null
```
Same buffer conventions as `computeRoofGeometry`: indices before `gableEndStart` use the roof material, the rest (gable ends, skillion side triangles) the wall material. Skillion high edge is capped 0.3 m below the upper wall top; overhang on free sides only, 0.05 m extension into the upper storey. Top level keeps using `project.roof`.

## Other
- `defaults.ts`: `createEmptyProject(name?)`, `createLevel`, `DEFAULT_MATERIALS`, `defaultMaterials()`, `defaultRoof()`, `isProjectEmpty(p)`, `openingDefaults(kind)`, `wallDefaults(levelHeight)`, constants `DEFAULT_EXTERIOR_THICKNESS` 0.25, `DEFAULT_WALL_THICKNESS` 0.2, `DEFAULT_INTERIOR_THICKNESS` 0.1. Material ids: mat-plaster, mat-brick, mat-timber, mat-concrete, mat-slate, mat-oak, mat-tile, mat-carpet, mat-glass.
- `ids.ts`: `newId(prefix?)`.
- `validate.ts`: `validateProject(unknown) => {project, warnings[]}`, `parseProjectJson(text)`; throws `ProjectParseError` (readable message) for unusable input.
- `samples.ts`: `listSamples() => {id,name,description,load(): Project}[]` (ids `bungalow`, `family-house`). Regenerate JSON with `npm run samples:generate`.
