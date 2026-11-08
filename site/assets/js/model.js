// Turnspace's home model: checks a home description, turns walls, doors, steps and furniture into
// obstacles and the modifications that remove them, and writes the numbers the core reads.
// Used by the page, the worker and the tests (no DOM here).
//
// Plan coordinates are metres, x to the right and y down the page. Headings are angles in that
// frame: 0 faces right (east), 90 faces down the page (south).

export const LIMITS = { width: 10, height: 8, walls: 120, doors: 16, furniture: 60, steps: 8, goals: 12, text: 60 };

/** Typical chairs (seen from above, footplates included). The pivot is the point it turns about. */
export const CHAIRS = {
  manual: { name: 'Manual wheelchair', length: 1.05, width: 0.66, pivot: 0.3, margin: 0.03, note: 'Turns about the middle of its rear wheels; hands need room beside the wheels.' },
  mid: { name: 'Power chair, mid-wheel drive', length: 1.05, width: 0.63, pivot: 0.52, margin: 0.02, note: 'Turns about its middle: the tightest turning circle.' },
  rear: { name: 'Power chair, rear-wheel drive', length: 1.15, width: 0.66, pivot: 0.32, margin: 0.02, note: 'Turns about its rear wheels: the front swings wide.' },
  front: { name: 'Power chair, front-wheel drive', length: 1.1, width: 0.64, pivot: 0.78, margin: 0.02, note: 'Turns about its front wheels: the back swings wide.' },
};

/** Typical Australian prices (AUD, installed), for comparing options, not quotes. */
export const DOOR_MODS = {
  swingclear: { label: 'Fit swing-clear hinges to the', cost: 180, gain: 'about 40 mm' },
  remove: { label: 'Take off the', cost: 90, gain: 'about 50 mm, but no door' },
  widen: { label: 'Widen to a 920 mm door: the', cost: 2400, gain: 'new frame and door' },
  cavity: { label: 'Fit a cavity sliding door in place of the', cost: 3200, gain: 'about 50 mm, door slides into the wall' },
};

const LEAF_T = 0.04; // door leaf thickness
const STOP = 0.012; // door stop
const WIDE = 0.92; // widening fits a 920 mm door

class HomeError extends Error {}
const fail = (msg) => { throw new HomeError(msg); };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function num(v, lo, hi, what) {
  if (!isNum(v) || v < lo || v > hi) fail(`${what} must be a number from ${lo} to ${hi}`);
  return v;
}
function text(v, what) {
  if (typeof v !== 'string' || v.length < 1 || v.length > LIMITS.text) fail(`${what} must be text of 1 to ${LIMITS.text} characters`);
  if (/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩<>]/.test(v)) fail(`${what} contains characters that aren't allowed`);
  return v;
}
function id(v, what) {
  if (typeof v !== 'string' || !/^[a-z][a-z0-9-]{0,23}$/.test(v)) fail(`${what} must be a short id (a-z, 0-9, -)`);
  return v;
}
function list(v, max, what) {
  if (!Array.isArray(v) || v.length > max) fail(`${what} must be a list of at most ${max}`);
  return v;
}
function obj(v, keys, what) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) fail(`${what} must be an object`);
  for (const k of Object.keys(v)) if (!keys.includes(k)) fail(`${what} has an unknown field "${k}"`);
  return v;
}
function point(v, size, what) {
  if (!Array.isArray(v) || v.length !== 2) fail(`${what} must be [x, y]`);
  return [num(v[0], 0, size[0], `${what} x`), num(v[1], 0, size[1], `${what} y`)];
}
function rect(v, size, what) {
  if (!Array.isArray(v) || v.length !== 4) fail(`${what} must be [x0, y0, x1, y1]`);
  const r = [num(v[0], 0, size[0], what), num(v[1], 0, size[1], what), num(v[2], 0, size[0], what), num(v[3], 0, size[1], what)];
  if (r[2] - r[0] < 0.02 || r[3] - r[1] < 0.02) fail(`${what} must have x1 > x0 and y1 > y0`);
  return r;
}

/**
 * Checks a home description and returns a clean copy (only known fields, numbers in range).
 * Throws a HomeError with a short message for anything wrong. Never echoes the input.
 */
