// Opens files: worlds saved here, and maps in GeoJSON made here or anywhere else.
import { M, PAL, uid, packMoment } from './model.js';
import { Q, ringArea, reverseRing, polysBBox } from './geo.js';
import { densify } from './mesh.js';

const LIMIT = { provinces: 20000, points: 4e6, countries: 3500, spheres: 250 };
const fail = t => {
  throw new Error(t);
};

/* ---------- reading ---------- */
export function readFile(text, filename = '') {
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    fail('That file is not JSON. Pick a world file or a GeoJSON file.');
  }
  if (j?.app === 'world-map-editor') return { kind: 'world', world: checkWorld(j) };
  if (j?.type === 'Topology') fail('That is a TopoJSON file. Save it as GeoJSON first, then import it here.');
  const features = j?.type === 'FeatureCollection' ? j.features : j?.type === 'Feature' ? [j] : null;
  if (!Array.isArray(features)) fail('That file holds no map. Pick a world file or a GeoJSON file.');
  const title = filename
    .replace(/\.[^.]*$/, '')
    .replace(/-geo$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return { kind: 'shapes', ...readShapes(features), extra: j.world_map_editor || null, filename, title };
}
function checkWorld(w) {
  const ok =
    ['earth', 'random', 'blank'].includes(w.base?.type) &&
    Array.isArray(w.scenes) &&
    w.scenes.length &&
    w.scenes.every(s =>
      s?.data ? Array.isArray(s.data.o) && Array.isArray(s.data.n) : M.eras.some(e => e.id === s?.preset),
    );
  if (!ok) fail('That world file is damaged, so nothing was opened.');
  return { ...w, id: uid(), scenes: w.scenes.map(s => ({ ...s, id: s.id || uid() })) };
}

const first = (p, keys) => {
  for (const k of keys) {
    const v = p[k];
    if (v !== null && v !== undefined && String(v).trim()) return String(v).trim().slice(0, 60);
  }
  return '';
};
const NAME = ['name', 'NAME', 'Name', 'name_en', 'NAME_EN', 'shapeName', 'NAME_2', 'NAME_1', 'ADMIN', 'admin', 'title'];
const COUNTRY = ['country', 'COUNTRY', 'Country', 'owner', 'ADMIN', 'admin', 'SOVEREIGNT', 'sovereignt', 'NAME_0'];
const hex = v => (/^#[0-9a-f]{6}$/i.test(v || '') ? v.toLowerCase() : null);

function readShapes(features) {
  const out = [];
  let points = 0;
  for (const f of features) {
    const polys = [];
    const add = g => {
      if (g?.type === 'Polygon') polys.push(g.coordinates);
      else if (g?.type === 'MultiPolygon') polys.push(...g.coordinates);
      else if (g?.type === 'GeometryCollection') g.geometries.forEach(add);
    };
    add(f?.geometry);
    const made = polys.map(readPoly).filter(Boolean);
    if (!made.length) continue;
    points += made.reduce((n, p) => n + p.reduce((m, r) => m + r.length / 2, 0), 0);
    const p = f.properties || {},
      id = Number.isInteger(f.id) ? f.id : null;
    out.push({ id, polys: made, name: first(p, NAME), country: 'country' in p ? p.country : first(p, COUNTRY), p });
    if (out.length > LIMIT.provinces || points > LIMIT.points)
      fail('That map is too detailed for the editor. Simplify it first, for example on mapshaper.org.');
  }
  if (!out.length) fail('That file has no areas in it, only points or lines.');
  // files made here number their provinces and carry the sphere of each
  const ours = out.every(o => o.id !== null && o.id >= 0 && o.id < 65000 && 'sphere_strength' in o.p);
  if (ours) for (const o of out) o.name = String(o.p.name ?? '');
  return { list: out, ours: ours && new Set(out.map(o => o.id)).size === out.length };
}
function readPoly(rings) {
  const o = [];
  for (const [i, ring] of rings.entries()) {
    const r = [];
    for (const [lon, lat] of ring) {
      if (!(Math.abs(lon) <= 400 && Math.abs(lat) <= 90.001))
        fail('That map does not use longitude and latitude. Save it as WGS 84 first, then import it here.');
      const x = Math.round(lon * Q),
        y = Math.round(lat * Q);
      if (r.length && r.at(-2) === x && r.at(-1) === y) continue;
      r.push(x, y);
    }
    while (r.length > 2 && r[0] === r.at(-2) && r[1] === r.at(-1)) r.length -= 2;
    let a = Int32Array.from(r);
    const area = a.length >= 6 ? ringArea(a) : 0;
    if (Math.abs(area) < 1) {
      if (i) continue;
      return null;
    }
    if (area > 0 !== !i) a = reverseRing(a); // outlines run one way, holes the other
    o.push(densify(a, true));
  }
  return o.length ? o : null;
}

const at = q => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite);
const readMarks = l =>
  (Array.isArray(l) ? l : []).filter(m =>
    m?.type === 'arrow'
      ? m.pts?.length > 1 && m.pts.every(at) && m.size > 0
      : at(m?.at) && (m.type === 'pin' || (m.type === 'text' && m.size > 0)),
  );

