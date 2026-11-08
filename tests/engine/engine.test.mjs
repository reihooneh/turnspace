// Tests for the home model and the WebAssembly core as the site uses them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHAIRS, checkHome, compile, decode, headingMask, nearestHeading, HomeError } from '../../src/web/model.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const HOMES = { cottage: read('../../homes/cottage.json'), apartment: read('../../homes/apartment.json') };
const bytes = readFileSync(new URL('../../site/assets/turnspace.wasm', import.meta.url));

async function core() {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const e = instance.exports;
  const out = () => Array.from(new Float64Array(e.memory.buffer, e.out_ptr(), e.out_len()));
  return {
    e,
    analyse(numbers) {
      const p = e.input_buffer(numbers.length);
      new Float64Array(e.memory.buffer, p, numbers.length).set(numbers);
      const code = e.analyse();
      return { code, out: code === 0 ? out() : null };
    },
    route(mods, goal) {
      const n = e.route(mods >>> 0, goal);
      const f = out();
      const poses = [];
      for (let k = 0; k < n; k++) poses.push({ x: f[3 * k], y: f[3 * k + 1], a: f[3 * k + 2] });
      return poses;
    },
  };
}

test('the core imports nothing from the page', () => {
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
});

test('the example homes are valid', () => {
  for (const h of Object.values(HOMES)) assert.equal(checkHome(h).name, h.name);
});

