// 3D view of the drawing: a plain three.js port of HouseRotator's React viewer
// (walls, door/window panels, floor slabs, roof), rebuilt whenever the drawing changes.

import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, BoxGeometry, BufferGeometry, Float32BufferAttribute,
  MeshStandardMaterial, DoubleSide, HemisphereLight, DirectionalLight, PlaneGeometry, GridHelper, Color, Fog,
  PCFSoftShadowMap, Vector3, Material as ThreeMaterial, SRGBColorSpace, ACESFilmicToneMapping,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { Project, Material } from './core/model';
import { levelWallPieces, levelSlabs, openingPanel, computeRoofGeometry, bboxOfProject, projectTopY, triangulatePolygon, type Slab } from './core/geometry';
import { boundsFromPlan, presetCamera, orbitLimits, easeInOutCubic, lerp3, DEFAULT_FOV, type SceneBounds, type V3, type ViewPreset } from './cameraMath';

const SKY = '#cfe3f2';
const SUN_DIR: V3 = [0.55, 0.9, 0.4];

/** Flat-shaded prism for a floor slab (from HouseRotator's slabGeometry.ts). */
function slabGeometry(slab: Pick<Slab, 'polygon' | 'top' | 'bottom'>): BufferGeometry | null {
  const poly = slab.polygon;
  if (poly.length < 3) return null;
  const tris = triangulatePolygon(poly);
  if (!tris.length) return null;
  const pos: number[] = [];
  const P = (i: number, y: number) => [poly[i].x, y, poly[i].y];
  const push = (a: number[], b: number[], c: number[]) => pos.push(...a, ...b, ...c);
  for (const [i, j, k] of tris) {
    const a = P(i, slab.top), b = P(j, slab.top), c = P(k, slab.top);
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    if (ny >= 0) push(a, b, c); else push(a, c, b);
    const a2 = P(i, slab.bottom), b2 = P(j, slab.bottom), c2 = P(k, slab.bottom);
    if (ny >= 0) push(a2, c2, b2); else push(a2, b2, c2);
  }
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length;
    const t0 = P(i, slab.top), t1 = P(j, slab.top), b0 = P(i, slab.bottom), b1 = P(j, slab.bottom);
    push(t0, b0, t1);
    push(t1, b0, b1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

class Materials {
  private cache = new Map<string, MeshStandardMaterial>();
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
  dispose() { this.cache.forEach((m) => m.dispose()); }
}

function disposeGroup(g: Group) {
  g.traverse((o) => {
    if (o instanceof Mesh) o.geometry.dispose();
  });
  g.clear();
}

export interface ViewerOptions { showRoof: boolean; plainOpenings: Set<string> }

/** Add meshes for the whole house (walls, door/window panels, floors, roof) to `group`. */
function buildHouse(group: Group, project: Project, opts: ViewerOptions, mats: Materials) {
  for (const level of project.levels) {
    const pieces = levelWallPieces(level);
    for (const w of level.walls) {
      const mat = mats.get(w.materialId);
      for (const p of pieces[w.id] ?? []) {
        const m = new Mesh(new BoxGeometry(...p.size), mat);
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
      const m = new Mesh(new BoxGeometry(...p.size), o.kind === 'window' ? mats.glass() : mats.door());
      m.position.set(...p.center);
      m.rotation.y = p.rotationY;
      m.castShadow = o.kind === 'door';
      group.add(m);
    }
    for (const s of levelSlabs(level)) {
      const g = slabGeometry(s);
      if (!g) continue;
      const room = s.roomId ? level.rooms.find((r) => r.id === s.roomId) : undefined;
      const m = new Mesh(g, mats.get(s.materialId ?? room?.floorMaterialId ?? 'mat-concrete', '#a8a29a'));
      m.receiveShadow = m.castShadow = true;
      group.add(m);
    }
  }
  if (opts.showRoof) {
    const g = computeRoofGeometry(project);
    if (g) {
      const bg = new BufferGeometry();
      bg.setAttribute('position', new Float32BufferAttribute(g.positions, 3));
      bg.setIndex(g.indices);
      bg.computeVertexNormals();
      const roofMat = mats.get(project.roof.materialId, '#4b4f57');
      let material: MeshStandardMaterial | MeshStandardMaterial[] = roofMat;
      if (g.gableEndStart !== undefined) {
        // Roof planes use the roof material; gable-end triangles the wall material.
        bg.addGroup(0, g.gableEndStart, 0);
        bg.addGroup(g.gableEndStart, g.indices.length - g.gableEndStart, 1);
        const top = project.levels[project.levels.length - 1];
        material = [roofMat, mats.get(top?.walls[0]?.materialId ?? 'mat-plaster', '#e8e4dc')];
      }
      const m = new Mesh(bg, material);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
  }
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

  constructor(private container: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new Color(SKY);
    this.scene.fog = new Fog(SKY, 80, 400);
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
    (grid.material as ThreeMaterial).opacity = 0.35;
    this.scene.add(grid);
    this.house.name = 'house';
    this.scene.add(this.house);

    this.camera.position.set(12, 10, 12);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.addEventListener('change', () => this.requestRender());
    // Stop any preset animation as soon as the user grabs the view.
    const grabbed = () => { this.anim = null; this.userMoved = true; };
    this.renderer.domElement.addEventListener('pointerdown', grabbed);
    this.renderer.domElement.addEventListener('wheel', grabbed, { passive: true });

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