/* ---------- turning shapes into a moment ---------- */
const sameRing = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const samePolys = (a, b) =>
  !!a &&
  a.length === b.length &&
  a.every((p, i) => p.length === b[i].length && p.every((r, k) => sameRing(r, b[i][k])));

// Do these provinces come from this world? base: the provinces it starts with
export function fits(shapes, base) {
  if (!base.length) return true; // an empty world takes any map
  if (!shapes.ours) return false;
  let same = 0;
  for (const o of shapes.list) if (base[o.id] && samePolys(base[o.id].polys, o.polys)) same++;
  return same > shapes.list.length * 0.4;
}

export function toMoment({ list, ours, extra }, base) {
  const old = (Array.isArray(extra?.nations) ? extra.nations : []).filter(n => n?.name && hex(n.color)),
    nations = [null],
    spheres = [null],
    byCountry = new Map(),
    c = [],
    owner = [],
    kept = new Set();
  if (Array.isArray(extra?.spheres))
    for (const s of extra.spheres.slice(1, LIMIT.spheres))
      spheres.push(s?.name && hex(s.color) ? { name: String(s.name), color: s.color } : null);
  const sphereNo = name => {
    if (!name) return 0;
    let i = spheres.findIndex(s => s?.name === name);
    if (i < 0) {
      if (spheres.length > LIMIT.spheres) return 0;
      i = spheres.push({ name, color: PAL[(spheres.length * 5) % PAL.length] }) - 1;
    }
    return i;
  };
  list.forEach((o, k) => {
    const id = ours ? o.id : k,
      b = base[id];
    kept.add(id);
    if (!b || !samePolys(b.polys, o.polys) || b.name !== o.name)
      c.push([id, o.name || 'Area ' + (k + 1), b ? b.iso : ours ? 'NEW' : 'IMP', o.polys]);
    const name = ours ? o.country : o.country || o.name,
      color = hex(o.p.country_color) || hex(o.p.color) || hex(o.p.fill),
      key = ours ? name + '|' + color : name;
    let n = 0;
    if (name) {
      n = byCountry.get(key);
      if (n === undefined) {
        n = nations.length > LIMIT.countries ? 0 : nations.length;
        byCountry.set(key, n);
        if (n) {
          const was = old.find(x => x.name === name && x.color === color);
          nations.push({ s: 0, l: 3, s2: 0, l2: 2, code: 'x' + uid(), ...was, name, color });
        }
      }
    }
    owner.push({
      id,
      n,
      polys: o.polys,
      s: sphereNo(o.p.sphere),
      l: Math.min(3, Math.max(0, o.p.sphere_strength | 0)),
    });
  });
  for (const x of old) if (!byCountry.has(x.name + '|' + x.color)) nations.push(x); // countries without land
  for (let i = 0; i < base.length; i++) if (base[i]?.polys && !kept.has(i)) c.push([i]);
  colour(nations, owner);

  // a country belongs to the sphere most of its provinces are in, the others are exceptions
  const votes = nations.map(() => new Map());
  for (const o of owner) {
    const v = votes[o.n],
      k = o.s * 4 + o.l;
    v.set(k, (v.get(k) || 0) + 1);
  }
  nations.forEach((n, i) => {
    if (!n || !votes[i].size) return;
    const known = n.s ? n.s * 4 + (n.l || 3) : 0;
    if (votes[i].has(known) && old.length) return;
    const [top] = [...votes[i]].sort((a, b) => b[1] - a[1])[0];
    n.s = top >> 2;
    n.l = top & 3 || 3;
  });
  const last = Math.max(-1, ...owner.map(x => x.id)),
    O = new Uint16Array(last + 1),
    V = new Uint16Array(last + 1);
  for (const x of owner) {
    O[x.id] = x.n;
    const n = nations[x.n],
      s = n?.s || 0;
    if (x.s !== s || (s && x.l !== (n.l || 3))) V[x.id] = x.s ? (x.s + 1) | ((x.l || 3) << 8) : 1;
  }
  return packMoment({ owner: O, ov: V, n: nations, s: spheres, m: readMarks(extra?.marks), c });
}
// Colours for countries that came without one: neighbours should differ.
function colour(nations, owner) {
  const box = nations.map(() => null);
  if (!nations.some(n => n && !n.color)) return;
  for (const o of owner) {
    const b = polysBBox(o.polys),
      a = box[o.n];
    box[o.n] = a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b;
  }
  nations.forEach((n, i) => {
    if (!n || n.color) return;
    const near = PAL.map(() => 0),
      a = box[i];
    for (let k = 1; k < i; k++) {
      const b = box[k],
        at = PAL.indexOf(nations[k].color);
      if (a && b && at >= 0 && a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]) near[at]++;
    }
    const low = Math.min(...near);
    for (let k = 0; k < PAL.length; k++) {
      const q = (i * 7 + k * 5) % PAL.length;
      if (near[q] === low) {
        n.color = PAL[q];
        break;
      }
    }
  });
}
