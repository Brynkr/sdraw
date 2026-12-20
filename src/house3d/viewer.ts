// 3D view of the drawing: a plain three.js port of HouseRotator's React viewer
// (walls, door/window panels, floor slabs, roof), rebuilt whenever the drawing changes.

import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, BoxGeometry, BufferGeometry, Float32BufferAttribute,
  MeshStandardMaterial, DoubleSide, HemisphereLight, DirectionalLight, PlaneGeometry, GridHelper, Fog,
  PCFSoftShadowMap, Vector3, Vector2, Raycaster, Material as ThreeMaterial, SRGBColorSpace, ACESFilmicToneMapping, CanvasTexture,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { Project, Material, SiteSettings } from '../hr/core/model';
import { MeshBuilder } from '../hr/core/geometry';
import { addSideBox, boundaryDashes, fenceBoxes, sideEnds, sideFence, sideLength, type FenceFinish } from '../hr/core/site';
import { levelWallPieces, levelSlabs, openingPanel, computeRoofGeometry, bboxOfProject, projectTopY, polygonCentroid } from '../hr/core/geometry';
import { buildSlabGeometry } from './slabGeometry';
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

class Materials {
  private cache = new Map<string, MeshStandardMaterial>();
  private sel = new Map<MeshStandardMaterial, MeshStandardMaterial>();
  constructor(private defs: Record<string, Material>) {}
  private make(key: string, color: string, roughness: number, extra?: Partial<MeshStandardMaterial>) {
    let m = this.cache.get(key);
    if (!m) {
      m = new MeshStandardMaterial({ color, roughness, side: DoubleSide });
      if (extra) Object.assign(m, extra);
      this.cache.set(key, m);
    }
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
  /** Ids (walls, openings, rooms) drawn highlighted. */
  selected?: Set<string>;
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

function meshFrom(mb: MeshBuilder, mat: MeshStandardMaterial) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(mb.positions, 3));
  g.setIndex(mb.indices);
  g.computeVertexNormals();
  return new Mesh(g, mat);
}

/** Fences along each side of the land boundary, plus the dashed boundary line on the ground. */
function buildSite(group: Group, site: SiteSettings, opts: ViewerOptions, mats: Materials) {
  const sel = !!opts.siteId && !!opts.selected?.has(opts.siteId);
  const finishMat = (f: FenceFinish) => {
    const d = FINISH[f];
    const m = mats.custom(`__fence_${f}`, d.color, d.roughness, d.opacity !== undefined ? { transparent: true, opacity: d.opacity, depthWrite: false } : undefined);
    return sel ? mats.selected(m) : m;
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
      const line = meshFrom(mb, mats.custom('__siteline', '#e0462e', 1));
      if (opts.siteId) line.userData.id = opts.siteId;
      group.add(line);
    }
    for (const [finish, mb] of byFinish) {
      const m = meshFrom(mb, finishMat(finish));
      m.castShadow = finish !== 'glass';
      m.receiveShadow = true;
      if (opts.siteId) m.userData.id = opts.siteId;
      group.add(m);
    }
  }
}

