// 3D view of the drawing: a plain three.js port of HouseRotator's React viewer
// (walls, door/window panels, floor slabs, roof), rebuilt whenever the drawing changes.

import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, BufferGeometry, Float32BufferAttribute,
  MeshStandardMaterial, DoubleSide, HemisphereLight, DirectionalLight, PlaneGeometry, GridHelper, Fog,
  PCFShadowMap, PCFSoftShadowMap, Vector3, Vector2, Raycaster, Material as ThreeMaterial, SRGBColorSpace, ACESFilmicToneMapping, CanvasTexture,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import type { Project, Material, SiteSettings } from '../hr/core/model';
import { MeshBuilder } from '../hr/core/geometry';
import { addSideBox, boundaryDashes, fenceBoxes, sideEnds, sideFence, sideLength, type FenceFinish } from '../hr/core/site';
import { levelWallPieces, levelSlabs, openingPanel, computeRoofGeometry, bboxOfProject, projectTopY, polygonCentroid } from '../hr/core/geometry';
import { buildSlabGeometry } from './slabGeometry';
import { FULL_SHADOW, MergeSink, PartSink, highlight, hitId, type Sink } from './batch';
import { budget } from '../perf';
import { computeLowerRoof, upperLevelOf } from '../hr/core/roofs';
import {
  boundsFromPlan, presetCamera, orbitLimits, easeInOutCubic, lerp3, DEFAULT_FOV, chooseWalkStart, resolveCollisions, walkVector,
  type SceneBounds, type V3, type ViewPreset, type FootBox,
} from './cameraMath';

/** Sky: deeper blue overhead, pale toward the horizon (where the fog matches it). */
const SKY_TOP = '#9cc3e6';
const SKY_HORIZON = '#e4edf3';

function skyTexture() {
  const c = document.createElement('canvas');
  c.width = 2;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, SKY_TOP);
  grad.addColorStop(0.75, SKY_HORIZON);
  grad.addColorStop(1, SKY_HORIZON);
  g.fillStyle = grad;
  g.fillRect(0, 0, 2, 256);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}
const EYE = 1.6; // walk mode: eye height (m), body radius, speeds (m/s)
const RADIUS = 0.25;
const WALK = 2.5;
const RUN = 5;
const SUN_DIR: V3 = [0.55, 0.9, 0.4];

const SEL_COLOR = '#ff9d2e';

/** The house's materials. They outlast rebuilds: a new material has its shader compiled again, which is slow. */
class Materials {
  private cache = new Map<string, MeshStandardMaterial>();
  private sel = new Map<MeshStandardMaterial, MeshStandardMaterial>();
  private used = new Set<MeshStandardMaterial>();
  private defs: Record<string, Material> = {};

  /** Start a rebuild. Drops what the last one didn't use (not sooner, as its shader may be shared by what replaced it). */
  begin(defs: Record<string, Material>) {
    this.defs = defs;
    for (const [key, m] of this.cache) {
      if (this.used.has(m)) continue;
      this.sel.get(m)?.dispose();
      this.sel.delete(m);
      m.dispose();
      this.cache.delete(key);
    }
    this.used.clear();
  }
  private make(key: string, color: string, roughness: number, extra?: Partial<MeshStandardMaterial>) {
    key = `${key} ${color} ${roughness} ${extra?.opacity ?? 1}`;
    let m = this.cache.get(key);
    if (!m) {
      m = new MeshStandardMaterial({ color, roughness, side: DoubleSide });
      if (extra) Object.assign(m, extra);
      this.cache.set(key, m);
    }
    this.used.add(m);
    return m;
  }
  get(id: string | undefined, fallback = '#bdbdbd') {
    const d = id ? this.defs[id] : undefined;
    return this.make(id ?? '__none', d?.color ?? fallback, d?.roughness ?? 0.9);
  }
  glass() {
    const g = this.defs['mat-glass'];
    return this.make('__glass', g?.color ?? '#9ec9e8', 0.05, { transparent: true, opacity: 0.35, depthWrite: false });
  }
  door() { return this.make('__door', this.defs['mat-timber']?.color ?? '#8b5a2b', 0.7); }
  custom(key: string, color: string, roughness: number, extra?: Partial<MeshStandardMaterial>) { return this.make(key, color, roughness, extra); }
  /** Orange-tinted copy of a material, for selected objects. */
  selected(m: MeshStandardMaterial) {
    let s = this.sel.get(m);
    if (!s) {
      s = m.clone();
      s.emissive.set(SEL_COLOR);
      s.emissiveIntensity = 0.45;
      this.sel.set(m, s);
    }
    return s;
  }
  dispose() {
    this.cache.forEach((m) => m.dispose());
    this.sel.forEach((m) => m.dispose());
  }
}

