// The checker page.
import { CHAIRS, checkHome, compile, HomeError } from './model.js';
import { Engine, loadHome, money } from './engine.js';
import { Scene } from './scene3d.js';
import { PlanView, MOVABLE } from './plan2d.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('data-') || k.startsWith('aria-')) e.setAttribute(k, v);
    else e[k] = v;
  }
  e.append(...kids);
  return e;
};

const engine = new Engine();
const scene = new Scene($('c3d'));
const plan2d = new PlanView($('c2d'), { onMove: (id, rect) => moveFurniture(id, rect) });

const state = {
  homes: {},
  key: 'cottage',
  home: null,
  chair: { ...CHAIRS.manual },
  chairKey: 'manual',
  disabled: new Set(),
  goal: null,
  view: 'plan',
  mode: '3d',
  analysis: null,
  token: 0,
};

for (const [k, c] of Object.entries(CHAIRS)) $('chair').append(el('option', { value: k, text: c.name }));
$('chair').append(el('option', { value: 'custom', text: 'Custom measurements' }));

function setStatus(t) { $('status').textContent = t; }

function showMeasures() {
  for (const k of ['length', 'width', 'pivot', 'margin']) $(`m-${k}`).value = state.chair[k];
  $('chair-note').textContent = state.chairKey === 'custom' ? 'Your own measurements.' : CHAIRS[state.chairKey].note;
}

async function selectHome(key) {
  state.key = key;
  if (!state.homes[key]) state.homes[key] = await loadHome(key);
  state.home = structuredClone(state.homes[key]);
  state.reframe = true;
  state.disabled = new Set();
  state.goal = null;
  $('home').value = key;
  $('home-summary').textContent = state.home.summary || '';
  fillPieces();
  await run();
}

function fillPieces() {
  const sel = $('piece');
  sel.replaceChildren(...state.home.furniture.filter((f) => MOVABLE.has(f.kind)).map((f) => el('option', { value: f.id, text: f.name })));
}

let timer = null;
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => run(), 120);
}

async function run() {
  const token = ++state.token;
  setStatus('Trying every position and turn of the chair…');
  const t0 = performance.now();
  let a;
  try {
    a = await engine.analyse(state.home, state.chair, state.disabled);
  } catch (err) {
    if (token !== state.token) return;
    setStatus(err instanceof HomeError ? err.message : `Couldn't check this plan: ${err.message}`);
    return;
  }
  if (token !== state.token) return;
  state.analysis = a;
  const ms = Math.round(performance.now() - t0);
  const { result, compiled } = a;
  if (state.goal === null || state.goal >= result.goals.length) {
    let k = result.goals.findIndex((g) => g.id === 'bedside' && g.possible);
    if (k < 0) k = result.goals.findIndex((g) => !g.now && g.possible);
    state.goal = k >= 0 ? k : 0;
  }
  scene.setHome(state.home, compiled);
  if (state.reframe) { scene.frame(); state.reframe = false; }
  scene.setChair(state.chair);
  plan2d.set(state.home, compiled);
  renderGoals();
  renderPlan();
  renderMods();
  await show();
  if (token !== state.token) return;
  setStatus(`Checked ${result.regions.toLocaleString('en-AU')} regions of positions and angles in ${ms} ms.`);
  document.body.dataset.ready = '1';
}

function goalHow(g) {
  if (g.now) return ['go', 'Today', 'The chair can get there now.'];
  if (!g.possible) return ['stop', 'Not possible', "Even with every change you'd consider, this chair can't get there."];
  const o = g.options[0];
  return ['fix', money(o.cost), `Cheapest: ${o.mods.map((m) => m.name.toLowerCase()).join('; ')}.`];
}

function renderGoals() {
  const { result } = state.analysis;
  const now = result.goals.filter((g) => g.now).length;
  const possible = result.goals.filter((g) => g.possible).length;
  $('today').textContent = `Today the chair reaches ${now} of ${result.goals.length}. With changes, ${possible} of ${result.goals.length}.`;
  $('goals').replaceChildren(...result.goals.map((g, k) => {
    const [cls, chip, how] = goalHow(g);
    const b = el('button', { type: 'button', 'aria-pressed': String(k === state.goal) },
      el('span', { class: 'goal-name', text: g.name }), el('span', { class: `chip ${cls}`, text: chip }), el('span', { class: 'goal-how', text: how }));
    b.addEventListener('click', () => { state.goal = k; renderGoals(); show(); });
    return el('li', {}, b);
  }));
}

function renderPlan() {
  const { result } = state.analysis;
  const p = result.plan;
  const list = $('plan');
  const impossible = result.goals.filter((g) => !g.possible).length;
  if (!p) {
    $('total').textContent = '—';
    $('plan-note').textContent = 'None of the places can be reached with the changes allowed.';
    list.replaceChildren();
    return;
  }
  $('total').textContent = p.cost === 0 ? 'Nothing to change' : money(p.cost);
  const notes = [];
  notes.push(p.cost === 0 ? 'Every place this chair can reach is reachable today.' : `The least it costs to reach every place this chair can reach, and it's exact${p.exact ? '' : ' (within the search limits)'}.`);
  if (impossible) notes.push(`${impossible} place${impossible === 1 ? '' : 's'} can't be reached even with every change.`);
  $('plan-note').textContent = notes.join(' ');
  list.replaceChildren(...p.mods.map((m) => el('li', {}, el('span', { text: m.name }), el('span', { text: money(m.cost) }))));
}

