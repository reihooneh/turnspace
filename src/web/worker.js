// Runs the WebAssembly core off the main thread. Messages carry only numbers.
let core = null;

async function load() {
  if (!core) {
    const res = await fetch('../turnspace.wasm');
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {});
    core = instance.exports;
  }
  return core;
}

const isInt = (v, hi) => Number.isInteger(v) && v >= 0 && v <= hi;
const out = (e) => Array.from(new Float64Array(e.memory.buffer, e.out_ptr(), e.out_len()));

self.onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    const e = await load();
    let result;
    if (type === 'analyse') {
      const nums = data.numbers;
      if (!Array.isArray(nums) || nums.length === 0 || nums.length > 200_000 || !nums.every((v) => typeof v === 'number' && Number.isFinite(v))) throw new Error('Bad request');
      const p = e.input_buffer(nums.length);
      if (!p) throw new Error('The plan is too big');
      new Float64Array(e.memory.buffer, p, nums.length).set(nums);
      const code = e.analyse();
      if (code !== 0) throw new Error(['', 'The plan has values out of range', 'The plan is too complicated to search in full', 'Out of memory'][code] || 'Unexpected error');
      result = { out: out(e), nx: e.grid_nx(), ny: e.grid_ny() };
    } else if (type === 'route') {
      if (!isInt(data.mods, 0xffffffff) || !isInt(data.goal, 15)) throw new Error('Bad request');
      const n = e.route(data.mods >>> 0, data.goal);
      if (n < 0) throw new Error('No route');
      result = { poses: n > 0 ? out(e) : [] };
    } else if (type === 'reach' || type === 'slice') {
      if (type === 'reach' ? !isInt(data.mods, 0xffffffff) : !isInt(data.layer, 31)) throw new Error('Bad request');
      const ptr = type === 'reach' ? e.reach(data.mods >>> 0) : e.slice(data.layer);
      if (!ptr) throw new Error('Map unavailable');
      const n = e.grid_nx() * e.grid_ny();
      result = { map: new Uint8Array(e.memory.buffer, ptr, n).slice(), nx: e.grid_nx(), ny: e.grid_ny() };
    } else {
      throw new Error('Unknown request');
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err.message || err) });
  }
};