function disposeGroup(g: Group) {
  g.traverse((o) => {
    if (o instanceof Mesh) o.geometry.dispose();
  });
  g.clear();
}

export interface ViewerOptions {
  showRoof: boolean;
  plainOpenings: Set<string>;
  /** Show storeys 0..upTo only (cutaway); null/undefined = all. */
  upTo?: number | null;
  /** Id of the boundary shape the project's site came from (for picking/highlight). */
  siteId?: string;
}

/** Fence finishes (from HouseRotator's Site.tsx). */
const FINISH: Record<FenceFinish, { color: string; roughness: number; opacity?: number }> = {
  timber: { color: '#9a7650', roughness: 0.85 },
  paint: { color: '#f4f2ec', roughness: 0.7 },
  wire: { color: '#8d9296', roughness: 0.4 },
  steel: { color: '#3f464c', roughness: 0.5 },
  glass: { color: '#bfe0ee', roughness: 0.05, opacity: 0.3 },
  block: { color: '#a9a69e', roughness: 0.95 },
  cap: { color: '#8c8981', roughness: 0.9 },
  hedge: { color: '#46703a', roughness: 1 },
};

function geometryFrom(mb: { positions: number[]; indices: number[] }) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(mb.positions, 3));
  g.setIndex(mb.indices);
  g.computeVertexNormals();
  return g;
}

/** Fences along each side of the land boundary, plus the dashed boundary line on the ground. */
function buildSite(out: Sink, site: SiteSettings, opts: ViewerOptions, mats: Materials) {
  const finishMat = (f: FenceFinish) => {
    const d = FINISH[f];
    return mats.custom(`__fence_${f}`, d.color, d.roughness, d.opacity !== undefined ? { transparent: true, opacity: d.opacity, depthWrite: false } : undefined);
  };
  for (let i = 0; i < site.boundary.length; i++) {
    const [a, b] = sideEnds(site, i);
    const len = sideLength(site, i);
    const byFinish = new Map<FenceFinish, MeshBuilder>();
    for (const box of fenceBoxes(len, sideFence(site, i))) {
      let mb = byFinish.get(box.finish);
      if (!mb) byFinish.set(box.finish, (mb = new MeshBuilder()));
      addSideBox(mb, a, b, box);
    }
    if (site.showLine) {
      const mb = new MeshBuilder();
      for (const d of boundaryDashes(len)) addSideBox(mb, a, b, { ...d, bottom: 0, top: 0.025, thick: 0.14, shift: 0, finish: 'cap' });
      out.add(geometryFrom(mb), mats.custom('__siteline', '#e0462e', 1), opts.siteId, { cast: false, receive: false });
    }
    for (const [finish, mb] of byFinish) out.add(geometryFrom(mb), finishMat(finish), opts.siteId, { cast: finish !== 'glass', receive: true });
  }
}

/** Roof planes use the roof material; gable-end triangles the wall material. */
function addRoof(out: Sink, g: { positions: number[]; indices: number[]; gableEndStart?: number }, roofMat: MeshStandardMaterial, wallMat: MeshStandardMaterial) {
  out.add(geometryFrom(g), roofMat, undefined, FULL_SHADOW, g.gableEndStart === undefined ? undefined : [g.gableEndStart, wallMat]);
}

