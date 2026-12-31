// The open world: who owns each province, spheres, markers, scenes on the timeline, undo.
import { Mesh } from './mesh.js';
import { toned } from './tone.js';
import { cut, seaFaces, polysAreaKm2, repPoint, inPolys, polysBBox, ringArea, Q } from './geo.js';

export const LEVELS = ['', 'Soft', 'Strong', 'Firm'];
const listeners = new Set();
export const on = f => (listeners.add(f), () => listeners.delete(f));
export const emit = (...k) => {
  for (const f of listeners) f(new Set(k));
};
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export const M = {
  mesh: new Mesh(),
  base: [],
  eras: null,
  blocs: null,
  owner: new Uint16Array(65536),
  ov: new Uint16Array(65536), // ov: 0 follow the country, 1 none, else sphere+1 | level<<8
  nations: [null],
  spheres: [null],
  marks: [],
  custom: new Map(),
  world: null,
  sel: 0,
  active: 0,
  sphere: 0,
  level: 3,
  markSel: null,
  undoStack: [],
  redoStack: [],
  pending: null,
  dirty: false,
};

/* ---------- snapshots and undo ---------- */
const snap = () => ({
  o: M.owner.slice(0, M.mesh.provs.length),
  v: M.ov.slice(0, M.mesh.provs.length),
  n: JSON.stringify(M.nations),
  s: JSON.stringify(M.spheres),
  m: JSON.stringify(M.marks),
  c: new Map(M.custom),
});
function restore(s) {
  const ch = new Map();
  for (const id of new Set([...M.custom.keys(), ...s.c.keys()])) {
    const a = M.custom.get(id),
      b = s.c.get(id);
    if (a !== b || M.custom.has(id) !== s.c.has(id)) ch.set(id, s.c.has(id) ? b : M.base[id] || null);
  }
  M.custom = new Map(s.c);
  if (ch.size) M.mesh.replace(ch);
  M.owner.fill(0);
  M.owner.set(s.o);
  M.ov.fill(0);
  M.ov.set(s.v);
  M.nations = JSON.parse(s.n);
  M.spheres = JSON.parse(s.s);
  M.marks = JSON.parse(s.m);
  if (!M.nations[M.sel]) M.sel = 0;
  if (!M.nations[M.active]) M.active = M.sel || M.nations.findIndex(Boolean);
  if (!M.spheres[M.sphere]) M.sphere = Math.max(0, M.spheres.findIndex(Boolean));
  if (!M.marks.some(m => m.id === M.markSel)) M.markSel = null;
  emit('state', 'lists', 'marks', ch.size ? 'geom' : 'state');
}
export function begin(label) {
  M.pending ??= { s: snap(), label };
}
export function end(changed = true) {
  const p = M.pending;
  M.pending = null;
  if (!p || !changed) return;
  M.undoStack.push(p);
  if (M.undoStack.length > 150) M.undoStack.shift();
  M.redoStack.length = 0;
  touch();
}
export function touch() {
  M.dirty = true;
  const sc = scene();
  if (sc) sc.edited = true;
  emit('saved', 'undo');
}
export function edit(label, f) {
  begin(label);
  let r;
  try {
    r = f();
  } finally {
    end(r !== false);
  }
  if (r !== false) emit('state', 'lists', 'marks');
  return r;
}
export function undo() {
  const p = M.undoStack.pop();
  if (!p) return null;
  M.redoStack.push({ s: snap(), label: p.label });
  restore(p.s);
  touch();
  return p.label;
}
export function redo() {
  const p = M.redoStack.pop();
  if (!p) return null;
  M.undoStack.push({ s: snap(), label: p.label });
  restore(p.s);
  touch();
  return p.label;
}

