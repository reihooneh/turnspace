// The explainer: a hallway with a side door, the configuration space, and a chart of the
// narrowest door each chair can turn into.
import { CHAIRS } from './model.js';
import { Engine, toPoses } from './engine.js';

const $ = (id) => document.getElementById(id);
const engine = new Engine();
const H = 4.0; // world height
const DOOR_Y = 1.4;

// Requests to the worker run one after another, so a chart search never swaps the world out
// from under the picture being drawn.
let chain = Promise.resolve();
const lock = (fn) => (chain = chain.then(fn, fn));

/** The hall-and-door world as the core's numbers, with its walls for drawing. */
function world(chair, hall, door) {
  const W = 1.9 + hall;
  const walls = [
    [1.5, 0, 1.6, DOOR_Y - door / 2],
    [1.5, DOOR_Y + door / 2, 1.6, H],
    [1.6 + hall, 0, 1.7 + hall, H],
    [1.5, 0, 1.7 + hall, 0.1],
  ];
  const n = [1, W, H, chair.length, chair.width, chair.pivot, chair.margin, 1.6 + hall / 2, 3.0, 12, walls.length];
  for (const [x0, y0, x1, y1] of walls) n.push(-1, x0, y0, x1, y0, x1, y1, x0, y1);
  n.push(0, 1, 0, 0.05, 0.3, 1.2, 3.7, 0xffff);
  return { numbers: n, walls, W };
}

async function feasible(chair, hall, door) {
  const r = await engine.analyseNumbers(world(chair, hall, door).numbers);
  return r.out[6] === 1;
}

// ---------- The sandbox ----------
const state = { chair: 'manual', hall: 1.0, door: 0.77, layer: 4 };
for (const [k, c] of Object.entries(CHAIRS)) $('t-chair').append(new Option(c.name, k));

function sizeCanvas(c, W) {
  // As wide as the box allows, but no taller than 520 px: the world is taller than it is wide.
  const boxW = c.parentElement.clientWidth - 28 || 500;
  const s = Math.min(boxW / W, 520 / H);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  c.width = Math.round(W * s * dpr);
  c.height = Math.round(H * s * dpr);
  c.style.width = `${Math.round(W * s)}px`;
  c.style.height = `${Math.round(H * s)}px`;
  const g = c.getContext('2d');
  g.setTransform(dpr * s, 0, 0, dpr * s, 0, 0);
  return { g, px: 1 / s };
}

function drawWorld(w, reach, route, chair) {
  const { g, px } = sizeCanvas($('t-world'), w.W);
  g.fillStyle = '#efe7da';
  g.fillRect(0, 0, w.W, H);
  g.fillStyle = '#e4dccb';
  g.fillRect(0, 0, 1.5, H);
  if (reach) {
    const c = document.createElement('canvas');
    c.width = reach.nx;
    c.height = reach.ny;
    const cg = c.getContext('2d');
    const img = cg.createImageData(reach.nx, reach.ny);
    reach.map.forEach((v, k) => { if (v) img.data.set(v === 2 ? [42, 99, 199, 110] : [35, 132, 90, 95], k * 4); });
    cg.putImageData(img, 0, 0);
    g.imageSmoothingEnabled = false;
    g.drawImage(c, 0, 0, w.W, H);
  }
  g.fillStyle = '#33464a';
  for (const [x0, y0, x1, y1] of w.walls) g.fillRect(x0, y0, x1 - x0, y1 - y0);
  if (route.length > 1) {
    g.strokeStyle = '#12343b';
    g.lineWidth = 2.5 * px;
    g.beginPath();
    route.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.stroke();
  }
  const poses = route.length ? [route[0], route[Math.floor(route.length * 0.55)], route[route.length - 1]] : [];
  poses.forEach((p, k) => {
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.a);
    g.globalAlpha = k === poses.length - 1 ? 0.9 : 0.35;
    g.fillStyle = '#f2a541';
    g.strokeStyle = '#12343b';
    g.lineWidth = 1.5 * px;
    const x = -chair.pivot - chair.margin;
    const y = -chair.width / 2 - chair.margin;
    g.fillRect(x, y, chair.length + 2 * chair.margin, chair.width + 2 * chair.margin);
    g.strokeRect(x, y, chair.length + 2 * chair.margin, chair.width + 2 * chair.margin);
    g.restore();
  });
}

