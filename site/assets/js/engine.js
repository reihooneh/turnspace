// The page's handle on the core: one worker, requests answered in order as promises.
import { checkHome, compile, decode } from './model.js';

export class Engine {
  constructor() {
    this.worker = new Worker(new URL('./worker.js', import.meta.url));
    this.pending = new Map();
    this.next = 1;
    this.worker.onmessage = ({ data }) => {
      const p = this.pending.get(data.id);
      if (!p) return;
      this.pending.delete(data.id);
      if (data.ok) p.resolve(data.result);
      else p.reject(new Error(data.error));
    };
  }
  call(msg) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...msg, id });
    });
  }
  /** Compiles and analyses a home for a chair; resolves to { compiled, result, nx, ny }. */
  async analyse(home, chair, disabled) {
    const compiled = compile(home, chair, disabled);
    const r = await this.call({ type: 'analyse', numbers: compiled.numbers });
    return { compiled, result: decode(r.out, compiled), nx: r.nx, ny: r.ny };
  }
  async analyseNumbers(numbers) {
    return this.call({ type: 'analyse', numbers });
  }
  route(mods, goal) { return this.call({ type: 'route', mods, goal }).then((r) => toPoses(r.poses)); }
  reach(mods) { return this.call({ type: 'reach', mods }); }
  slice(layer) { return this.call({ type: 'slice', layer }); }
}

export function toPoses(flat) {
  const out = [];
  for (let k = 0; k + 2 < flat.length; k += 3) out.push({ x: flat[k], y: flat[k + 1], a: flat[k + 2] });
  return out;
}

export async function loadHome(name) {
  const res = await fetch(`assets/homes/${name}.json`);
  if (!res.ok) throw new Error('Could not load the example home');
  return checkHome(await res.json());
}

/** Formats dollars: $1,234. */
export const money = (n) => `$${Math.round(n).toLocaleString('en-AU')}`;