/* ---------- countries and spheres ---------- */
export const PAL = [
  '#c98276',
  '#d39a63',
  '#d8b863',
  '#b5b56a',
  '#86b07a',
  '#69a894',
  '#6ba7b8',
  '#7596c2',
  '#8d88c0',
  '#a983b5',
  '#c081a0',
  '#b39678',
  '#5f9f8f',
  '#cfa48c',
  '#b8655e',
  '#5b83b5',
];
const SPAL = ['#3f6fb0', '#c4473d', '#d19a2e', '#2f9a78', '#8a56b0', '#cf6a9a', '#3aa0b5', '#7f8a2f', '#a0673a'];
const free = a => {
  for (let i = 1; i < a.length; i++) if (!a[i]) return i;
  return a.length;
};
export function newNation(o = {}) {
  const i = free(M.nations);
  const used = M.nations
    .filter(Boolean)
    .slice(-6)
    .map(n => n.color);
  const c = PAL.filter(p => !used.includes(p));
  let name = o.name || 'New country',
    k = 2;
  while (M.nations.some(n => n && n.name === name)) name = (o.name || 'New country') + ' ' + k++;
  M.nations[i] = {
    color: c[Math.floor(Math.random() * c.length)],
    s: 0,
    l: 3,
    s2: 0,
    l2: 2,
    ...o,
    name,
    code: o.code || 'x' + uid(),
  };
  return i;
}
export function newSphere(o = {}) {
  const i = free(M.spheres);
  if (i > 250) return 0;
  const used = new Set(M.spheres.filter(Boolean).map(s => s.color));
  M.spheres[i] = { name: 'New sphere', color: SPAL.find(c => !used.has(c)) || SPAL[i % SPAL.length], ...o };
  return i;
}
export const ownerOf = id => M.owner[id];
export function sphereOf(id) {
  const v = M.ov[id];
  if (v === 1) return [0, 0];
  if (v) return [(v & 255) - 1, v >> 8];
  const n = M.nations[M.owner[id]];
  return n && n.s ? [n.s, n.l || 3] : [0, 0];
}
export function provsOf(n) {
  const o = [];
  for (const p of M.mesh.provs) if (p?.polys && M.owner[p.id] === n) o.push(p.id);
  return o;
}
export function removeNation(i, into = 0) {
  for (const p of M.mesh.provs) if (M.owner[p?.id] === i) M.owner[p.id] = into;
  M.nations[i] = null;
  if (M.sel === i) M.sel = into;
  if (M.active === i) M.active = into || M.nations.findIndex(Boolean);
}
export function removeSphere(i) {
  for (const n of M.nations)
    if (n) {
      if (n.s === i) n.s = 0;
      if (n.s2 === i) n.s2 = 0;
    }
  for (let k = 0; k < M.mesh.provs.length; k++) if ((M.ov[k] & 255) === i + 1) M.ov[k] = 0;
  M.spheres[i] = null;
  if (M.sphere === i) M.sphere = Math.max(0, M.spheres.findIndex(Boolean));
}
export function stats() {
  const area = new Float64Array(M.nations.length),
    cnt = new Uint32Array(M.nations.length),
    sa = new Float64Array(256);
  let land = 0;
  for (const p of M.mesh.provs) {
    if (!p?.polys) continue;
    if (p.iso === 'ATA' && !M.owner[p.id]) continue;
    const o = M.owner[p.id];
    area[o] += p.area;
    cnt[o]++;
    land += p.area;
    const s = sphereOf(p.id)[0];
    sa[s] += p.area;
  }
  return { area, cnt, land, sphere: sa };
}
export function bboxOf(ids) {
  // degrees, unwrapped over the date line when that is tighter
  const b = ids.map(i => M.mesh.provs[i]).filter(p => p?.polys);
  if (!b.length) return null;
  b.sort((p, q) => q.area - p.area);
  const c = b[0].cx,
    tot = b.reduce((s, p) => s + p.area, 0);
  let r = [Infinity, Infinity, -Infinity, -Infinity],
    acc = 0;
  for (const p of b) {
    if (acc > tot * 0.93) break;
    let d = 0;
    if (p.cx - c > 180) d = -360;
    else if (p.cx - c < -180) d = 360;
    if (Math.abs(p.cx + d - c) > 95 && acc > tot * 0.5) continue;
    acc += p.area;
    let w0 = p.bbox[0] / Q,
      w1 = p.bbox[2] / Q;
    if (w1 - w0 > 200) {
      w0 = p.cx - 12;
      w1 = p.cx + 12;
    }
    r = [Math.min(r[0], w0 + d), Math.min(r[1], p.bbox[1] / Q), Math.max(r[2], w1 + d), Math.max(r[3], p.bbox[3] / Q)];
  }
  return r;
}

/* ---------- geometry edits ---------- */
export function commitGeom(ch) {
  for (const [id, g] of ch) M.custom.set(id, g);
  M.mesh.replace(ch);
}
const nextId = () => M.mesh.provs.length;
/* Carve a closed area out of the map. take(id) says which provinces may be cut.
   Returns the ids lying inside afterwards. */
