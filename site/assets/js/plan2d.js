// The floor plan from above: where the chair can reach, its route, the goals, and furniture you
// can drag to a new place.

const KIND = {
  wall: '#33464a', leaf: '#b4814f', stop: '#8c6b4a', step: '#9a7fb8', bed: '#e9dcc8', sofa: '#8fa4b8', table: '#c49a6c',
  chair: '#b08458', cupboard: '#d2c2a6', toilet: '#ffffff', basin: '#f3f3f1', bath: '#eef4f6', shower: '#bfe3ef', plant: '#86b479',
  bench: '#d9d2c6', appliance: '#cfd6da',
};
export const MOVABLE = new Set(['bed', 'sofa', 'table', 'chair', 'cupboard', 'plant']);

export class PlanView {
  constructor(canvas, { onMove } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onMove = onMove;
    this.reach = null;
    this.route = null;
    this.marks = { removed: new Set(), blocked: new Set(), goal: null };
    this.drag = null;
    new ResizeObserver(() => this.draw()).observe(canvas);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', () => { this.drag = null; this.draw(); });
  }

  set(home, compiled) {
    this.home = home;
    this.compiled = compiled;
    this.draw();
  }

  setReach(map, nx, ny) {
    if (!map) { this.reach = null; this.draw(); return; }
    const c = document.createElement('canvas');
    c.width = nx;
    c.height = ny;
    const g = c.getContext('2d');
    const img = g.createImageData(nx, ny);
    for (let k = 0; k < nx * ny; k++) {
      if (map[k] === 1) img.data.set([35, 132, 90, 90], k * 4);
      else if (map[k] === 2) img.data.set([42, 99, 199, 110], k * 4);
    }
    g.putImageData(img, 0, 0);
    this.reach = c;
    this.draw();
  }

  setRoute(poses, chair) {
    this.route = poses;
    this.chair = chair;
    this.draw();
  }

  setMarks(m) {
    this.marks = { removed: new Set(), blocked: new Set(), goal: null, ...m };
    this.draw();
  }

  scale() {
    const w = this.canvas.clientWidth || 600;
    return w / this.home.size[0];
  }

  draw() {
    if (!this.home) return;
    const [W, H] = this.home.size;
    const cssW = this.canvas.clientWidth || 600;
    const s = cssW / W;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssH = Math.round(H * s);
    if (this.canvas.width !== Math.round(cssW * dpr) || this.canvas.height !== Math.round(cssH * dpr)) {
      this.canvas.width = Math.round(cssW * dpr);
      this.canvas.height = Math.round(cssH * dpr);
      this.canvas.style.height = `${cssH}px`;
    }
    const g = this.ctx;
    g.setTransform(dpr * s, 0, 0, dpr * s, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#efe7da';
    g.fillRect(0, 0, W, H);
    if (this.reach) {
      g.imageSmoothingEnabled = false;
      g.drawImage(this.reach, 0, 0, W, H);
    }
    const px = 1 / s;
    for (const goal of this.compiled.goals) {
      const [x0, y0, x1, y1] = goal.rect;
      const on = this.marks.goal === goal.id;
      g.setLineDash(on ? [] : [6 * px, 5 * px]);
      g.lineWidth = (on ? 2.5 : 1.2) * px;
      g.strokeStyle = on ? '#12343b' : 'rgba(18,52,59,0.45)';
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }
    g.setLineDash([]);
    for (const o of this.compiled.obstacles) {
      if (o.kind === 'none') continue;
      const [x0, y0, x1, y1] = o.rect;
      const removed = this.marks.removed.has(o.id);
      const blocked = this.marks.blocked.has(o.id);
      g.globalAlpha = removed ? 0.35 : 1;
      g.fillStyle = blocked ? '#e0613f' : removed ? '#f2a541' : KIND[o.kind] ?? '#ccc';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      if (o.kind !== 'wall') {
        g.lineWidth = 1 * px;
        g.strokeStyle = blocked ? '#8f2c19' : 'rgba(18,38,43,0.45)';
        g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      }
      if (removed) {
        g.globalAlpha = 0.9;
        g.strokeStyle = '#9a6a12';
        g.lineWidth = 1.5 * px;
        g.beginPath();
        g.moveTo(x0, y0); g.lineTo(x1, y1); g.moveTo(x1, y0); g.lineTo(x0, y1);
        g.stroke();
      }
      g.globalAlpha = 1;
    }
    if (this.route && this.route.length > 1) {
      g.strokeStyle = '#12343b';
      g.lineWidth = 2.5 * px;
      g.lineJoin = 'round';
      g.beginPath();
      this.route.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.stroke();
      if (this.chair) {
        const p = this.route[this.route.length - 1];
        const c = this.chair;
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.a);
        g.fillStyle = 'rgba(242,165,65,0.85)';
        g.strokeStyle = '#12343b';
        g.lineWidth = 1.5 * px;
        const x = -c.pivot - c.margin;
        const y = -c.width / 2 - c.margin;
        g.fillRect(x, y, c.length + 2 * c.margin, c.width + 2 * c.margin);
        g.strokeRect(x, y, c.length + 2 * c.margin, c.width + 2 * c.margin);
        g.beginPath();
        g.arc(0, 0, 3 * px, 0, Math.PI * 2);
        g.fillStyle = '#12343b';
        g.fill();
        g.beginPath();
        g.moveTo(c.length - c.pivot - 0.12, -0.08); g.lineTo(c.length - c.pivot - 0.02, 0); g.lineTo(c.length - c.pivot - 0.12, 0.08);
        g.stroke();
        g.restore();
      }
    }
    if (this.drag) {
      const [x0, y0, x1, y1] = this.drag.rect;
      g.setLineDash([4 * px, 3 * px]);
      g.strokeStyle = '#12343b';
      g.lineWidth = 2 * px;
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      g.setLineDash([]);
    }
  }

  at(e) {
    const r = this.canvas.getBoundingClientRect();
    const s = r.width / this.home.size[0];
    return [(e.clientX - r.left) / s, (e.clientY - r.top) / s];
  }

  down(e) {
    if (!this.home || !this.onMove) return;
    const [x, y] = this.at(e);
    const f = [...this.home.furniture].reverse().find((it) => MOVABLE.has(it.kind) && x >= it.rect[0] && x <= it.rect[2] && y >= it.rect[1] && y <= it.rect[3]);
    if (!f) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { id: f.id, start: [x, y], orig: f.rect.slice(), rect: f.rect.slice() };
    e.preventDefault();
  }

  move(e) {
    if (!this.drag) {
      if (this.home && this.onMove) {
        const [x, y] = this.at(e);
        const over = this.home.furniture.some((it) => MOVABLE.has(it.kind) && x >= it.rect[0] && x <= it.rect[2] && y >= it.rect[1] && y <= it.rect[3]);
        this.canvas.style.cursor = over ? 'grab' : 'default';
      }
      return;
    }
    const [x, y] = this.at(e);
    const [W, H] = this.home.size;
    const o = this.drag.orig;
    const dx = Math.max(-o[0], Math.min(W - o[2], Math.round((x - this.drag.start[0]) * 20) / 20));
    const dy = Math.max(-o[1], Math.min(H - o[3], Math.round((y - this.drag.start[1]) * 20) / 20));
    this.drag.rect = [o[0] + dx, o[1] + dy, o[2] + dx, o[3] + dy];
    this.draw();
  }

  up() {
    if (!this.drag) return;
    const d = this.drag;
    this.drag = null;
    if (d.rect.some((v, k) => v !== d.orig[k])) this.onMove(d.id, d.rect);
    else this.draw();
  }
}