function roofMesh(g: { positions: number[]; indices: number[]; gableEndStart?: number }, roofMat: MeshStandardMaterial, wallMat: MeshStandardMaterial) {
  const bg = new BufferGeometry();
  bg.setAttribute('position', new Float32BufferAttribute(g.positions, 3));
  bg.setIndex(g.indices);
  bg.computeVertexNormals();
  let material: MeshStandardMaterial | MeshStandardMaterial[] = roofMat;
  if (g.gableEndStart !== undefined) {
    // Roof planes use the roof material; gable-end triangles the wall material.
    bg.addGroup(0, g.gableEndStart, 0);
    bg.addGroup(g.gableEndStart, g.indices.length - g.gableEndStart, 1);
    material = [roofMat, wallMat];
  }
  const m = new Mesh(bg, material);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** Add meshes for the house (walls, door/window panels, floors, roofs) to `group`. */
function buildHouse(group: Group, project: Project, opts: ViewerOptions, mats: Materials) {
  const L = project.levels;
  const last = opts.upTo ?? L.length - 1;
  const sel = opts.selected ?? new Set<string>();
  const tag = (m: Mesh, id: string, base: MeshStandardMaterial) => {
    m.userData.id = id;
    if (sel.has(id)) m.material = mats.selected(base);
    return m;
  };
  L.forEach((level, i) => {
    if (i > last) return;
    const pieces = levelWallPieces(level);
    for (const w of level.walls) {
      const mat = mats.get(w.materialId);
      for (const p of pieces[w.id] ?? []) {
        const m = tag(new Mesh(new BoxGeometry(...p.size), mat), w.id, mat);
        m.position.set(...p.center);
        m.rotation.y = p.rotationY;
        m.castShadow = m.receiveShadow = true;
        group.add(m);
      }
    }
    const byId = new Map(level.walls.map((w) => [w.id, w]));
    for (const o of level.openings) {
      if (opts.plainOpenings.has(o.id)) continue;
      const w = byId.get(o.wallId);
      const p = w && openingPanel(w, o, level.elevation);
      if (!p) continue;
      const mat = o.kind === 'window' ? mats.glass() : mats.door();
      const m = tag(new Mesh(new BoxGeometry(...p.size), mat), o.id, mat);
      m.position.set(...p.center);
      m.rotation.y = p.rotationY;
      m.castShadow = o.kind === 'door';
      group.add(m);
    }
    for (const s of levelSlabs(level)) {
      const g = buildSlabGeometry(s);
      if (!g) continue;
      const room = s.roomId ? level.rooms.find((r) => r.id === s.roomId) : undefined;
      const mat = mats.get(s.materialId ?? room?.floorMaterialId ?? 'mat-concrete', '#a8a29a');
      const m = s.roomId ? tag(new Mesh(g, mat), s.roomId, mat) : new Mesh(g, mat);
      m.receiveShadow = m.castShadow = true;
      group.add(m);
    }
  });
  if (project.site && project.site.boundary.length >= 3) buildSite(group, project.site, opts, mats);
  if (!opts.showRoof) return;
  const wallMatOf = (lv: Project['levels'][number] | undefined) => mats.get(lv?.walls[0]?.materialId ?? 'mat-plaster', '#e8e4dc');
  // Roofs over the parts of lower storeys that have nothing above them.
  L.forEach((level, i) => {
    const upper = upperLevelOf(L, i);
    if (!upper || L.indexOf(upper) > last || i > last) return;
    const g = computeLowerRoof(level, upper, project.roof);
    if (g) group.add(roofMesh(g, mats.get(g.materialId, '#4b4f57'), wallMatOf(level)));
  });
  if (last < L.length - 1) return; // cut away: no main roof
  const g = computeRoofGeometry(project);
  if (g) group.add(roofMesh(g, mats.get(project.roof.materialId, '#4b4f57'), wallMatOf([...L].reverse().find((l) => l.walls.length))));
}

/** Binary glTF of the house, without needing a visible 3D view. */
export async function houseToGLB(project: Project, opts: ViewerOptions): Promise<ArrayBuffer> {
  const group = new Group();
  group.name = 'house';
  const mats = new Materials(project.materials);
  buildHouse(group, project, opts, mats);
  try {
    return (await new GLTFExporter().parseAsync(group, { binary: true })) as ArrayBuffer;
  } finally {
    disposeGroup(group);
    mats.dispose();
  }
}

export class HouseViewer {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(DEFAULT_FOV, 1, 0.1, 2000);
  private controls: OrbitControls;
  private house = new Group();
  private sun: DirectionalLight;
  private materials: Materials | null = null;
  private bounds: SceneBounds = boundsFromPlan(null, 0);
  private frameQueued = false;
  private anim: { from: { p: V3; t: V3 }; to: { p: V3; t: V3 }; start: number } | null = null;
  private resizeObs: ResizeObserver;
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
  private lastFrame = 0;

  constructor(private container: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    container.appendChild(this.renderer.domElement);

    this.scene.background = skyTexture();
    this.scene.fog = new Fog(SKY_HORIZON, 80, 400);
    this.scene.add(new HemisphereLight('#dbeeff', '#7a8a6a', 0.9));
    this.sun = new DirectionalLight('#ffffff', 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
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
    this.controls.addEventListener('change', () => this.requestRender());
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
    window.addEventListener('keydown', (e) => {
      if (!this.walking) return;
      e.stopPropagation(); // plan shortcuts (W = wall tool...) are off while walking
      if (e.code === 'Escape') this.exitWalk(); // also covers pointer lock being refused
      else this.keys.add(e.code);
    }, true);
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); }, true);
    window.addEventListener('blur', () => this.keys.clear());

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
  }

  private resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.hasFramed && !this.userMoved) this.setPreset('iso', false);
    this.requestRender();
  }

  /** Rebuild the house from a project. */
  update(project: Project, opts: ViewerOptions) {
    disposeGroup(this.house);
    this.materials?.dispose();
    this.materials = new Materials(project.materials);
    buildHouse(this.house, project, opts, this.materials);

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

  /** Id of the wall/opening/room under a screen point, or null. */
  private pick(clientX: number, clientY: number): string | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    for (const hit of this.raycaster.intersectObjects(this.house.children, false)) {
      const id = hit.object.userData.id as string | undefined;
      if (id) return id;
      return null; // something unpickable (a roof) is in front
    }
    return null;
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
    this.lastFrame = performance.now();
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

  private walkStep(dt: number) {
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
    if (this.frameQueued) return;
    this.frameQueued = true;
    requestAnimationFrame(() => this.frame());
  }

  private frame() {
    this.frameQueued = false;
    let more = false;
    if (this.walking) {
      const now = performance.now();
      this.walkStep(Math.min((now - this.lastFrame) / 1000, 0.05));
      this.lastFrame = now;
      this.renderer.render(this.scene, this.camera);
      this.requestRender(); // keep moving while walking
      return;
    }
    if (this.anim) {
      const k = Math.min(1, (performance.now() - this.anim.start) / 600);
      const e = easeInOutCubic(k);
      this.camera.position.set(...lerp3(this.anim.from.p, this.anim.to.p, e));
      this.controls.target.set(...lerp3(this.anim.from.t, this.anim.to.t, e));
      if (k >= 1) this.anim = null; else more = true;
    }
    // Damping keeps easing for a few frames after the user lets go.
    if (this.controls.update()) more = true;
    this.renderer.render(this.scene, this.camera);
    if (more) this.requestRender();
  }

  async screenshot(): Promise<Blob> {
    this.renderer.render(this.scene, this.camera);
    return new Promise((res, rej) => this.renderer.domElement.toBlob((b) => (b ? res(b) : rej(new Error('No image'))), 'image/png'));
  }

  /** Camera position in world space (for tests/debugging). */
  get cameraPosition(): Vector3 { return this.camera.position.clone(); }

  dispose() {
    this.resizeObs.disconnect();
    this.controls.dispose();
    disposeGroup(this.house);
    this.materials?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