export function carve(areas, take, exact) {
  // areas: MultiPolygon rings of flat ints (counter-clockwise outer)
  const bb = polysBBox(areas),
    near = M.mesh.near(bb),
    inside = [];
  if (!exact) {
    for (const id of near) {
      const p = M.mesh.provs[id];
      if (take(id) && inPolys(areas, p.cx * Q, p.cy * Q)) inside.push(id);
    }
    return { inside, ch: 0 };
  }
  const provs = new Map();
  for (const id of near) provs.set(id, M.mesh.provs[id].polys);
  const chords = areas.flatMap(p => p.map(r => ({ pts: r, closed: true }))),
    res = cut(provs, chords, take),
    ch = new Map();
  for (const [id, polys] of res.noded) {
    const p = M.mesh.provs[id];
    ch.set(id, { polys, name: p.name, iso: p.iso });
  }
  let nid = nextId();
  const isIn = q => {
    const r = repPoint(q);
    return inPolys(areas, r[0], r[1]);
  };
  for (const id of near) {
    if (!take(id)) continue;
    const p = M.mesh.provs[id],
      parts = res.pieces.has(id) ? res.pieces.get(id).map(x => x.poly) : res.touched.get(id),
      a = [],
      b = [];
    for (const q of parts) (isIn(q) ? a : b).push(q);
    if (!a.length) continue;
    const aa = polysAreaKm2(a),
      ab = b.length ? polysAreaKm2(b) : 0;
    const tiny = Math.min(60, (aa + ab) * 0.004);
    if (!b.length || ab < tiny) {
      inside.push(id);
      continue;
    }
    if (aa < tiny) continue;
    ch.set(id, { polys: b, name: p.name, iso: p.iso });
    ch.set(nid, { polys: a, name: p.name, iso: p.iso });
    M.owner[nid] = M.owner[id];
    M.ov[nid] = M.ov[id];
    inside.push(nid);
    nid++;
  }
  if (ch.size) commitGeom(ch);
  return { inside, ch: ch.size };
}
export function raiseLand(areas, owner, name) {
  const bb = polysBBox(areas),
    provs = new Map();
  for (const id of M.mesh.near(bb)) provs.set(id, M.mesh.provs[id].polys);
  const res = cut(
      provs,
      areas.flatMap(p => p.map(r => ({ pts: r, closed: true }))),
      () => false,
    ),
    faces = seaFaces(res, areas);
  if (!faces.length) return [];
  const ch = new Map();
  for (const [id, polys] of res.noded) {
    const p = M.mesh.provs[id];
    ch.set(id, { polys, name: p.name, iso: p.iso });
  }
  let nid = nextId();
  const parts = faces.filter(f => ringArea(f[0]) > 40000);
  if (!parts.length) parts.push(faces.sort((a, b) => ringArea(b[0]) - ringArea(a[0]))[0]);
  for (const f of parts) {
    ch.set(nid, { polys: [f], name, iso: 'NEW' });
    M.owner[nid] = owner;
    M.ov[nid] = 0;
    nid++;
  }
  commitGeom(ch);
  return Array.from({ length: parts.length }, (_, i) => nid - 1 - i);
}
export function sinkLand(ids) {
  commitGeom(new Map(ids.map(id => [id, null])));
}
/* Cut a country in two along an open line; the smaller side becomes a new country. */
export function splitAlong(line, nation) {
  const bb = polysBBox([[line]]),
    provs = new Map();
  for (const id of M.mesh.near(bb)) provs.set(id, M.mesh.provs[id].polys);
  const take = id => M.owner[id] === nation,
    res = cut(provs, [{ pts: line, closed: false }], take),
    ch = new Map(),
    side = new Map();
  for (const [id, polys] of res.noded) {
    const p = M.mesh.provs[id];
    ch.set(id, { polys, name: p.name, iso: p.iso });
  }
  let nid = nextId();
  for (const [id, ps] of res.pieces) {
    const p = M.mesh.provs[id],
      L = ps.filter(x => x.side === 1).map(x => x.poly),
      R = ps.filter(x => x.side === -1).map(x => x.poly),
      O = ps.filter(x => x.side === 0).map(x => x.poly);
    if (!L.length || !R.length) continue;
    const big = polysAreaKm2(L) > polysAreaKm2(R);
    ch.set(id, { polys: big ? [...L, ...O] : [...R, ...O], name: p.name, iso: p.iso });
    ch.set(nid, { polys: big ? R : L, name: p.name, iso: p.iso });
    side.set(id, big ? 1 : -1);
    side.set(nid, big ? -1 : 1);
    M.owner[nid] = M.owner[id];
    M.ov[nid] = M.ov[id];
    nid++;
  }
  if (!side.size) {
    return null;
  }
  commitGeom(ch);
  // everything else in the country follows the side it touches, islands follow the nearest piece
  const adj = M.mesh.adj(),
    all = provsOf(nation),
    q = [...side.keys()];
  for (let i = 0; i < q.length; i++)
    for (const n of adj[q[i]])
      if (M.owner[n] === nation && !side.has(n)) {
        side.set(n, side.get(q[i]));
        q.push(n);
      }
  const src = [...side.keys()];
  for (const id of all)
    if (!side.has(id)) {
      const p = M.mesh.provs[id];
      let bd = Infinity,
        bs = 1;
      for (const s of src) {
        const r = M.mesh.provs[s],
          d = (p.cx - r.cx) ** 2 + (p.cy - r.cy) ** 2;
        if (d < bd) {
          bd = d;
          bs = side.get(s);
        }
      }
      side.set(id, bs);
    }
  let l = 0,
    r = 0;
  for (const id of all) side.get(id) === 1 ? (l += M.mesh.provs[id].area) : (r += M.mesh.provs[id].area);
  const small = l < r ? 1 : -1;
  return all.filter(id => side.get(id) === small);
}