/** Collect the parts of the house: walls, door/window panels, floors, fences, roofs. */
function buildHouse(out: Sink, project: Project, opts: ViewerOptions, mats: Materials) {
  const L = project.levels;
  const last = opts.upTo ?? L.length - 1;
  L.forEach((level, i) => {
    if (i > last) return;
    const pieces = levelWallPieces(level);
    for (const w of level.walls) {
      const mat = mats.get(w.materialId);
      for (const p of pieces[w.id] ?? []) out.box(p, mat, w.id, FULL_SHADOW);
    }
    const byId = new Map(level.walls.map((w) => [w.id, w]));
    for (const o of level.openings) {
      if (opts.plainOpenings.has(o.id)) continue;
      const w = byId.get(o.wallId);
      const p = w && openingPanel(w, o, level.elevation);
      if (p) out.box(p, o.kind === 'window' ? mats.glass() : mats.door(), o.id, { cast: o.kind === 'door', receive: false });
    }
    const rooms = new Map(level.rooms.map((r) => [r.id, r]));
    for (const s of levelSlabs(level)) {
      const g = buildSlabGeometry(s);
      const floor = s.materialId ?? (s.roomId ? rooms.get(s.roomId)?.floorMaterialId : undefined) ?? 'mat-concrete';
      if (g) out.add(g, mats.get(floor, '#a8a29a'), s.roomId, FULL_SHADOW);
    }
  });
  if (project.site && project.site.boundary.length >= 3) buildSite(out, project.site, opts, mats);
  if (!opts.showRoof) return;
  const wallMatOf = (lv: Project['levels'][number] | undefined) => mats.get(lv?.walls[0]?.materialId ?? 'mat-plaster', '#e8e4dc');
  // Roofs over the parts of lower storeys that have nothing above them.
  L.forEach((level, i) => {
    const upper = upperLevelOf(L, i);
    if (!upper || L.indexOf(upper) > last || i > last) return;
    const g = computeLowerRoof(level, upper, project.roof);
    if (g) addRoof(out, g, mats.get(g.materialId, '#4b4f57'), wallMatOf(level));
  });
  if (last < L.length - 1) return; // cut away: no main roof
  const g = computeRoofGeometry(project);
  if (g) addRoof(out, g, mats.get(project.roof.materialId, '#4b4f57'), wallMatOf([...L].reverse().find((l) => l.walls.length)));
}

/** Binary glTF of the house, without needing a visible 3D view. */
export async function houseToGLB(project: Project, opts: ViewerOptions): Promise<ArrayBuffer> {
  const group = new Group();
  group.name = 'house';
  const mats = new Materials();
  mats.begin(project.materials);
  buildHouse(new PartSink(group), project, opts, mats);
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  try {
    return (await new GLTFExporter().parseAsync(group, { binary: true })) as ArrayBuffer;
  } finally {
    disposeGroup(group);
    mats.dispose();
  }
}

/** Frames slower than this (ms) while the view is moving are drawn with fewer pixels. */
const SLOW_MS = 40;
/** The view counts as still this long after its last frame (ms). */
const STILL_MS = 200;
const MIN_SCALE = 0.5;

/** Where the camera is, to carry over to a new viewer. */
export interface CameraState { position: V3; target: V3; userMoved: boolean }

export class HouseViewer {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(DEFAULT_FOV, 1, 0.1, 2000);
  private controls: OrbitControls;
  private house = new Group();
  private sun: DirectionalLight;
  private materials = new Materials();
  private selected: ReadonlySet<string> = new Set();
  private bounds: SceneBounds = boundsFromPlan(null, 0);
  private frameQueued = false;
  private anim: { from: { p: V3; t: V3 }; to: { p: V3; t: V3 }; start: number } | null = null;
  private resizeObs: ResizeObserver;
  /** Removes the window's event listeners. */
  private gone = new AbortController();
  private hasFramed = false;
  /** Until the user moves the camera, keep the house framed as the pane resizes. */
  private userMoved = false;
  private raycaster = new Raycaster();
  /** Called with the id of a clicked wall/opening/room (null for empty space). */
  onPick: ((id: string | null) => void) | null = null;
  onWalkEnd: (() => void) | null = null;
  private walkControls: PointerLockControls;
  private walking = false;
  private walkBoxes: FootBox[] = [];
  private walkElevation = 0;
  private keys = new Set<string>();
  private saved: { pos: Vector3; tgt: Vector3 } | null = null;
  /** When the last frame was drawn, and how the current run of moving frames is going. */
  private lastFrame = 0;
  private cameraMoved = false;
  private run = { frames: 0, avg: 0 };
  /** Share of full resolution used while moving (found by trying), and in use now. */
  private movingScale = 1;
  private scale = 1;
  private stillTimer = 0;