function drawSlice(w, slice) {
  const { g } = sizeCanvas($('t-slice'), w.W);
  const c = document.createElement('canvas');
  c.width = slice.nx;
  c.height = slice.ny;
  const cg = c.getContext('2d');
  const img = cg.createImageData(slice.nx, slice.ny);
  slice.map.forEach((v, k) => img.data.set(v === 0 ? [247, 244, 238, 255] : [61, 82, 87, 255], k * 4));
  cg.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = false;
  g.drawImage(c, 0, 0, w.W, H);
  g.strokeStyle = '#f2a541';
  g.lineWidth = 0.02;
  for (const [x0, y0, x1, y1] of w.walls) g.strokeRect(x0, y0, x1 - x0, y1 - y0);
}

const LATTICE = [[1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1], [-1, 0], [-2, -1], [-1, -1], [-1, -2], [0, -1], [1, -2], [1, -1], [2, -1]];
const deg = (h) => ((Math.atan2(LATTICE[h][1], LATTICE[h][0]) * 180) / Math.PI + 360) % 360;
const compass = (d) => ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'][Math.round(d / 45) % 8];

function labels() {
  $('t-hall-v').textContent = `${Math.round(state.hall * 1000)} mm`;
  $('t-door-v').textContent = `${Math.round(state.door * 1000)} mm`;
  const l = state.layer;
  $('t-heading-v').textContent = l < 16 ? `${Math.round(deg(l))}°, facing ${compass(deg(l))} (on the page)` : `turning from ${Math.round(deg(l - 16))}° to ${Math.round(deg((l - 15) % 16)) || 360}°`;
}

let pending = 0;
function update() {
  labels();
  const token = ++pending;
  lock(async () => {
    if (token !== pending) return;
    const chair = CHAIRS[state.chair];
    const w = world(chair, state.hall, state.door);
    const r = await engine.analyseNumbers(w.numbers);
    const ok = r.out[6] === 1;
    const reach = await engine.reach(0);
    const route = ok ? toPoses((await engine.call({ type: 'route', mods: 0, goal: 0 })).poses) : [];
    const slice = await engine.slice(state.layer);
    drawWorld(w, reach, route, chair);
    drawSlice(w, slice);
    $('t-verdict').textContent = ok ? 'It makes the turn' : "It can't make the turn";
    $('t-verdict').className = `verdict ${ok ? 'yes' : 'no'}`;
    const turnD = 2 * Math.hypot(Math.max(chair.pivot, chair.length - chair.pivot) + chair.margin, chair.width / 2 + chair.margin);
    $('t-why').textContent = ok
      ? `With a ${Math.round(state.hall * 1000)} mm hall, the chair gets into the room with a ${Math.round(state.door * 1000)} mm opening. Its full turning circle is ${Math.round(turnD * 1000)} mm across, so it can't spin on the spot here: the route uses the doorway's extra room.`
      : `Its footprint is ${Math.round((chair.width + 2 * chair.margin) * 1000)} mm wide with room for hands, and its turning circle is ${Math.round(turnD * 1000)} mm across. Try a wider hall or opening, or a chair that turns about its middle.`;
    document.body.dataset.ready = '1';
  });
}

$('t-chair').addEventListener('change', () => { state.chair = $('t-chair').value; update(); });
$('t-hall').addEventListener('input', () => { state.hall = Number($('t-hall').value); update(); });
$('t-door').addEventListener('input', () => { state.door = Number($('t-door').value); update(); });
$('t-heading').addEventListener('input', () => { state.layer = Number($('t-heading').value); update(); });
window.addEventListener('resize', () => update());
update();