/* ---------- scenes ---------- */
export const scene = () => M.world?.scenes.find(s => s.id === M.world.cur);
const rle = (a, n) => {
  const o = [];
  for (let i = 0; i < n;) {
    let j = i;
    while (j < n && a[j] === a[i]) j++;
    o.push(a[i], j - i);
    i = j;
  }
  return o;
};
const unrle = (r, a) => {
  a.fill(0);
  let i = 0;
  for (let k = 0; k < r.length; k += 2) for (let j = 0; j < r[k + 1]; j++) a[i++] = r[k];
};
// Shapes are never changed in place, so both forms can be shared between moments and saves.
const packed = new WeakMap(),
  unpacked = new WeakMap();
function packPolys(ps) {
  let o = packed.get(ps);
  if (o) return o;
  o = ps.map(p =>
    p.map(r => {
      const d = [r[0], r[1]];
      for (let i = 2; i < r.length; i += 2) d.push(r[i] - r[i - 2], r[i + 1] - r[i - 1]);
      return d;
    }),
  );
  packed.set(ps, o);
  unpacked.set(o, ps);
  return o;
}
function unpackPolys(ps) {
  let o = unpacked.get(ps);
  if (o) return o;
  o = ps.map(p =>
    p.map(d => {
      const r = new Int32Array(d.length);
      r[0] = d[0];
      r[1] = d[1];
      for (let i = 2; i < d.length; i += 2) {
        r[i] = r[i - 2] + d[i];
        r[i + 1] = r[i - 1] + d[i + 1];
      }
      return r;
    }),
  );
  unpacked.set(ps, o);
  packed.set(o, ps);
  return o;
}
const clone = o => JSON.parse(JSON.stringify(o));
export function pack() {
  const n = M.mesh.provs.length;
  return {
    v: 1,
    o: rle(M.owner, n),
    ov: rle(M.ov, n),
    n: clone(M.nations),
    s: clone(M.spheres),
    m: clone(M.marks),
    c: [...M.custom].map(([id, g]) => (g ? [id, g.name, g.iso, packPolys(g.polys)] : [id])),
  };
}
export const packMoment = d => ({
  v: 1,
  o: rle(d.owner, d.owner.length),
  ov: rle(d.ov, d.ov.length),
  n: d.n,
  s: d.s,
  m: d.m,
  c: d.c.map(([id, name, iso, polys]) => (polys ? [id, name, iso, packPolys(polys)] : [id])),
});
export function presetData(id) {
  const e = M.eras.find(x => x.id === id),
    sid = new Map(e.spheres.map((s, i) => [s.id, i + 1]));
  return {
    v: 1,
    o: e.owner.map((v, i) => (i % 2 ? v : v + 1)),
    ov: [],
    n: [
      null,
      ...e.nations.map(([code, name, color, s, l]) => ({
        code,
        name,
        color,
        s: s ? sid.get(s) : 0,
        l: l || 3,
        s2: 0,
        l2: 2,
      })),
    ],
    s: [null, ...e.spheres.map(s => ({ name: s.name, color: s.color }))],
    m: [],
    c: [],
  };
}
function apply(d) {
  const c = new Map(
      (d.c || []).map(x => (x.length > 1 ? [x[0], { name: x[1], iso: x[2], polys: unpackPolys(x[3]) }] : [x[0], null])),
    ),
    t = new Uint16Array(65536),
    v = new Uint16Array(65536);
  unrle(d.o, t);
  if (d.ov.length) unrle(d.ov, v);
  M.undoStack.length = M.redoStack.length = 0;
  M.pending = null;
  restore({ o: t, v, n: JSON.stringify(d.n), s: JSON.stringify(d.s), m: JSON.stringify(d.m || []), c });
}
export function stash() {
  const s = scene();
  if (s && s.edited) s.data = pack();
}
export function openScene(id) {
  stash();
  M.world.cur = id;
  const s = scene(),
    code = M.nations[M.active]?.code;
  apply(s.data || (s.preset ? presetData(s.preset) : blankData()));
  const k = M.nations.findIndex(n => n && n.code === code);
  M.active = k > 0 ? k : Math.max(0, M.nations.findIndex(Boolean));
  M.sel = 0;
  M.sphere = Math.max(0, M.spheres.findIndex(Boolean));
  M.markSel = null;
  emit('scene', 'state', 'lists', 'marks', 'geom', 'undo');
}
export const blankData = () => ({ v: 1, o: [], ov: [], n: [null], s: [null], m: [], c: [] });
export function addScene(o) {
  stash();
  const s = { id: uid(), ...o };
  const list = M.world.scenes;
  const at = o.after ? list.findIndex(x => x.id === o.after) + 1 : list.length;
  delete s.after;
  list.splice(at, 0, s);
  M.dirty = true;
  openScene(s.id);
  emit('saved');
  return s;
}
export function resetScene() {
  const s = scene();
  if (!s?.preset) return;
  s.edited = false;
  delete s.data;
  M.dirty = true;
  const cur = s.id;
  M.world.cur = null;
  M.world.cur = cur;
  apply(presetData(s.preset));
  M.active = Math.max(0, M.nations.findIndex(Boolean));
  emit('scene', 'state', 'lists', 'marks', 'geom', 'undo', 'saved');
}
export function setBase(W) {
  // Earth comes as shared arcs, other worlds as loose provinces
  M.custom = new Map();
  if (W.arcs) M.mesh.load(W);
  else {
    M.mesh.clear();
    if (W.provs.length) M.mesh.replace(new Map(W.provs.map(p => [p.id, p])));
  }
  M.base = W.provs.map(p => ({ polys: p.polys, name: p.name, iso: p.iso }));
  M.owner.fill(0);
  M.ov.fill(0);
}