  constructor(private container: HTMLElement, camera?: CameraState | null) {
    const use = budget();
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: use.powerPreference });
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = use.softShadows ? PCFSoftShadowMap : PCFShadowMap;
    // The sun doesn't move: shadows are redrawn when the house changes, not every frame.
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    container.appendChild(this.renderer.domElement);

    this.scene.background = skyTexture();
    this.scene.fog = new Fog(SKY_HORIZON, 80, 400);
    this.scene.add(new HemisphereLight('#dbeeff', '#7a8a6a', 0.9));
    this.sun = new DirectionalLight('#ffffff', 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(use.shadowSize, use.shadowSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);

    const ground = new Mesh(new PlaneGeometry(2000, 2000), new MeshStandardMaterial({ color: '#9fb88a', roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.scene.add(ground);
    const grid = new GridHelper(200, 200, '#5f7a52', '#7e9570');
    grid.position.y = -0.01;
    (grid.material as ThreeMaterial).transparent = true;
    (grid.material as ThreeMaterial).opacity = 0.2;
    this.scene.add(grid);
    this.house.name = 'house';
    this.scene.add(this.house);

    this.camera.position.set(12, 10, 12);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    if (camera?.userMoved) { // otherwise the house is framed afresh
      this.camera.position.set(...camera.position);
      this.controls.target.set(...camera.target);
      this.userMoved = this.hasFramed = true;
    }
    this.controls.addEventListener('change', () => this.moved());
    // Stop any preset animation as soon as the user grabs the view.
    const el = this.renderer.domElement;
    const grabbed = () => { this.anim = null; this.userMoved = true; };
    el.addEventListener('wheel', grabbed, { passive: true });
    // A click (not a drag) picks whatever is under the cursor.
    let downAt: { x: number; y: number } | null = null;
    el.addEventListener('pointerdown', (e) => { grabbed(); downAt = { x: e.clientX, y: e.clientY }; });
    el.addEventListener('pointerup', (e) => {
      if (!downAt || this.walking || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
      downAt = null;
      if (moved < 4) this.onPick?.(this.pick(e.clientX, e.clientY));
    });

    this.walkControls = new PointerLockControls(this.camera, el);
    this.walkControls.addEventListener('unlock', () => this.exitWalk());
    this.walkControls.addEventListener('change', () => this.moved());
    const { signal } = this.gone;
    window.addEventListener('keydown', (e) => {
      if (!this.walking) return;
      e.stopPropagation(); // plan shortcuts (W = wall tool...) are off while walking
      if (e.code === 'Escape') this.exitWalk(); // also covers pointer lock being refused
      else { this.keys.add(e.code); this.requestRender(); }
    }, { capture: true, signal });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); }, { capture: true, signal });
    window.addEventListener('blur', () => this.keys.clear(), { signal });

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
  }

  private pixelRatio() { return Math.min(window.devicePixelRatio || 1, budget().maxPixelRatio) * this.scale; }

  private resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.hasFramed && !this.userMoved) this.setPreset('iso', false);
    this.requestRender();
  }

  /** Rebuild the house from a project. */
  update(project: Project, opts: ViewerOptions) {
    disposeGroup(this.house);
    this.materials.begin(project.materials);
    const sink = new MergeSink();
    buildHouse(sink, project, opts, this.materials);
    sink.finish(this.house);
    this.setSelected(this.selected);
    this.renderer.shadowMap.needsUpdate = true;

    this.bounds = boundsFromPlan(bboxOfProject(project), projectTopY(project));
    const { center, radius, footprint } = this.bounds;
    const lim = orbitLimits(this.bounds);
    this.controls.minDistance = lim.minDistance;
    this.controls.maxDistance = lim.maxDistance;
    this.sun.position.set(center[0] + SUN_DIR[0] * radius * 3, center[1] + SUN_DIR[1] * radius * 3, center[2] + SUN_DIR[2] * radius * 3);
    this.sun.target.position.set(...center);
    const sc = this.sun.shadow.camera;
    const s = footprint * 1.6 + 2;
    sc.left = -s; sc.right = s; sc.top = s; sc.bottom = -s;
    sc.near = 0.5; sc.far = radius * 8 + 20;
    sc.updateProjectionMatrix();
    if (!this.hasFramed && this.house.children.length) {
      this.hasFramed = true;
      this.setPreset('iso', false);
    }
    this.requestRender();
  }

  /** Highlight these walls, openings and rooms (or the fences, by the boundary's id). */
  setSelected(ids: ReadonlySet<string>) {
    this.selected = new Set(ids);
    highlight(this.house, this.selected, (m) => this.materials.selected(m));
    this.requestRender();
  }

  /** Id of the wall/opening/room under a screen point, or null. */
  private pick(clientX: number, clientY: number): string | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    // Nothing if something unpickable (a roof) is in front.
    const hit = this.raycaster.intersectObjects(this.house.children, false)[0];
    return (hit && hitId(hit)) ?? null;
  }

  // ---------------- walk mode (ported from HouseRotator's Walk.tsx) ----------------

  /**
   * First person on one storey: WASD/arrows to move, Shift to run, mouse to look, Esc to leave.
   * Walls block movement; door openings don't.
   */
  enterWalk(project: Project, levelIndex: number) {
    const level = project.levels[levelIndex];
    if (!level || this.walking) return;
    this.walkBoxes = [];
    for (const list of Object.values(levelWallPieces(level))) {
      for (const p of list) {
        if (p.kind === 'above') continue; // lintels don't block
        this.walkBoxes.push({ cx: p.center[0], cz: p.center[2], halfLen: p.size[0] / 2, halfThick: p.size[2] / 2, rotY: p.rotationY });
      }
    }
    this.walkElevation = level.elevation;
    this.saved = { pos: this.camera.position.clone(), tgt: this.controls.target.clone() };
    this.controls.enabled = false;
    const cands: Array<[number, number]> = level.rooms.map((r) => {
      const c = polygonCentroid(r.polygon);
      return [c.x, c.y];
    });
    cands.push([this.bounds.center[0], this.bounds.center[2]]);
    const st = chooseWalkStart(cands, this.walkBoxes, 0.5);
    this.camera.position.set(st.x, level.elevation + EYE, st.z);
    this.camera.rotation.set(0, 0, 0);
    this.camera.lookAt(st.x - Math.sin(st.yaw), level.elevation + EYE, st.z - Math.cos(st.yaw));
    this.walking = true;
    this.walkControls.lock();
    this.requestRender();
  }

  exitWalk() {
    if (!this.walking) return;
    this.walking = false;
    this.keys.clear();
    if (this.walkControls.isLocked) this.walkControls.unlock();
    if (this.saved) {
      this.camera.position.copy(this.saved.pos);
      this.controls.target.copy(this.saved.tgt);
    }
    this.controls.enabled = true;
    this.controls.update();
    this.onWalkEnd?.();
    this.requestRender();
  }

  get isWalking() { return this.walking; }

  /** Move by one frame. Returns true while there is more to do. */
  private walkStep(dt: number): boolean {
    const k = this.keys;
    const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const str = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    if (fwd || str) {
      const speed = k.has('ShiftLeft') || k.has('ShiftRight') ? RUN : WALK;
      const dir = new Vector3();
      this.camera.getWorldDirection(dir);
      const yaw = Math.atan2(-dir.x, -dir.z);
      const [mx, mz] = walkVector(yaw, fwd, str, speed, dt);
      const [nx, nz] = resolveCollisions(this.camera.position.x + mx, this.camera.position.z + mz, RADIUS, this.walkBoxes);
      this.camera.position.x = nx;
      this.camera.position.z = nz;
    }
    const targetY = this.walkElevation + EYE;
    this.camera.position.y += (targetY - this.camera.position.y) * Math.min(1, dt * 8);
    return !!(fwd || str) || Math.abs(targetY - this.camera.position.y) > 0.001;
  }

  /** Move the camera to a standard view, animated unless told otherwise. */
  setPreset(p: ViewPreset, animate = true) {
    const to = presetCamera(p, this.bounds, DEFAULT_FOV, this.camera.aspect || 1);
    const target = this.controls.target;
    if (!animate) {
      this.camera.position.set(...to.position);
      target.set(...to.target);
      this.controls.update();
      this.requestRender();
      return;
    }
    const cp = this.camera.position;
    this.anim = {
      from: { p: [cp.x, cp.y, cp.z], t: [target.x, target.y, target.z] },
      to: { p: to.position, t: to.target },
      start: performance.now(),
    };
    this.requestRender();
  }

  fit() { this.setPreset('iso'); }

  requestRender() {
    if (this.frameQueued || this.gone.signal.aborted) return;
    this.frameQueued = true;
    requestAnimationFrame(() => { if (!this.gone.signal.aborted) this.frame(); });
  }

  /** The camera moved: draw, and watch how long frames take. */
  private moved() {
    this.cameraMoved = true;
    this.requestRender();
  }

  private frame() {
    this.frameQueued = false;
    const now = performance.now();
    const gap = now - this.lastFrame;
    this.lastFrame = now;
    let more = false;
    if (this.walking) {
      // After standing still, start with an ordinary frame's step.
      more = this.walkStep(gap > STILL_MS ? 1 / 60 : Math.min(gap / 1000, 0.05));
      if (more) this.cameraMoved = true;
    } else {
      if (this.anim) {
        const k = Math.min(1, (now - this.anim.start) / 600);
        const e = easeInOutCubic(k);
        this.camera.position.set(...lerp3(this.anim.from.p, this.anim.to.p, e));
        this.controls.target.set(...lerp3(this.anim.from.t, this.anim.to.t, e));
        if (k >= 1) this.anim = null; else more = true;
      }
      // Damping keeps easing for a few frames after the user lets go.
      if (this.controls.update()) more = true;
    }
    if (this.cameraMoved) this.pace(gap);
    this.cameraMoved = false;
    this.renderer.render(this.scene, this.camera);
    if (more) this.requestRender();
  }

  /** Keep moving views smooth on slow graphics: fewer pixels while moving, all of them once still. */
  private pace(gap: number) {
    if (!budget().adaptive) return;
    const run = this.run;
    if (gap > STILL_MS) {
      // Starting to move. If last time went easily, try more pixels again (time goes with their number).
      if (this.movingScale < 1 && run.frames > 5 && run.avg < SLOW_MS * 0.4) this.movingScale = Math.min(1, this.movingScale / 0.75);
      run.frames = run.avg = 0;
      this.setScale(this.movingScale);
    } else {
      run.frames++;
      run.avg += (gap - run.avg) / Math.min(run.frames, 8);
      if (run.frames >= 5 && run.avg > SLOW_MS && this.movingScale > MIN_SCALE) {
        this.movingScale = Math.max(MIN_SCALE, this.movingScale * 0.75);
        run.frames = run.avg = 0;
        this.setScale(this.movingScale);
      }
    }
    clearTimeout(this.stillTimer);
    this.stillTimer = window.setTimeout(() => { if (this.scale !== 1) { this.setScale(1); this.requestRender(); } }, STILL_MS);
  }

  private setScale(s: number) {
    if (this.scale === s) return;
    this.scale = s;
    this.renderer.setPixelRatio(this.pixelRatio());
  }

  async screenshot(): Promise<Blob> {
    this.renderer.render(this.scene, this.camera);
    return new Promise((res, rej) => this.renderer.domElement.toBlob((b) => (b ? res(b) : rej(new Error('No image'))), 'image/png'));
  }

  /** Camera position in world space (for tests/debugging). */
  get cameraPosition(): Vector3 { return this.camera.position.clone(); }

  /** Where the camera is, or null if nothing has been shown yet. */
  get cameraState(): CameraState | null {
    if (!this.hasFramed) return null;
    const p = this.camera.position, t = this.controls.target;
    return { position: [p.x, p.y, p.z], target: [t.x, t.y, t.z], userMoved: this.userMoved };
  }

  /** Remove the view and give back its graphics memory. */
  dispose() {
    this.gone.abort();
    clearTimeout(this.stillTimer);
    this.resizeObs.disconnect();
    this.controls.dispose();
    this.walkControls.dispose();
    disposeGroup(this.house);
    this.materials.dispose();
    this.scene.traverse((o) => {
      if (o instanceof Mesh || o instanceof GridHelper) { o.geometry.dispose(); (o.material as ThreeMaterial).dispose(); }
    });
    (this.scene.background as CanvasTexture).dispose();
    this.sun.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
