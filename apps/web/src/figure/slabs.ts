/**
 * The signature figure in 3D: one small bronze tile per byte, to scale.
 * Loaded on demand in its own chunk; everything is drawn procedurally (no
 * textures, models or fonts).
 *
 * Four slabs, laid out like type in a forme:
 *   front: the ed25519 signature (64 B) and the ML-DSA-65 signature (3,309 B)
 *   back:  the 33 bytes the account keeps for the ML-DSA key, and the
 *          ML-DSA-65 public key (1,952 B) that every signature brings along.
 *
 * Before the session has signed anything every tile has the same height and
 * tone. Given real bytes, a tile's height and tone encode its byte value.
 * "submitted" holds the tiles above their base; "confirmed" lowers them onto
 * a bronze base, in byte order: cast into the ledger.
 */
import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShadowMaterial,
  Vector3,
  WebGLRenderer,
} from 'three';

export type SlabId = 'ed' | 'mlSig' | 'mlPk' | 'stored';
export type SlabState = 'fips' | 'submitted' | 'confirmed';

export interface SlabInput {
  readonly bytes?: Uint8Array;
  readonly state: SlabState;
}

export type SlabsData = Readonly<Record<SlabId, SlabInput>>;

interface SlabSpec {
  readonly id: SlabId;
  readonly count: number;
  readonly cols: number;
  /** Front-left corner of the slab in tile units (x right, z toward the viewer). */
  readonly x: number;
  readonly z: number;
}

export interface SlabsOptions {
  readonly sizes: Readonly<Record<SlabId, number>>;
  readonly motion: boolean;
  /** Called after each rendered frame with the screen position of each slab's label anchor. */
  readonly onFrame?: (anchors: Readonly<Record<SlabId, { x: number; y: number; below: boolean }>>) => void;
}

const PITCH = 1;
const TILE = 0.8;
const BASE_H = 0.32;
const FLAT_H = 0.34;
const HOVER = 1.6;
const PAPER_BASE = new Color('#e2d9c8');
const CAST_BASE = new Color('#5e3e1b');
const UNIFORM = new Color('#b08a57');
const LOW = new Color('#e6d2ad');
const HIGH = new Color('#5a3814');

function layout(sizes: Readonly<Record<SlabId, number>>): SlabSpec[] {
  const big = 58;
  const small = 8;
  const gap = 4;
  const rows = (n: number, c: number) => Math.ceil(n / c);
  const sigRows = rows(sizes.mlSig, big);
  return [
    { id: 'ed', count: sizes.ed, cols: small, x: -(small + gap), z: 0 },
    { id: 'mlSig', count: sizes.mlSig, cols: big, x: 0, z: 0 },
    { id: 'stored', count: sizes.stored, cols: small, x: -(small + gap), z: -(sigRows + gap) },
    { id: 'mlPk', count: sizes.mlPk, cols: big, x: 0, z: -(sigRows + gap) },
  ];
}

/** The resting view: azimuth and elevation of the camera, in radians. */
const AZ = 0.3;
const EL = 0.86;

const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 4);

