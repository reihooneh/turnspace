// The home page: analyses the example cottage for a manual chair and shows it in 3D.
import { CHAIRS } from './model.js';
import { Engine, loadHome, money } from './engine.js';
import { Scene } from './scene3d.js';

const $ = (id) => document.getElementById(id);

async function main() {
  const engine = new Engine();
  const scene = new Scene($('hero'), { interactive: false, spin: true });
  const home = await loadHome('cottage');
  const chair = CHAIRS.manual;
  const t0 = performance.now();
  const { compiled, result, nx, ny } = await engine.analyse(home, chair, new Set());
  const ms = performance.now() - t0;
  const goals = result.goals;
  const plan = result.plan;
  $('s-today').textContent = String(goals.filter((g) => g.now).length);
  $('s-goals').textContent = String(goals.length);
  $('s-possible').textContent = String(goals.filter((g) => g.possible).length);
  $('s-cost').textContent = plan ? money(plan.cost) : '—';
  $('s-regions').textContent = result.regions.toLocaleString('en-AU');
  $('s-poses').textContent = (nx * ny * 32).toLocaleString('en-AU');
  $('s-time').textContent = `${(ms / 1000).toFixed(1)} s`;
  $('cap-plan').textContent = plan ? `With the plan: ${money(plan.cost)}` : 'No plan';

  scene.setHome(home, compiled);
  scene.frame();
  scene.setChair(chair);
  const mask = plan ? plan.modMask : 0;
  const removed = new Set(plan ? plan.mods.flatMap((m) => m.removes) : []);
  scene.setMarks({ removed });
  const reach = await engine.reach(mask);
  scene.setReach(reach.map, reach.nx, reach.ny);
  // Drive to the bed if the plan gets there, else to the first place it reaches.
  let k = goals.findIndex((g) => g.id === 'bedside' && g.possible);
  if (k < 0) k = goals.findIndex((g) => g.possible);
  if (k >= 0) scene.play(await engine.route(mask, k));
  document.body.dataset.ready = '1';
}

main().catch(() => {
  $('cap-plan').textContent = "Couldn't run the example here";
  document.body.dataset.ready = '1';
});