function renderMods() {
  const all = compile(state.home, state.chair, new Set()).mods;
  const groups = [['Doors', (m) => m.door], ['Steps', (m) => m.id.endsWith(':ramp')], ['Furniture and fittings', (m) => m.id.endsWith(':fix')]];
  const box = $('mods');
  box.replaceChildren();
  for (const [title, test] of groups) {
    const ms = all.filter(test);
    if (!ms.length) continue;
    box.append(el('h4', { text: title }));
    for (const m of ms) {
      const input = el('input', { type: 'checkbox', checked: !state.disabled.has(m.id) });
      input.addEventListener('change', () => {
        if (input.checked) state.disabled.delete(m.id);
        else state.disabled.add(m.id);
        schedule();
      });
      box.append(el('label', {}, input, el('span', { text: m.name }), el('span', { class: 'cost', text: money(m.cost) })));
    }
  }
}

async function show() {
  const a = state.analysis;
  if (!a) return;
  const { result, compiled } = a;
  const g = result.goals[state.goal];
  const planMask = result.plan ? result.plan.modMask : 0;
  const mask = state.view === 'plan' ? planMask : 0;
  const removed = new Set();
  if (state.view === 'plan' && result.plan) for (const m of result.plan.mods) for (const id of m.removes) removed.add(id);
  const blocked = new Set();
  if (state.view === 'today' && g && !g.now && g.possible) for (const o of g.options[0].blocks) blocked.add(o.id);
  scene.setMarks({ removed, blocked });
  plan2d.setMarks({ removed, blocked, goal: g?.id });
  const token = state.token;
  const [reach, route] = await Promise.all([
    engine.reach(mask),
    engine.route(mask, state.goal).catch(() => []),
  ]);
  if (token !== state.token) return;
  scene.setReach(reach.map, reach.nx, reach.ny);
  plan2d.setReach(reach.map, reach.nx, reach.ny);
  scene.play(route);
  plan2d.setRoute(route, state.chair);
  if (!route.length) {
    const why = !g.possible ? "This chair can't get there with the changes allowed." : state.view === 'today' ? `Not reachable today. In red: what's in the way of the cheapest fix (${money(g.options[0].cost)}).` : '';
    setStatus(why);
  }
  void compiled;
}

function moveFurniture(id, rect) {
  const f = state.home.furniture.find((x) => x.id === id);
  if (!f) return;
  f.rect = rect.map((v) => Math.round(v * 1000) / 1000);
  schedule();
}

// ---------- Controls ----------
$('home').addEventListener('change', () => selectHome($('home').value));
$('chair').addEventListener('change', () => {
  state.chairKey = $('chair').value;
  if (state.chairKey !== 'custom') state.chair = { ...CHAIRS[state.chairKey] };
  showMeasures();
  schedule();
});
for (const k of ['length', 'width', 'pivot', 'margin']) {
  $(`m-${k}`).addEventListener('change', () => {
    const v = Number($(`m-${k}`).value);
    const lim = { length: [0.5, 1.6], width: [0.4, 0.9], pivot: [0, 1.6], margin: [0, 0.1] }[k];
    if (!Number.isFinite(v) || v < lim[0] || v > lim[1]) { showMeasures(); return; }
    state.chair = { ...state.chair, [k]: v, name: 'Custom' };
    if (state.chair.pivot > state.chair.length) state.chair.pivot = state.chair.length;
    state.chairKey = 'custom';
    $('chair').value = 'custom';
    showMeasures();
    schedule();
  });
}
for (const [id, view] of [['v-today', 'today'], ['v-plan', 'plan']]) {
  $(id).addEventListener('click', () => {
    state.view = view;
    $('v-today').setAttribute('aria-pressed', String(view === 'today'));
    $('v-plan').setAttribute('aria-pressed', String(view === 'plan'));
    show();
  });
}
for (const [id, mode] of [['v-3d', '3d'], ['v-2d', '2d']]) {
  $(id).addEventListener('click', () => {
    state.mode = mode;
    $('v-3d').setAttribute('aria-pressed', String(mode === '3d'));
    $('v-2d').setAttribute('aria-pressed', String(mode === '2d'));
    $('stage').hidden = mode !== '3d';
    $('plan2d').hidden = mode !== '2d';
    if (mode === '2d') plan2d.draw();
    else scene.resize();
  });
}
for (const b of document.querySelectorAll('[data-nudge]')) {
  b.addEventListener('click', () => {
    const f = state.home.furniture.find((x) => x.id === $('piece').value);
    if (!f) return;
    const [dx, dy] = b.dataset.nudge.split(',').map(Number);
    const [W, H] = state.home.size;
    const sx = Math.max(-f.rect[0], Math.min(W - f.rect[2], dx * 0.1));
    const sy = Math.max(-f.rect[1], Math.min(H - f.rect[3], dy * 0.1));
    moveFurniture(f.id, [f.rect[0] + sx, f.rect[1] + sy, f.rect[2] + sx, f.rect[3] + sy]);
  });
}
$('save').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state.home, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'turnspace-plan.json' });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
});
$('load').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async () => {
  const file = $('file').files[0];
  $('file').value = '';
  const err = $('load-error');
  err.hidden = true;
  if (!file) return;
  try {
    if (file.size > 200_000) throw new HomeError('That file is too big for a plan (over 200 KB)');
    let json;
    try { json = JSON.parse(await file.text()); } catch { throw new HomeError("That file isn't valid JSON"); }
    state.homes.custom = checkHome(json);
    $('home').querySelector('option[value="custom"]').hidden = false;
    await selectHome('custom');
  } catch (e) {
    err.textContent = e instanceof HomeError ? e.message : "Couldn't read that plan.";
    err.hidden = false;
  }
});

showMeasures();
selectHome('cottage').catch((e) => setStatus(`Couldn't start: ${e.message}`));