export class Slabs {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  private readonly specs: SlabSpec[];
  private readonly slabs = new Map<SlabId, SlabEntry>();
  private readonly center = new Vector3();
  private readonly bounds = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  /** Frustum from the last fit, in camera space at the resting view. */
  private fit = { left: -1, right: 1, top: 1, bottom: -1 };
  private width = 1;
  private height = 1;
  private frame = 0;
  private visible = true;
  private disposed = false;
  private pointer = { x: 0, y: 0 };
  private readonly started = performance.now();
  private animatingUntil = 0;
  private sun: DirectionalLight | undefined;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly opts: SlabsOptions,
  ) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.shadowMap.enabled = true;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.specs = layout(opts.sizes);
    this.buildLights();
    this.buildSlabs();
  }

  private buildLights() {
    this.scene.add(new HemisphereLight('#fffaf0', '#a89a82', 1.5));
    this.scene.add(new AmbientLight('#ffffff', 0.35));
    const sun = new DirectionalLight('#fff3df', 2.3);
    sun.position.set(-40, 90, 60);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const s = 90;
    Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 300 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0005;
    sun.target.position.set(20, 0, -40);
    this.scene.add(sun, sun.target);
    this.sun = sun;

    const ground = new Mesh(new PlaneGeometry(600, 600), new ShadowMaterial({ opacity: 0.1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -BASE_H;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  private buildSlabs() {
    const box = new BoxGeometry(TILE, 1, TILE);
    box.translate(0, 0.5, 0);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const spec of this.specs) {
      const rows = Math.ceil(spec.count / spec.cols);
      const mat = new MeshStandardMaterial({ roughness: 0.5, metalness: 0.15 });
      const mesh = new InstancedMesh(box, mat, spec.count);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const tiles: TileState[] = [];
      for (let i = 0; i < spec.count; i++) {
        const t = new TileState(spec.x + (i % spec.cols) * PITCH + PITCH / 2, spec.z - rows * PITCH + Math.floor(i / spec.cols) * PITCH + PITCH / 2);
        tiles.push(t);
        mesh.setColorAt(i, UNIFORM);
      }
      const baseMat = new MeshStandardMaterial({ color: PAPER_BASE.clone(), roughness: 0.8 });
      const base = new Mesh(new BoxGeometry(spec.cols * PITCH + 0.6, BASE_H, rows * PITCH + 0.6), baseMat);
      base.position.set(spec.x + (spec.cols * PITCH) / 2, -BASE_H / 2, spec.z - (rows * PITCH) / 2);
      base.receiveShadow = true;
      base.castShadow = true;
      this.scene.add(mesh, base);
      this.slabs.set(spec.id, { spec, mesh, base, baseMat, tiles, input: { state: 'fips' } });
      minX = Math.min(minX, spec.x);
      maxX = Math.max(maxX, spec.x + spec.cols * PITCH);
      minZ = Math.min(minZ, spec.z - rows * PITCH);
      maxZ = Math.max(maxZ, spec.z);
    }
    this.center.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
    Object.assign(this.bounds, { minX, maxX, minZ, maxZ });
    for (const slab of this.slabs.values()) this.write(slab, 0);
  }

  /** Data set while the figure was not visible; applied, and animated, once it is. */
  private deferred: SlabsData | undefined;

  /** Sets what each slab shows. Unchanged slabs keep their state. */
  set(data: SlabsData) {
    if (!this.visible && this.opts.motion) {
      this.deferred = data;
      return;
    }
    this.deferred = undefined;
    const now = performance.now();
    for (const [id, slab] of this.slabs) {
      const input = data[id];
      const prev = slab.input;
      const bytesChanged = input.bytes !== prev.bytes;
      if (!bytesChanged && input.state === prev.state) continue;
      slab.input = input;
      const n = slab.tiles.length;
      // Byte order is the order of the wave: the first byte moves first.
      const spread = this.opts.motion ? (input.state === 'confirmed' && !bytesChanged ? 1400 : 900) : 0;
      const duration = this.opts.motion ? (input.state === 'confirmed' && !bytesChanged ? 520 : 700) : 0;
      for (let i = 0; i < n; i++) {
        const t = slab.tiles[i]!;
        const b = input.bytes?.[i];
        const h = b === undefined ? FLAT_H : 0.12 + (b / 255) * 1.7;
        const y = input.state === 'submitted' ? HOVER : 0;
        const c = b === undefined ? UNIFORM : LOW.clone().lerp(HIGH, b / 255);
        t.retarget(now, now + (i / Math.max(1, n - 1)) * spread, duration, h, y, c);
      }
      slab.baseTarget = input.state === 'confirmed' ? CAST_BASE : PAPER_BASE;
      slab.baseFrom = slab.baseMat.color.clone();
      slab.baseStart = now + (input.state === 'confirmed' ? spread * 0.6 : 0);
      slab.baseDuration = this.opts.motion ? 600 : 0;
      this.animatingUntil = Math.max(this.animatingUntil, now + spread + duration + 700);
      this.written = -1;
    }
    this.kick();
  }

  setPointer(x: number, y: number) {
    if (!this.opts.motion) return;
    this.pointer = { x, y };
    this.kick();
  }

  resize(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
    this.fitView();
    // A resize clears the drawing buffer: draw again even when paused.
    this.renderOnce();
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible && this.deferred !== undefined) this.set(this.deferred);
    if (visible) this.kick();
    else if (this.frame !== 0) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
  }

  dispose() {
    this.disposed = true;
    if (this.frame !== 0) cancelAnimationFrame(this.frame);
    this.scene.traverse((o) => {
      const m = o as Partial<Mesh>;
      m.geometry?.dispose();
      const mat = m.material;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    // Instance matrices and colours, the shadow map and the render lists hold GPU or CPU memory of their own.
    for (const slab of this.slabs.values()) slab.mesh.dispose();
    this.sun?.shadow.dispose();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
  }

  /** Starts the frame loop if something should move; otherwise draws one frame. */
  private kick() {
    if (this.disposed) return;
    if (!this.visible) return;
    if (this.frame === 0) this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = () => {
    this.frame = 0;
    if (this.disposed || !this.visible) return;
    const now = performance.now();
    this.step(now);
    this.draw(now);
    const moving = this.opts.motion || now < this.animatingUntil;
    if (moving) this.frame = requestAnimationFrame(this.tick);
  };

  private renderOnce() {
    if (this.disposed) return;
    const now = performance.now();
    this.step(now);
    this.draw(now);
  }

  /** Time up to which tiles were last written; after the animations end, nothing needs writing again. */
  private written = -1;

  private step(now: number) {
    if (this.written >= this.animatingUntil && this.written >= 0) return;
    for (const slab of this.slabs.values()) this.write(slab, now);
    this.written = now;
  }

  private write(slab: SlabEntry, now: number) {
    const m = new Matrix4();
    const color = new Color();
    for (let i = 0; i < slab.tiles.length; i++) {
      const t = slab.tiles[i]!;
      t.at(now, color);
      m.makeScale(1, t.h, 1);
      m.setPosition(t.x, t.y, t.z);
      slab.mesh.setMatrixAt(i, m);
      slab.mesh.setColorAt(i, color);
    }
    slab.mesh.instanceMatrix.needsUpdate = true;
    if (slab.mesh.instanceColor) slab.mesh.instanceColor.needsUpdate = true;
    if (slab.baseTarget !== undefined && slab.baseFrom !== undefined) {
      const d = slab.baseDuration ?? 0;
      const k = d > 0 ? ease((now - (slab.baseStart ?? 0)) / d) : 1;
      slab.baseMat.color.copy(slab.baseFrom).lerp(slab.baseTarget, k);
    }
  }

  private place(az: number, el: number) {
    const dist = 200;
    this.camera.position.set(
      this.center.x + Math.sin(az) * Math.cos(el) * dist,
      Math.sin(el) * dist,
      this.center.z + Math.cos(az) * Math.cos(el) * dist,
    );
    this.camera.lookAt(this.center);
    this.camera.updateMatrixWorld();
  }

  /**
   * Frames the slabs at the resting view so they fill the canvas, leaving
   * room in pixels above and below for the labels.
   */
  private fitView() {
    this.place(AZ, EL);
    const { minX, maxX, minZ, maxZ } = this.bounds;
    const inv = this.camera.matrixWorldInverse;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    const v = new Vector3();
    for (const x of [minX, maxX]) {
      for (const z of [minZ, maxZ]) {
        for (const y of [-BASE_H, 2]) {
          v.set(x, y, z).applyMatrix4(inv);
          x0 = Math.min(x0, v.x);
          x1 = Math.max(x1, v.x);
          y0 = Math.min(y0, v.y);
          y1 = Math.max(y1, v.y);
        }
      }
    }
    const small = this.width < 520;
    const pad = small ? { l: 58, r: 6, t: 62, b: 76 } : { l: 6, r: 6, t: 54, b: 66 };
    const availW = Math.max(1, this.width - pad.l - pad.r);
    const availH = Math.max(1, this.height - pad.t - pad.b);
    const unit = Math.max((x1 - x0) / availW, (y1 - y0) / availH);
    const left = x0 - pad.l * unit - (availW * unit - (x1 - x0)) / 2;
    const top = y1 + pad.t * unit + (availH * unit - (y1 - y0)) / 2;
    this.fit = { left, right: left + this.width * unit, top, bottom: top - this.height * unit };
  }

  private draw(now: number) {
    // A calm isometric view; with motion allowed it sways slowly and follows the pointer a little.
    const sway = this.opts.motion ? Math.sin((now - this.started) / 2400) * 0.03 : 0;
    this.place(AZ + sway + this.pointer.x * 0.05, EL + this.pointer.y * 0.03);
    Object.assign(this.camera, this.fit);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.renderer.render(this.scene, this.camera);
    this.opts.onFrame?.(this.anchors());
  }

  private anchors() {
    const out = {} as Record<SlabId, { x: number; y: number; below: boolean }>;
    const v = new Vector3();
    for (const [id, slab] of this.slabs) {
      const { spec } = slab;
      const rows = Math.ceil(spec.count / spec.cols);
      const front = id === 'ed' || id === 'mlSig';
      // Front slabs are labelled under their front edge (the ML-DSA one at its
      // right-hand corner, clear of the ed25519 label), back slabs above their back edge.
      const ax = id === 'mlSig' ? spec.x + spec.cols * PITCH : spec.x;
      v.set(ax, 0, front ? spec.z + 0.6 : spec.z - rows * PITCH - 0.6).project(this.camera);
      out[id] = { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height, below: front };
    }
    return out;
  }
}

type SlabEntry = {
  spec: SlabSpec;
  mesh: InstancedMesh;
  base: Mesh;
  baseMat: MeshStandardMaterial;
  tiles: TileState[];
  input: SlabInput;
  baseTarget?: Color;
  baseFrom?: Color;
  baseStart?: number;
  baseDuration?: number;
};

/** One tile's animated height, lift and colour. */
class TileState {
  h = FLAT_H;
  y = 0;
  private from = { h: FLAT_H, y: 0, c: UNIFORM.clone() };
  private to = { h: FLAT_H, y: 0, c: UNIFORM.clone() };
  private start = 0;
  private duration = 0;
  private readonly c = UNIFORM.clone();

  constructor(
    readonly x: number,
    readonly z: number,
  ) {}

  retarget(now: number, start: number, duration: number, h: number, y: number, c: Color) {
    // Begin from wherever the tile is now.
    const cur = new Color();
    this.at(now, cur);
    this.from = { h: this.h, y: this.y, c: cur };
    this.to = { h, y, c };
    this.start = start;
    this.duration = duration;
  }

  at(now: number, out: Color) {
    const k = this.duration > 0 ? ease((now - this.start) / this.duration) : 1;
    this.h = this.from.h + (this.to.h - this.from.h) * k;
    this.y = this.from.y + (this.to.y - this.from.y) * k;
    this.c.copy(this.from.c).lerp(this.to.c, k);
    out.copy(this.c);
  }
}
