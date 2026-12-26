// Provinces, their triangles and border segments, kept in map-wide chunks so an edit only
// touches a few GPU buffers.
import { Q, key, edgeKey, polysBBox, inPolys, repPoint, polysAreaKm2 } from './geo.js';
import { view } from './view.js';

export const NONE = 65535,
  LAKE = 65534;
const cutEar = (c, h) => (globalThis.earcut.default || globalThis.earcut)(c, h, 2);
const CW = 240000,
  CX = 15,
  CY = 8; // 24 x 22.5 degree cells
export const CELLS = CX * CY;
export const cellOf = (x, y) =>
  Math.min(CY - 1, Math.max(0, Math.floor((y + 900000) / 225000))) * CX +
  Math.min(CX - 1, Math.max(0, Math.floor((x + 1800000) / CW)));
function* cellsIn(b) {
  const k0 = cellOf(b[0], b[1]),
    k1 = cellOf(b[2], b[3]),
    w = (k1 % CX) - (k0 % CX);
  for (let row = k0; row <= k1; row += CX) for (let k = row; k <= row + w; k++) yield k;
}
function eachEdge(polys, f) {
  for (const p of polys)
    for (const r of p)
      for (let i = 0, n = r.length; i < n; i += 2) {
        const j = (i + 2) % n;
        f(r[i], r[i + 1], r[j], r[j + 1]);
      }
}
const artificial = (ax, ay, bx, by) => (ax === bx && Math.abs(ax) >= 1799990) || (ay <= -899990 && by <= -899990);
const STEP = 30000; // longest edge, 3 degrees
const G = 20000; // squares for looking provinces up by place, 2 degrees

export function densify(a, closed) {
  // flat ints; both sides of a border get the same extra points
  let need = false;
  const n = a.length,
    m = closed ? n : n - 2;
  for (let i = 0; i < m; i += 2) {
    const j = (i + 2) % n;
    if (Math.abs(a[i] - a[j]) > STEP || Math.abs(a[i + 1] - a[j + 1]) > STEP) {
      need = true;
      break;
    }
  }
  if (!need) return a;
  const o = [];
  for (let i = 0; i < m; i += 2) {
    const j = (i + 2) % n,
      dx = a[j] - a[i],
      dy = a[j + 1] - a[i + 1],
      c = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / STEP),
      f = dx > 0 || (dx === 0 && dy > 0);
    o.push(a[i], a[i + 1]);
    for (let k = 1; k < c; k++) {
      const t = f ? k / c : 1 - k / c,
        bx = f ? a[i] : a[j],
        by = f ? a[i + 1] : a[j + 1],
        sx = f ? dx : -dx,
        sy = f ? dy : -dy;
      o.push(Math.round(bx + sx * t), Math.round(by + sy * t));
    }
  }
  if (!closed) o.push(a[n - 2], a[n - 1]);
  return Int32Array.from(o);
}

const own = c => {
  // the lines of the base world stay as they are, a cell gets its own copy before it changes
  c.s = c.s.slice();
  c.shared = false;
};
const LONG = 45000 ** 2; // inner edges longer than this are split, so big provinces bend properly on the globe
export function triangulate(polys) {
  const V = [],
    I = [];
  for (const p of polys) {
    const base = V.length / 2,
      holes = [];
    for (let r = 0; r < p.length; r++) {
      if (r) holes.push(V.length / 2 - base);
      for (let i = 0; i < p[r].length; i++) V.push(p[r][i]);
    }
    const t = cutEar(base ? V.slice(base * 2) : V, holes.length ? holes : null),
      b = polysBBox([p]);
    if ((b[2] - b[0]) ** 2 + (b[3] - b[1]) ** 2 <= LONG) for (const k of t) I.push(base + k);
    else splitLong(V, I, t, base);
  }
  return { v: Float32Array.from(V), i: Uint32Array.from(I) };
}
function splitLong(V, I, t, base) {
  const mid = new Map(),
    st = [];
  const len = (a, b) => {
    const x = V[a * 2] - V[b * 2],
      y = V[a * 2 + 1] - V[b * 2 + 1];
    return x * x + y * y;
  };
  const half = (a, b) => {
    const k = a < b ? a * 1e7 + b : b * 1e7 + a;
    let m = mid.get(k);
    if (m === undefined) {
      m = V.length / 2;
      V.push((V[a * 2] + V[b * 2]) / 2, (V[a * 2 + 1] + V[b * 2 + 1]) / 2);
      mid.set(k, m);
    }
    return m;
  };
  for (let i = 0; i < t.length; i += 3) {
    const x = base + t[i],
      y = base + t[i + 1],
      z = base + t[i + 2];
    if (len(x, y) <= LONG && len(y, z) <= LONG && len(z, x) <= LONG) {
      I.push(x, y, z);
      continue;
    }
    st.push(x, y, z);
    while (st.length) {
      const z = st.pop(),
        y = st.pop(),
        x = st.pop(),
        a = len(x, y),
        b = len(y, z),
        c = len(z, x),
        m = Math.max(a, b, c);
      if (m <= LONG) I.push(x, y, z);
      else if (m === a) {
        const h = half(x, y);
        st.push(x, h, z, h, y, z);
      } else if (m === b) {
        const h = half(y, z);
        st.push(x, y, h, x, h, z);
      } else {
        const h = half(z, x);
        st.push(x, y, h, h, y, z);
      }
    }
  }
}