export function checkHome(h) {
  obj(h, ['name', 'summary', 'size', 'start', 'walls', 'doors', 'steps', 'furniture', 'goals'], 'The home');
  const name = text(h.name, 'The name');
  const summary = h.summary === undefined ? '' : (typeof h.summary === 'string' && h.summary.length <= 300 && !/[<>\u0000-\u001f]/.test(h.summary) ? h.summary : fail('The summary must be plain text of at most 300 characters'));
  if (!Array.isArray(h.size) || h.size.length !== 2) fail('size must be [width, height]');
  const size = [num(h.size[0], 2, LIMITS.width, 'The width'), num(h.size[1], 2, LIMITS.height, 'The height')];
  obj(h.start, ['at', 'heading', 'name'], 'start');
  const start = { at: point(h.start.at, size, 'start'), heading: num(h.start.heading, -360, 360, 'start heading'), name: text(h.start.name, 'start name') };

  const walls = list(h.walls, LIMITS.walls, 'walls').map((w, k) => {
    obj(w, ['from', 'to', 'thick'], `wall ${k + 1}`);
    const a = point(w.from, size, `wall ${k + 1}`);
    const b = point(w.to, size, `wall ${k + 1}`);
    if (a[0] !== b[0] && a[1] !== b[1]) fail(`wall ${k + 1} must run straight across or down the plan`);
    if (a[0] === b[0] && a[1] === b[1]) fail(`wall ${k + 1} has no length`);
    return { from: a, to: b, thick: num(w.thick, 0.05, 0.4, `wall ${k + 1} thickness`) };
  });

  const ids = new Set();
  const unique = (v, what) => { if (ids.has(v)) fail(`${what}: the id is used twice`); ids.add(v); return v; };
  const doors = list(h.doors ?? [], LIMITS.doors, 'doors').map((d, k) => {
    const what = `door ${k + 1}`;
    obj(d, ['id', 'name', 'at', 'leaf', 'hinge', 'swing', 'mods'], what);
    const mods = list(d.mods ?? [], 4, `${what} mods`);
    for (const m of mods) if (!(m in DOOR_MODS)) fail(`${what}: unknown modification`);
    if (d.hinge !== -1 && d.hinge !== 1) fail(`${what}: hinge must be -1 or 1`);
    if (d.swing !== -1 && d.swing !== 1) fail(`${what}: swing must be -1 or 1`);
    return { id: unique(id(d.id, what), what), name: text(d.name, `${what} name`), at: point(d.at, size, what), leaf: num(d.leaf, 0.5, 1.2, `${what} leaf width`), hinge: d.hinge, swing: d.swing, mods: [...new Set(mods)] };
  });
  const steps = list(h.steps ?? [], LIMITS.steps, 'steps').map((s, k) => {
    const what = `step ${k + 1}`;
    obj(s, ['id', 'name', 'rect', 'height', 'fix', 'cost'], what);
    return { id: unique(id(s.id, what), what), name: text(s.name, `${what} name`), rect: rect(s.rect, size, what), height: num(s.height, 0.005, 0.5, `${what} height`), fix: text(s.fix, `${what} fix`), cost: num(s.cost, 0, 100000, `${what} cost`) };
  });
  const furniture = list(h.furniture ?? [], LIMITS.furniture, 'furniture').map((f, k) => {
    const what = `furniture ${k + 1}`;
    obj(f, ['id', 'name', 'rect', 'height', 'kind', 'fix', 'cost'], what);
    const kinds = ['bed', 'sofa', 'table', 'chair', 'bench', 'cupboard', 'toilet', 'basin', 'bath', 'shower', 'plant', 'appliance'];
    if (!kinds.includes(f.kind)) fail(`${what}: unknown kind`);
    const out = { id: unique(id(f.id, what), what), name: text(f.name, `${what} name`), rect: rect(f.rect, size, what), height: num(f.height, 0.02, 2.4, `${what} height`), kind: f.kind };
    if (f.fix !== undefined) {
      out.fix = text(f.fix, `${what} fix`);
      out.cost = num(f.cost, 0, 100000, `${what} cost`);
    }
    return out;
  });
  ids.clear(); // goals have their own ids
  const goals = list(h.goals, LIMITS.goals, 'goals').map((g, k) => {
    const what = `goal ${k + 1}`;
    obj(g, ['id', 'name', 'kind', 'rect', 'facing'], what);
    if (g.kind !== 'reach' && g.kind !== 'turn') fail(`${what}: kind must be reach or turn`);
    let facing = 'any';
    if (g.kind === 'reach' && g.facing !== undefined && g.facing !== 'any') {
      facing = list(g.facing, 4, `${what} facing`).map((a) => num(a, -360, 360, `${what} facing`));
      if (facing.length === 0) fail(`${what}: facing needs at least one angle`);
    }
    return { id: unique(id(g.id, what), what), name: text(g.name, `${what} name`), kind: g.kind, rect: rect(g.rect, size, what), facing };
  });
  if (goals.length === 0) fail('A home needs at least one goal');
  return { name, summary, size, start, walls, doors, steps, furniture, goals };
}

