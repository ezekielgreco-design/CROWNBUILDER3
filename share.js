// share.js — turns a whole single-player world into a paste-able code and back
import { TOWER_DEFS } from './data.js';
import { generateProceduralMap } from './mapgen.js';

const PREFIX = 'CB1.';
// rebuilt on load or only meaningful for the current screen
const SKIP = new Set(['effects', 'netEvents', 'selectedUnits', 'flow', 'flowTitan', 'sh', 'gemPopAt', '_unitMultVer', '_unitMultMap']);

function pack(key, v) {
  if (v instanceof Set) return { $set: [...v] };
  if (v instanceof Map) return { $map: [...v] };
  if (v === Infinity || v === -Infinity) return { $num: String(v) };
  if (typeof v === 'number' && !Number.isInteger(v)) return Math.round(v * 100) / 100; // shorter codes
  return v;
}
function unpack(key, v) {
  if (v && typeof v === 'object') {
    if (v.$set) return new Set(v.$set);
    if (v.$map) return new Map(v.$map);
    if (v.$num) return Number(v.$num);
  }
  return v;
}

// The seed rebuilds the original map, so a code only carries what has changed since
const GRIDS = ['land', 'rocks', 'water', 'roads', 'heights', 'depths'];
const baseMap = s => generateProceduralMap(s.seed, s.cols, s.rows, s.gameMode, s.mapType);
// catches codes made with a different version of the map generator
const stamp = map => GRIDS.reduce((h, k) => map[k].flat().reduce((a, v) => (Math.imul(a, 31) + Number(v)) | 0, h), 7);

function shrink(state) {
  const base = baseMap(state), out = Object.fromEntries(Object.entries(state).filter(([k]) => !SKIP.has(k) && !GRIDS.includes(k) && k !== 'props'));
  out.mapStamp = stamp(base);
  out.gridDiff = GRIDS.map(k => {
    const diff = [];
    state[k].forEach((row, y) => row.forEach((v, x) => { if (v !== base[k][y][x]) diff.push(y * state.cols + x, v); }));
    return diff;
  });
  const orig = new Map(base.props.map(p => [p.id, JSON.stringify(p, pack)]));
  out.propDiff = state.props.filter(p => orig.get(p.id) !== JSON.stringify(p, pack));
  out.propIds = base.props.filter(p => !state.props.some(q => q.id === p.id)).map(p => p.id); // removed ones
  return out;
}

function grow(s) {
  const base = baseMap(s);
  if (stamp(base) !== s.mapStamp) throw new Error('map version mismatch');
  GRIDS.forEach((k, n) => {
    const d = s.gridDiff[n];
    for (let i = 0; i < d.length; i += 2) base[k][Math.floor(d[i] / s.cols)][d[i] % s.cols] = d[i + 1];
    s[k] = base[k];
  });
  const gone = new Set(s.propIds), changed = new Map(s.propDiff.map(p => [p.id, p]));
  s.props = base.props.filter(p => !gone.has(p.id)).map(p => changed.get(p.id) || p);
  delete s.gridDiff; delete s.propDiff; delete s.propIds; delete s.mapStamp;
  return s;
}

const pipe = (bytes, stream) => new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();

export async function encodeWorld(state) {
  const slim = shrink(state);
  const buf = new Uint8Array(await pipe(new TextEncoder().encode(JSON.stringify(slim, pack)), new CompressionStream('gzip')));
  let bin = '';
  for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 8192));
  return PREFIX + btoa(bin);
}

export async function decodeWorld(code) {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!clean.startsWith(PREFIX)) throw new Error('not a world code');
  const bytes = Uint8Array.from(atob(clean.slice(PREFIX.length)), c => c.charCodeAt(0));
  const s = grow(JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip'))), unpack));
  if (!s.land || !s.p || !Array.isArray(s.units) || !Array.isArray(s.buildings)) throw new Error('incomplete world');
  // monument text comes from our own definitions, never from a pasted code
  for (const t of s.mapTowers) { t.name = TOWER_DEFS[t.bonus]?.name; t.desc = TOWER_DEFS[t.bonus]?.desc; }
  return Object.assign(s, {
    pvpMode: null, myId: 1, opId: 2, over: false,
    effects: [], netEvents: [], selectedUnits: new Set(),
    flow: { 1: null, 2: null, 3: null, timer: 0, queue: [], _q: null }, flowTitan: { 1: null, 2: null, 3: null },
    sh: { cols: 0, rows: 0, buckets: [], dirty: true }
  });
}