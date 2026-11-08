// The home in 3D: walls cut away at waist height, doors, steps and furniture, a wheelchair that
// drives its route, and the reachable floor painted underneath.
import * as THREE from '../vendor/three.module.js';
import { OrbitControls } from '../vendor/OrbitControls.js';

const CUT = 1.05; // walls are cut away at this height so you can see in
const COLOURS = {
  wall: 0xf1ebe1, leaf: 0xb4814f, stop: 0x8c6b4a, step: 0xb9a68e, bed: 0xe9dcc8, sofa: 0x7d93a8, table: 0xb98b5e,
  chair: 0xa77b52, cupboard: 0xcbb99d, toilet: 0xf6f6f4, basin: 0xeeeeec, bath: 0xf3f6f7, shower: 0xa9d7e6, plant: 0x6a9a5c,
  bench: 0xd9d2c6, appliance: 0xcfd6da,
};
const prefersReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Scene {
  constructor(canvas, { interactive = true, spin = false } = {}) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 100);
    this.scene.add(new THREE.HemisphereLight(0xfff8ee, 0x8b9a96, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-4, 9, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 30 });
    this.sun = sun;
    this.scene.add(sun);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.meshes = new Map(); // obstacle id -> meshes
    this.chair = null;
    this.trail = null;
    this.path = null;
    this.spin = spin && !prefersReduced();
    if (interactive) {
      this.controls = new OrbitControls(this.camera, canvas);
      this.controls.enableDamping = true;
      this.controls.maxPolarAngle = Math.PI * 0.47;
      this.controls.minDistance = 3;
      this.controls.maxDistance = 22;
      this.controls.addEventListener('change', () => this.kick());
    }
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    this.running = false;
    this.kick();
  }

  resize() {
    const w = this.canvas.clientWidth || 600;
    const h = this.canvas.clientHeight || 400;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.kick();
  }

  /** Builds the home's meshes from the compiled obstacles. */
  setHome(home, compiled) {
    this.home = home;
    this.root.clear();
    this.meshes.clear();
    const [W, H] = home.size;
    this.offset = new THREE.Vector3(-W / 2, 0, -H / 2);
    this.root.position.copy(this.offset);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ color: 0xe6dccb, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(W / 2, 0, H / 2);
    floor.receiveShadow = true;
    this.root.add(floor);
    for (const o of compiled.obstacles) {
      if (o.kind === 'none') continue;
      const [x0, y0, x1, y1] = o.rect;
      const height = Math.min(o.height, o.kind === 'wall' || o.kind === 'leaf' || o.kind === 'stop' ? CUT : 1.25);
      const geo = new THREE.BoxGeometry(Math.max(0.01, x1 - x0), height, Math.max(0.01, y1 - y0));
      const kind = o.kind === 'wall' ? 'wall' : o.kind;
      const mat = new THREE.MeshStandardMaterial({ color: COLOURS[kind] ?? 0xcccccc, roughness: 0.8, transparent: kind === 'shower', opacity: kind === 'shower' ? 0.45 : 1 });
      const m = new THREE.Mesh(geo, mat);
      m.position.set((x0 + x1) / 2, height / 2, (y0 + y1) / 2);
      m.castShadow = kind !== 'shower';
      m.receiveShadow = true;
      m.userData = { id: o.id, base: mat.color.getHex() };
      this.root.add(m);
      if (!this.meshes.has(o.id)) this.meshes.set(o.id, []);
      this.meshes.get(o.id).push(m);
      if (kind === 'bed') {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(Math.min(0.5, (x1 - x0) * 0.3), 0.12, (y1 - y0) * 0.8), new THREE.MeshStandardMaterial({ color: 0xffffff }));
        const vertical = y1 - y0 > x1 - x0;
        if (vertical) pil.geometry = new THREE.BoxGeometry((x1 - x0) * 0.8, 0.12, 0.35);
        pil.position.set(vertical ? (x0 + x1) / 2 : x0 + 0.3, height + 0.06, vertical ? y0 + 0.25 : (y0 + y1) / 2);
        this.root.add(pil);
      }
    }
    this.floorOverlay = null;
    this.kick();
  }

  frame() {
    if (!this.home) return;
    const [W, H] = this.home.size;
    const d = Math.max(W, H);
    this.camera.position.set(d * 0.12, d * 1.05, d * 1.08);
    this.camera.lookAt(0, 0, 0);
    if (this.controls) {
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    }
  }

  /** Paints the floor: 1 reachable (green), 2 can turn round (blue). */
  setReach(map, nx, ny) {
    if (this.floorOverlay) {
      this.root.remove(this.floorOverlay);
      this.floorOverlay.material.map.dispose();
    }
    if (!map) { this.kick(); return; }
    const c = document.createElement('canvas');
    c.width = nx;
    c.height = ny;
    const g = c.getContext('2d');
    const img = g.createImageData(nx, ny);
    for (let k = 0; k < nx * ny; k++) {
      const v = map[k];
      if (!v) continue;
      const col = v === 2 ? [42, 99, 199, 120] : [35, 132, 90, 105];
      img.data.set(col, k * 4);
    }
    g.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    const [W, H] = this.home.size;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(W / 2, 0.004, H / 2);
    this.floorOverlay = plane;
    this.root.add(plane);
    this.kick();
  }

  /** Ghosts what the plan removes, and marks in red what blocks the chosen goal today. */
  setMarks({ removed = new Set(), blocked = new Set() } = {}) {
    for (const [id, list] of this.meshes) {
      for (const m of list) {
        const mat = m.material;
        mat.emissive?.setHex(0x000000);
        mat.color.setHex(m.userData.base);
        mat.transparent = id.endsWith('shower') || m.userData.base === COLOURS.shower;
        mat.opacity = mat.transparent ? 0.45 : 1;
        m.visible = true;
        if (removed.has(id)) {
          mat.transparent = true;
          mat.opacity = 0.18;
          mat.color.setHex(0xf2a541);
        } else if (blocked.has(id)) {
          mat.emissive.setHex(0x7a1d0d);
          mat.color.setHex(0xe0613f);
        }
        mat.needsUpdate = true;
      }
    }
    this.kick();
  }

  /** A wheelchair seen as a few simple shapes, pivot at its origin, facing +x. */
  setChair(spec) {
    if (this.chair) this.root.remove(this.chair);
    const g = new THREE.Group();
    const L = spec.length;
    const Wd = spec.width;
    const back = -spec.pivot;
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x24434a, metalness: 0.3, roughness: 0.45 });
    const seatMat = new THREE.MeshStandardMaterial({ color: 0xf2a541, roughness: 0.6 });
    const tyre = new THREE.MeshStandardMaterial({ color: 0x1d1f20, roughness: 0.9 });
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, Wd - 0.14), seatMat);
    seat.position.set(back + 0.3, 0.5, 0);
    const rest = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.48, Wd - 0.16), seatMat);
    rest.position.set(back + 0.06, 0.78, 0);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, Wd - 0.24), frameMat);
    foot.position.set(back + L - 0.1, 0.12, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.4, Wd - 0.24), frameMat);
    leg.position.set(back + L - 0.25, 0.32, 0);
    g.add(seat, rest, foot, leg);
    const big = 0.3;
    for (const s of [-1, 1]) {
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(big - 0.025, 0.025, 10, 32), tyre);
      wheel.position.set(0, big, s * (Wd / 2 - 0.03));
      g.add(wheel);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.04, 12), frameMat);
      hub.rotation.x = Math.PI / 2;
      hub.position.copy(wheel.position);
      g.add(hub);
      const caster = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.018, 8, 16), tyre);
      const cx = spec.pivot > L * 0.6 ? back + 0.12 : back + L - 0.32;
      caster.position.set(cx, 0.08, s * (Wd / 2 - 0.08));
      g.add(caster);
    }
    g.traverse((m) => { m.castShadow = true; });
    // The footprint the planner uses, as a faint outline on the floor.
    const fp = new THREE.Mesh(new THREE.PlaneGeometry(L + 2 * spec.margin, Wd + 2 * spec.margin), new THREE.MeshBasicMaterial({ color: 0x12343b, transparent: true, opacity: 0.14, depthWrite: false }));
    fp.rotation.x = -Math.PI / 2;
    fp.position.set(back + L / 2, 0.008, 0);
    g.add(fp);
    this.chair = g;
    this.chair.visible = false;
    this.root.add(g);
    this.kick();
  }

  place(p) {
    if (!this.chair || !p) return;
    this.chair.visible = true;
    this.chair.position.set(p.x, 0, p.y);
    this.chair.rotation.y = -p.a;
    this.kick();
  }

  /** Drives the chair along a route (an array of poses). */
  play(poses) {
    if (this.trail) this.root.remove(this.trail);
    this.trail = null;
    this.path = poses && poses.length ? poses : null;
    if (!this.path) {
      if (this.chair) this.chair.visible = false;
      this.kick();
      return;
    }
    const pts = this.path.map((p) => new THREE.Vector3(p.x, 0.012, p.y));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x12343b }));
    this.trail = line;
    this.root.add(line);
    this.t0 = performance.now();
    if (prefersReduced()) this.place(this.path[this.path.length - 1]);
    this.kick();
  }

  kick() {
    if (this.running) return;
    this.running = true;
    requestAnimationFrame((t) => this.tick(t));
  }

  tick(t) {
    let again = false;
    if (this.controls) again = this.controls.update() || again;
    if (this.path && !prefersReduced()) {
      // About 40 poses a second, then a pause at the goal, then round again.
      const n = this.path.length;
      const k = Math.max(0, (t - this.t0) / 25) % (n + 60);
      const i = Math.min(n - 1, Math.floor(k));
      const j = Math.min(n - 1, i + 1);
      const f = Math.min(1, k - i);
      const a = this.path[i];
      const b = this.path[j];
      let da = b.a - a.a;
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      this.place({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, a: a.a + da * f });
      again = true;
    }
    if (this.spin) {
      this.root.rotation.y = Math.sin(t / 9000) * 0.25;
      again = true;
    }
    this.renderer.render(this.scene, this.camera);
    this.running = false;
    if (again && document.visibilityState !== 'hidden') this.kick();
    else if (again) setTimeout(() => this.kick(), 500);
  }
}