/** Bit h set if lattice heading h is within `tol` degrees of one of the angles. */
export const LATTICE = [[1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1], [-1, 0], [-2, -1], [-1, -1], [-1, -2], [0, -1], [1, -2], [1, -1], [2, -1]];
export function headingMask(facing, tol = 30) {
  if (facing === 'any') return 0xffff;
  let m = 0;
  LATTICE.forEach(([dx, dy], h) => {
    const a = (Math.atan2(dy, dx) * 180) / Math.PI;
    for (const f of facing) {
      const d = Math.abs((((a - f) % 360) + 540) % 360 - 180);
      if (d <= tol + 1e-9) m |= 1 << h;
    }
  });
  return m;
}

/** Nearest lattice heading to an angle in degrees. */
export function nearestHeading(deg) {
  let best = 0;
  let bd = Infinity;
  LATTICE.forEach(([dx, dy], h) => {
    const d = Math.abs((((Math.atan2(dy, dx) * 180) / Math.PI - deg) % 360 + 540) % 360 - 180);
    if (d < bd) { bd = d; best = h; }
  });
  return best;
}

const box = (x0, y0, x1, y1) => [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];

/** Splits a wall into rectangles, leaving out the given intervals along it. */
function wallPieces(w, cuts) {
  const horiz = w.from[1] === w.to[1];
  const lo = Math.min(horiz ? w.from[0] : w.from[1], horiz ? w.to[0] : w.to[1]);
  const hi = Math.max(horiz ? w.from[0] : w.from[1], horiz ? w.to[0] : w.to[1]);
  const c = horiz ? w.from[1] : w.from[0];
  let spans = [[lo - w.thick / 2, hi + w.thick / 2]];
  for (const [a, b] of cuts) {
    spans = spans.flatMap(([s, e]) => (b <= s || a >= e ? [[s, e]] : [[s, a], [b, e]].filter(([p, q]) => q - p > 1e-6)));
  }
  return spans.map(([s, e]) => (horiz ? [s, c - w.thick / 2, e, c + w.thick / 2] : [c - w.thick / 2, s, c + w.thick / 2, e]));
}

/** The wall a door sits in: the one whose centre line passes through the door's centre. */
function doorWall(walls, d) {
  for (const w of walls) {
    const horiz = w.from[1] === w.to[1];
    const [ax, ay] = w.from;
    const [bx, by] = w.to;
    if (horiz && Math.abs(d.at[1] - ay) < 1e-6 && d.at[0] > Math.min(ax, bx) && d.at[0] < Math.max(ax, bx)) return w;
    if (!horiz && Math.abs(d.at[0] - ax) < 1e-6 && d.at[1] > Math.min(ay, by) && d.at[1] < Math.max(ay, by)) return w;
  }
  return null;
}

/**
 * Turns a checked home into obstacles and modifications for one chair.
 * `disabled` is a set of modification ids the user has ruled out.
 * Returns { obstacles, mods, goals, numbers } (numbers is what the core reads).
 */