// ---------- The chart ----------
const HALLS = [0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5];
const COLOURS = { manual: '#c8432a', mid: '#23845a', rear: '#2a63c7', front: '#9a6a12' };
const DASH = { manual: '', mid: '6 4', rear: '2 4', front: '10 4 2 4' };
const box = { x0: 70, x1: 700, y0: 20, y1: 320 };
const sx = (v) => box.x0 + ((v - 0.9) / 0.6) * (box.x1 - box.x0);
const sy = (v) => box.y1 - ((v - 0.6) / 0.6) * (box.y1 - box.y0);
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
};

function axes() {
  const svg = $('t-chart');
  for (let v = 0.6; v <= 1.2001; v += 0.1) {
    svg.append(svgEl('line', { x1: box.x0, x2: box.x1, y1: sy(v), y2: sy(v), stroke: '#ddd4c6' }));
    svg.append(svgEl('text', { x: box.x0 - 10, y: sy(v) + 5, 'text-anchor': 'end', 'font-size': 14, fill: '#3d5257' }, `${Math.round(v * 1000)}`));
  }
  for (const v of HALLS) {
    svg.append(svgEl('line', { x1: sx(v), x2: sx(v), y1: box.y1, y2: box.y1 + 6, stroke: '#3d5257' }));
    svg.append(svgEl('text', { x: sx(v), y: box.y1 + 24, 'text-anchor': 'middle', 'font-size': 14, fill: '#3d5257' }, `${Math.round(v * 1000)}`));
  }
  svg.append(svgEl('text', { x: (box.x0 + box.x1) / 2, y: 370, 'text-anchor': 'middle', 'font-size': 15, fill: '#12262b' }, 'Hall width (mm)'));
  svg.append(svgEl('text', { x: 18, y: (box.y0 + box.y1) / 2, 'text-anchor': 'middle', 'font-size': 15, fill: '#12262b', transform: `rotate(-90 18 ${(box.y0 + box.y1) / 2})` }, 'Narrowest opening (mm)'));
}

function legend() {
  const ul = $('t-legend');
  for (const [k, c] of Object.entries(CHAIRS)) {
    const li = document.createElement('li');
    const sw = document.createElementNS(NS, 'svg');
    sw.setAttribute('viewBox', '0 0 28 10');
    sw.setAttribute('width', '28');
    sw.setAttribute('height', '10');
    sw.setAttribute('aria-hidden', 'true');
    sw.append(svgEl('line', { x1: 0, x2: 28, y1: 5, y2: 5, stroke: COLOURS[k], 'stroke-width': 3, 'stroke-dasharray': DASH[k] }));
    li.append(sw, document.createTextNode(` ${c.name}`));
    ul.append(li);
  }
}

async function narrowest(chair, hall) {
  if (!(await lock(() => feasible(chair, hall, 1.2)))) return null;
  let lo = 0.55;
  let hi = 1.2;
  while (hi - lo > 0.01) {
    const mid = (lo + hi) / 2;
    if (await lock(() => feasible(chair, hall, mid))) hi = mid;
    else lo = mid;
  }
  return hi;
}

async function chart() {
  axes();
  legend();
  const svg = $('t-chart');
  const missing = [];
  for (const [k, chair] of Object.entries(CHAIRS)) {
    const pts = [];
    for (const hall of HALLS) {
      const d = await narrowest(chair, hall);
      if (d === null) { missing.push(`${chair.name} at ${Math.round(hall * 1000)} mm`); continue; }
      pts.push([hall, d]);
      svg.append(svgEl('circle', { cx: sx(hall), cy: sy(d), r: 4, fill: COLOURS[k] }));
    }
    if (pts.length > 1) {
      svg.append(svgEl('polyline', { points: pts.map(([h, d]) => `${sx(h)},${sy(d)}`).join(' '), fill: 'none', stroke: COLOURS[k], 'stroke-width': 3, 'stroke-dasharray': DASH[k] }));
    }
  }
  $('t-chart-note').textContent = missing.length ? `No opening up to 1200 mm works for: ${missing.join('; ')}.` : 'Every chair makes the turn at every hall width with a wide enough opening.';
  document.body.dataset.chart = 'done';
}
chart();