/* ---------- state for the GPU ---------- */
const prov = new Uint16Array(65536 * 4),
  nat = new Uint8Array(4096 * 4),
  sph = new Uint8Array(1024);
export function gpuState(hover, tone) {
  const { nations, owner, ov, sel } = M,
    n = M.mesh.provs.length;
  for (let i = 0; i < n; i++) {
    const o = owner[i],
      N = nations[o],
      v = ov[i],
      k = i * 4;
    let s = 0,
      l = 0; // the same rule as sphereOf, without making an array for every province
    if (v > 1) {
      s = (v & 255) - 1;
      l = v >> 8;
    } else if (!v && N?.s) {
      s = N.s;
      l = N.l || 3;
    }
    prov[k] = N ? o : 0;
    prov[k + 1] = s | (l << 8);
    prov[k + 2] = N && N.s2 && v !== 1 && N.s2 !== s ? N.s2 | ((N.l2 || 2) << 8) : 0;
    prov[k + 3] = (o && o === sel ? 1 : 0) | (o && o === hover ? 2 : 0);
  }
  colors(nat, nations, tone);
  colors(sph, M.spheres, tone);
  return { prov: [prov, n], nat: [nat, nations.length], sph: [sph, M.spheres.length] };
}
function colors(a, list, tone) {
  list.forEach((x, i) => {
    if (!x) return;
    const v = parseInt(toned(x.color, tone).slice(1), 16);
    a[i * 4] = v >> 16;
    a[i * 4 + 1] = (v >> 8) & 255;
    a[i * 4 + 2] = v & 255;
    a[i * 4 + 3] = 255;
  });
}