test('hostile homes are refused with a message that never echoes them', () => {
  const base = HOMES.apartment;
  const bad = [
    [{ ...base, extra: 1 }, /unknown field/],
    [{ ...base, name: '<script>x</script>' }, /aren't allowed/],
    [{ ...base, name: 'a‮b' }, /aren't allowed/],
    [{ ...base, size: [Number.NaN, 5] }, /width/],
    [{ ...base, size: [50, 5] }, /width/],
    [{ ...base, walls: [{ from: [0, 0], to: [3, 3], thick: 0.1 }] }, /straight/],
    [{ ...base, walls: Array(500).fill(base.walls[0]) }, /at most 120/],
    [{ ...base, doors: [{ ...base.doors[0], hinge: 2 }] }, /hinge/],
    [{ ...base, doors: [{ ...base.doors[0], mods: ['explode'] }] }, /unknown modification/],
    [{ ...base, furniture: [{ ...base.furniture[0], rect: [2, 2, 1, 1] }] }, /x1 > x0/],
    [{ ...base, furniture: [{ ...base.furniture[0], kind: 'piano' }] }, /unknown kind/],
    [{ ...base, furniture: [base.furniture[0], base.furniture[0]] }, /used twice/],
    [{ ...base, goals: [] }, /at least one goal/],
    [{ ...base, goals: [{ ...base.goals[0], kind: 'fly' }] }, /reach or turn/],
    [null, /must be an object/],
    [[], /must be an object/],
  ];
  for (const [h, msg] of bad) {
    assert.throws(() => checkHome(h), (e) => e instanceof HomeError && msg.test(e.message) && !/script|piano|explode/.test(e.message), JSON.stringify(h)?.slice(0, 80));
  }
});

test('doors: the open leaf and stop narrow the opening; each change removes the right pieces', () => {
  const home = checkHome(HOMES.cottage);
  const c = compile(home, CHAIRS.manual);
  const leaf = c.obstacles.find((o) => o.id === 'bath-leaf');
  const stop = c.obstacles.find((o) => o.id === 'bath-stop');
  const stub = c.obstacles.find((o) => o.id === 'bath-stub');
  // The bathroom door is in a wall running down the page at x = 4.4, from y = 1.535 to 2.265.
  assert.ok(Math.abs(leaf.rect[1] - 1.535) < 1e-9 && Math.abs(leaf.rect[3] - 1.575) < 1e-9, 'leaf 40 mm at the hinge end');
  assert.ok(Math.abs(stop.rect[3] - stop.rect[1] - 0.012) < 1e-9, 'stop 12 mm');
  assert.ok(Math.abs(stub.rect[3] - stub.rect[1] - (0.92 - 0.72 - 0.012)) < 1e-9, 'widening to a 920 mm door gains 200 mm');
  const clear = (stop.rect[1] - leaf.rect[3]);
  assert.ok(Math.abs(clear - 0.678) < 1e-9, `clear opening ${clear}`);
  const mod = (id) => c.mods.find((m) => m.id === id);
  assert.deepEqual(mod('bath:swingclear').removes, ['bath-leaf']);
  assert.deepEqual(mod('bath:remove').removes, ['bath-leaf', 'bath-stop']);
  assert.deepEqual(mod('bath:widen').removes, ['bath-stop', 'bath-stub']);
  // Ruling a change out takes it away, and its pieces become permanent if nothing else removes them.
  const c2 = compile(home, CHAIRS.manual, new Set(['bath:widen']));
  assert.equal(c2.mods.find((m) => m.id === 'bath:widen'), undefined);
  assert.equal(c2.obstacles.find((o) => o.id === 'bath-stub').bit, undefined);
  // 920 mm doors can't be widened further.
  assert.equal(compile(checkHome(HOMES.apartment), CHAIRS.manual).mods.some((m) => m.id === 'entry:widen'), false);
});

test('headings', () => {
  assert.equal(headingMask('any'), 0xffff);
  assert.equal(headingMask([0], 10), 1);
  assert.equal(headingMask([90], 1), 1 << 4);
  assert.equal(headingMask([0], 30), 0b1000000000000000 | 0b11);
  assert.equal(nearestHeading(-90), 12);
  assert.equal(nearestHeading(181), 8);
});

test('every example and chair: the plan reaches every possible goal, and today means today', async () => {
  const k = await core();
  for (const [name, raw] of Object.entries(HOMES)) {
    const home = checkHome(raw);
    for (const [ck, chair] of Object.entries(CHAIRS)) {
      const c = compile(home, chair);
      const { code, out } = k.analyse(c.numbers);
      assert.equal(code, 0, `${name}/${ck}`);
      const r = decode(out, c);
      assert.ok(r.plan, `${name}/${ck} has a plan`);
      assert.ok(r.plan.exact);
      assert.equal(r.plan.cost, r.plan.mods.reduce((s, m) => s + m.cost, 0));
      r.goals.forEach((g, gi) => {
        const today = k.route(0, gi);
        assert.equal(today.length > 0, g.now, `${name}/${ck}/${g.id} today`);
        const planned = k.route(r.plan.modMask, gi);
        assert.equal(planned.length > 0, g.possible, `${name}/${ck}/${g.id} with the plan`);
        if (g.possible) {
          // The cheapest option for this goal on its own costs no more than the whole plan.
          assert.ok(g.options[0].cost <= r.plan.cost + 1e-9);
          // Routes move in small steps: at most one lattice step or one turn at a time.
          for (let i = 1; i < planned.length; i++) {
            const d = Math.hypot(planned[i].x - planned[i - 1].x, planned[i].y - planned[i - 1].y);
            assert.ok(d <= 0.025 * Math.sqrt(5) + 1e-9, `step ${d}`);
          }
          const end = planned[planned.length - 1];
          assert.ok(end.x >= g.rect[0] && end.x <= g.rect[2] && end.y >= g.rect[1] && end.y <= g.rect[3], 'ends in the goal');
        }
      });
    }
  }
});

test('the core refuses bad numbers', async () => {
  const k = await core();
  const c = compile(checkHome(HOMES.apartment), CHAIRS.manual);
  for (const [i, v] of [[1, Number.NaN], [1, 1e9], [3, Infinity], [10, 1e7], [7, -5]]) {
    const n = c.numbers.slice();
    n[i] = v;
    assert.equal(k.analyse(n).code, 1, `numbers[${i}] = ${v}`);
  }
  assert.equal(k.analyse(c.numbers.slice(0, 20)).code, 1);
  assert.equal(k.e.input_buffer(10_000_000), 0);
});