// Kept per shape, not per province: undo, another moment or another world brings the same shapes back.
const shapes = new WeakMap();
function shapeOf(polys) {
  let s = shapes.get(polys);
  if (s) return s;
  let big = polys[0],
    ba = -1;
  for (const q of polys) {
    const b = polysBBox([q]),
      a = (b[2] - b[0]) * (b[3] - b[1]);
    if (a > ba) {
      ba = a;
      big = q;
    }
  }
  const c = repPoint(big);
  s = {
    bbox: polysBBox(polys),
    cx: c[0] / Q,
    cy: c[1] / Q,
    area: polysAreaKm2(polys),
    cell: cellOf(c[0], c[1]),
    tri: null,
    points: [null, null],
  };
  shapes.set(polys, s);
  return s;
}

export class Mesh {
  constructor() {
    this.clear();
  }
  clear() {
    this.provs = [];
    this.lods = [0, 1, 2].map(() => Array.from({ length: CX * CY }, () => ({ s: [], dirty: true, bb: null })));
    this.tris = Array.from({ length: CX * CY }, () => ({ ids: new Set(), dirty: true, bb: null }));
    this.grid = new Map();
    this.adjCache = null;
    this.version = (this.version || 0) + 1;
  }
  meta(p) {
    const { bbox, cx, cy, area, cell } = shapeOf(p.polys);
    Object.assign(p, { bbox, cx, cy, area, cell });
  }
  squares(b, f) {
    // the 2 degree squares a box touches
    const y0 = Math.floor(b[1] / G),
      y1 = Math.floor(b[3] / G);
    for (let i = Math.floor(b[0] / G), n = Math.floor(b[2] / G); i <= n; i++)
      for (let j = y0; j <= y1; j++) f(i * 1000 + j);
  }
  index(p) {
    this.squares(p.bbox, k => {
      const l = this.grid.get(k);
      if (l) l.add(p.id);
      else this.grid.set(k, new Set([p.id]));
    });
  }
  load(W) {
    // decoded base world {arcs,L,R,provs}
    this.clear();
    this.provs = W.provs;
    const N = v => (v < 0 ? NONE : v);
    for (const p of this.provs) {
      this.meta(p);
      this.index(p);
      this.tris[p.cell].ids.add(p.id);
    }
    if (W.lines) {
      // this world was open before
      W.lines.forEach((cells, d) => cells.forEach((s, k) => Object.assign(this.lods[d][k], { s, shared: true })));
      return;
    }
    for (let i = 0; i < W.arcs.length; i++) {
      const a = W.arcs[i],
        l = N(W.L[i]),
        r = N(W.R[i]);
      if (l === NONE && r === NONE) continue;
      this.addLine(0, a, l, r);
      this.addLine(1, thin(a, 200), l, r);
      this.addLine(2, thin(a, 800), l, r);
    }
    W.lines = this.lods.map(cells => cells.map(c => ((c.shared = true), c.s)));
  }
  addLine(lod, a, l, r) {
    for (let i = 0; i + 3 < a.length; i += 2) this.addSeg(lod, a[i], a[i + 1], a[i + 2], a[i + 3], l, r);
  }
  addSeg(lod, ax, ay, bx, by, l, r) {
    if (artificial(ax, ay, bx, by)) return;
    const c = this.lods[lod][cellOf((ax + bx) / 2, (ay + by) / 2)];
    if (c.shared) own(c);
    c.s.push(ax, ay, bx, by, l, r);
    c.dirty = true;
  }
  // Provinces whose coast turns into a border, because new land fills the sea right up to it.
  coastsMet(changes) {
    const edges = new Set(),
      cells = new Set(),
      met = new Set();
    for (const [id, g] of changes) {
      if (this.provs[id]?.polys || !g?.polys?.length) continue;
      for (const k of cellsIn(polysBBox(g.polys))) cells.add(k);
      eachEdge(g.polys, (ax, ay, bx, by) => edges.add(edgeKey(key(bx, by), key(ax, ay))));
    }
    for (const k of cells) {
      const { s } = this.lods[0][k];
      for (let i = 0; i < s.length; i += 6) {
        const l = s[i + 4],
          r = s[i + 5];
        if ((l !== NONE && r !== NONE) || met.has(l) || met.has(r)) continue;
        const a = key(s[i], s[i + 1]),
          b = key(s[i + 2], s[i + 3]);
        if (edges.has(r === NONE ? edgeKey(a, b) : edgeKey(b, a))) met.add(r === NONE ? l : r);
      }
    }
    return met;
  }
  // changes: Map(id -> {polys,name,iso} | null). Ids past the end create provinces.
  replace(changes) {
    const S = new Set(changes.keys()),
      outside = new Map();
    this.version++;
    this.adjCache = null;
    for (const id of this.coastsMet(changes)) S.add(id);
    const cells = new Set(); // a line lies in the box of each province it borders, so only these can hold old lines
    for (const id of S) if (this.provs[id]?.polys) for (const k of cellsIn(this.provs[id].bbox)) cells.add(k);
    this.lods.forEach((list, lod) => {
      for (const k of cells) {
        const c = list[k];
        let from = 0;
        while (from < c.s.length && !S.has(c.s[from + 4]) && !S.has(c.s[from + 5])) from += 6;
        if (from === c.s.length) continue;
        if (c.shared) own(c);
        const s = c.s;
        let w = from;
        for (let i = from; i < s.length; i += 6) {
          const l = s[i + 4],
            r = s[i + 5];
          if (S.has(l) || S.has(r)) {
            if (lod === 0) {
              const a = key(s[i], s[i + 1]),
                b = key(s[i + 2], s[i + 3]);
              if (l !== NONE && !S.has(l)) outside.set(edgeKey(a, b), [l, s[i], s[i + 1], s[i + 2], s[i + 3]]);
              if (r !== NONE && !S.has(r)) outside.set(edgeKey(b, a), [r, s[i + 2], s[i + 3], s[i], s[i + 1]]);
            }
          } else {
            if (w !== i) for (let k = 0; k < 6; k++) s[w + k] = s[i + k];
            w += 6;
          }
        }
        s.length = w;
        c.dirty = true;
      }
    });
    for (const [id, g] of changes) {
      const old = this.provs[id];
      if (old && old.polys) {
        this.tris[old.cell].ids.delete(id);
        this.tris[old.cell].dirty = true;
        this.squares(old.bbox, k => this.grid.get(k)?.delete(id));
      }
      if (!g || !g.polys || !g.polys.length) {
        this.provs[id] = { id, name: g?.name ?? old?.name ?? '', iso: g?.iso ?? old?.iso ?? '', polys: null, area: 0 };
        continue;
      }
      const p = (this.provs[id] = {
        id,
        name: g.name ?? old?.name ?? 'New land',
        iso: g.iso ?? old?.iso ?? '',
        polys: g.polys,
      });
      this.meta(p);
      this.index(p);
      this.tris[p.cell].ids.add(id);
      this.tris[p.cell].dirty = true;
    }
    const mine = new Map();
    const each = f => {
      for (const id of S) {
        const p = this.provs[id];
        if (p?.polys) eachEdge(p.polys, (ax, ay, bx, by) => f(id, ax, ay, bx, by));
      }
    };
    each((id, ax, ay, bx, by) => mine.set(edgeKey(key(ax, ay), key(bx, by)), id));
    const add = (ax, ay, bx, by, l, r) => {
      for (let d = 0; d < 3; d++) this.addSeg(d, ax, ay, bx, by, l, r);
    };
    each((id, ax, ay, bx, by) => {
      const tw = edgeKey(key(bx, by), key(ax, ay)),
        m = mine.get(tw),
        o = outside.get(tw);
      if (m !== undefined) {
        if (id < m || (id === m && ax < bx)) add(ax, ay, bx, by, id, m);
      } else if (o) {
        outside.delete(tw);
        add(ax, ay, bx, by, id, o[0]);
      } else add(ax, ay, bx, by, id, NONE);
    });
    for (const [l, ax, ay, bx, by] of outside.values()) add(ax, ay, bx, by, l, NONE);
  }
  tri(id) {
    const p = this.provs[id].polys;
    return (shapeOf(p).tri ??= triangulate(p));
  }
  // The land of a province as weighted points [x, y, weight]*, for placing names.
  // flat: Mercator, else plain radians. One point per triangle.
  points(id, flat) {
    const s = shapeOf(this.provs[id].polys);
    return (s.points[+flat] ??= landPoints(this.tri(id), flat));
  }
  pick(lon, lat) {
    const x = lon * Q,
      y = lat * Q,
      l = this.grid.get(Math.floor(x / G) * 1000 + Math.floor(y / G));
    if (!l) return -1;
    for (const id of l) {
      const p = this.provs[id],
        b = p.bbox;
      if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && inPolys(p.polys, x, y)) return id;
    }
    return -1;
  }
  near(b) {
    // ids whose box meets [x0,y0,x1,y1] in grid units
    const o = new Set();
    if ((((b[2] - b[0]) / G) * (b[3] - b[1])) / G > 4000) {
      for (const p of this.provs)
        if (p?.polys && p.bbox[0] <= b[2] && p.bbox[2] >= b[0] && p.bbox[1] <= b[3] && p.bbox[3] >= b[1]) o.add(p.id);
      return o;
    }
    this.squares(b, k => {
      for (const id of this.grid.get(k) || []) {
        const q = this.provs[id].bbox;
        if (q[0] <= b[2] && q[2] >= b[0] && q[1] <= b[3] && q[3] >= b[1]) o.add(id);
      }
    });
    return o;
  }
  adj() {
    if (this.adjCache) return this.adjCache;
    const A = this.provs.map(() => new Set());
    for (const c of this.lods[0]) {
      const s = c.s;
      for (let i = 0; i < s.length; i += 6) {
        const l = s[i + 4],
          r = s[i + 5];
        if (l < LAKE && r < LAKE && l !== r) {
          A[l].add(r);
          A[r].add(l);
        }
      }
    }
    return (this.adjCache = A);
  }
}
const RAD = Math.PI / 180;
function landPoints({ v, i: I }, flat) {
  const step = I.length > 6000 ? 6 : 3,
    o = [];
  for (let i = 0; i < I.length; i += step) {
    const a = I[i] * 2,
      b = I[i + 1] * 2,
      c = I[i + 2] * 2,
      w = Math.abs((v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (v[b + 1] - v[a + 1])),
      lat = (v[a + 1] + v[b + 1] + v[c + 1]) / 3 / Q;
    if (w < 1 || lat < -84) continue;
    const x = ((v[a] + v[b] + v[c]) / 3 / Q) * RAD,
      y = lat * RAD;
    if (flat) o.push(x, view.mercY(lat), w / Math.cos(y));
    else o.push(x, y, w);
  }
  return Float64Array.from(o);
}
// Fewer points for drawing from far away, but never a gap longer than 3 degrees. a: flat ints
function thin(a, eps) {
  const n = a.length / 2;
  if (n < 3) return a;
  const keep = new Uint8Array(n),
    st = [0, n - 1];
  keep[0] = keep[n - 1] = 1;
  while (st.length) {
    const z = st.pop(),
      s = st.pop(),
      ax = a[s * 2],
      ay = a[s * 2 + 1],
      dx = a[z * 2] - ax,
      dy = a[z * 2 + 1] - ay,
      L = dx * dx + dy * dy;
    let md = eps * eps,
      mi = -1;
    for (let i = s + 1; i < z; i++) {
      const px = a[i * 2] - ax,
        py = a[i * 2 + 1] - ay;
      let t = L ? (px * dx + py * dy) / L : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = px - t * dx,
        ey = py - t * dy,
        d = ex * ex + ey * ey;
      if (d > md) {
        md = d;
        mi = i;
      }
    }
    if (mi < 0) continue;
    keep[mi] = 1;
    st.push(s, mi, mi, z);
  }
  const o = [a[0], a[1]];
  for (let i = 1; i < n; i++) {
    const x = a[i * 2],
      y = a[i * 2 + 1];
    if (keep[i] || Math.max(Math.abs(x - o[o.length - 2]), Math.abs(y - o[o.length - 1])) >= STEP * 0.9) o.push(x, y);
  }
  return o;
}