export function compile(home, chair, disabled = new Set()) {
  const obstacles = []; // { id, name, kind, rect, height, removable: [mod ids] }
  const mods = []; // { id, name, cost, removes: [obstacle ids], note }
  const cuts = new Map();
  const addMod = (m) => { if (!disabled.has(m.id)) mods.push(m); };

  for (const d of home.doors) {
    const w = doorWall(home.walls, d);
    if (!w) fail(`The ${d.name} isn't on a wall`);
    const horiz = w.from[1] === w.to[1];
    const along = horiz ? d.at[0] : d.at[1];
    const across = horiz ? d.at[1] : d.at[0];
    const open = d.leaf + 0.01;
    const a = along - open / 2;
    const b = along + open / 2;
    const hingeAt = d.hinge < 0 ? a : b;
    const latchAt = d.hinge < 0 ? b : a;
    const dir = d.hinge < 0 ? 1 : -1; // from the hinge into the opening
    const face = across + d.swing * (w.thick / 2);
    const far = face + d.swing * d.leaf;
    const mk = (s0, s1, t0, t1) => (horiz ? box(s0, t0, s1, t1) : box(t0, s0, t1, s1));
    // Widening to a 920 mm door moves the latch jamb along: the stop and this much wall go.
    const STUB = Math.max(0.02, WIDE - d.leaf - STOP);
    const cut = d.hinge < 0 ? [a, b + STUB] : [a - STUB, b];
    if (!cuts.has(w)) cuts.set(w, []);
    cuts.get(w).push(cut);
    const wallBand = [across - w.thick / 2, across + w.thick / 2];
    const latchHigh = latchAt === b; // the latch is at the high end of the opening
    const leaf = { id: `${d.id}-leaf`, name: `${d.name} (open leaf)`, kind: 'leaf', rect: mk(hingeAt, hingeAt + dir * LEAF_T, face, far), height: 2.04, removable: [] };
    const stop = { id: `${d.id}-stop`, name: `${d.name} (door stop)`, kind: 'stop', rect: latchHigh ? mk(b - STOP, b, ...wallBand) : mk(a, a + STOP, ...wallBand), height: 2.04, removable: [] };
    const stub = { id: `${d.id}-stub`, name: `${d.name} (wall beside the frame)`, kind: 'wall', rect: latchHigh ? mk(b, b + STUB, ...wallBand) : mk(a - STUB, a, ...wallBand), height: 2.4, removable: [] };
    // Swing-clear hinges move the open leaf about 40 mm back behind the hinge jamb, beside the
    // wall; that new spot isn't modelled as taken (a small optimism, against the wall).
    obstacles.push(leaf, stop, stub);
    const removes = { swingclear: [leaf.id], remove: [leaf.id, stop.id], widen: [stop.id, stub.id], cavity: [leaf.id, stop.id] };
    for (const m of d.mods.filter((x) => x !== 'widen' || d.leaf < WIDE - 0.02)) {
      const dm = DOOR_MODS[m];
      addMod({ id: `${d.id}:${m}`, name: `${dm.label} ${d.name.toLowerCase()}`, cost: dm.cost, removes: removes[m], note: dm.gain, door: d.id });
    }
  }
  for (const w of home.walls) {
    for (const r of wallPieces(w, cuts.get(w) ?? [])) obstacles.push({ id: 'wall', name: 'Wall', kind: 'wall', rect: r, height: 2.4, removable: [] });
  }
  for (const s of home.steps) {
    obstacles.push({ id: s.id, name: s.name, kind: 'step', rect: s.rect, height: s.height, removable: [] });
    addMod({ id: `${s.id}:ramp`, name: s.fix, cost: s.cost, removes: [s.id], note: `${Math.round(s.height * 1000)} mm step` });
  }
  for (const f of home.furniture) {
    obstacles.push({ id: f.id, name: f.name, kind: f.kind, rect: f.rect, height: f.height, removable: [] });
    if (f.fix) addMod({ id: `${f.id}:fix`, name: f.fix, cost: f.cost, removes: [f.id], note: '' });
  }

  // Bits only for obstacles some allowed modification removes.
  const byId = new Map(obstacles.map((o) => [o.id, o]));
  let next = 0;
  for (const m of mods) {
    for (const oid of m.removes) {
      const o = byId.get(oid);
      if (o.bit === undefined) {
        if (next >= 31) fail('Too many things to change at once (at most 31): rule some changes out');
        o.bit = next++;
      }
      o.removable.push(m.id);
    }
  }
  if (mods.length > 32) fail('Too many changes allowed at once (at most 32): rule some out');
  for (const m of mods) m.mask = m.removes.reduce((acc, oid) => (acc | (1 << byId.get(oid).bit)) >>> 0, 0);

  const goals = home.goals.map((g) => ({ ...g, mask: g.kind === 'turn' ? 0 : headingMask(g.facing) }));
  const numbers = [1, home.size[0], home.size[1], chair.length, chair.width, chair.pivot, chair.margin,
    home.start.at[0], home.start.at[1], nearestHeading(home.start.heading), obstacles.length];
  for (const o of obstacles) {
    const [x0, y0, x1, y1] = o.rect;
    numbers.push(o.bit === undefined ? -1 : o.bit, x0, y0, x1, y0, x1, y1, x0, y1);
  }
  numbers.push(mods.length);
  for (const m of mods) numbers.push(m.cost, m.mask);
  numbers.push(goals.length);
  for (const g of goals) numbers.push(g.kind === 'turn' ? 1 : 0, ...g.rect, g.mask);
  return { obstacles, mods, goals, numbers };
}

/** Reads the core's output buffer after `analyse`. */
export function decode(out, compiled) {
  const has = (mask, k) => Math.floor(mask / 2 ** k) % 2 === 1;
  const modsOf = (mask) => compiled.mods.filter((_, k) => has(mask, k));
  const obstaclesOf = (mask) => compiled.obstacles.filter((o) => o.bit !== undefined && has(mask, o.bit));
  let p = 0;
  const ng = out[p++];
  const regions = out[p++];
  const labels = out[p++];
  const cost = out[p++];
  const planMods = out[p++];
  const exact = out[p++] === 1;
  const goals = [];
  for (let g = 0; g < ng; g++) {
    const now = out[p++] === 1;
    const possible = out[p++] === 1;
    const n = out[p++];
    const options = [];
    for (let k = 0; k < n; k++) {
      const c = out[p++];
      const m = out[p++];
      const o = out[p++];
      options.push({ cost: c, modMask: m, mods: modsOf(m), blocks: obstaclesOf(o) });
    }
    goals.push({ ...compiled.goals[g], now, possible, options });
  }
  return { goals, plan: cost < 0 ? null : { cost, modMask: planMods, mods: modsOf(planMods), exact }, regions, labels };
}

export { HomeError };
