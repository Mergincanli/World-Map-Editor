// Invented worlds: noise continents, Voronoi provinces with ragged shared edges, countries grown over land.
import { key, edgeKey, ringArea, cut, polysAreaKm2, polysBBox, inPolys, Q } from './geo.js';
import { newNation, commitGeom, M } from './model.js';

export function rng(seed) {
  let s = 1779033703 ^ seed;
  return () => {
    s = Math.imul(s ^ (s >>> 16), 2246822507);
    s = Math.imul(s ^ (s >>> 13), 3266489909);
    return ((s ^= s >>> 16) >>> 0) / 4294967296;
  };
}
export function noise3(seed) {
  const r = rng(seed),
    p = new Uint8Array(512);
  const a = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  for (let i = 0; i < 512; i++) p[i] = a[i & 255];
  const f = t => t * t * t * (t * (t * 6 - 15) + 10),
    l = (t, a, b) => a + t * (b - a),
    g = (h, x, y, z) => {
      h &= 15;
      const u = h < 8 ? x : y,
        v = h < 4 ? y : h === 12 || h === 14 ? x : z;
      return (h & 1 ? -u : u) + (h & 2 ? -v : v);
    };
  return (x, y, z) => {
    const X = Math.floor(x) & 255,
      Y = Math.floor(y) & 255,
      Z = Math.floor(z) & 255;
    x -= Math.floor(x);
    y -= Math.floor(y);
    z -= Math.floor(z);
    const u = f(x),
      v = f(y),
      w = f(z),
      A = p[X] + Y,
      AA = p[A] + Z,
      AB = p[A + 1] + Z,
      B = p[X + 1] + Y,
      BA = p[B] + Z,
      BB = p[B + 1] + Z;
    return l(
      w,
      l(v, l(u, g(p[AA], x, y, z), g(p[BA], x - 1, y, z)), l(u, g(p[AB], x, y - 1, z), g(p[BB], x - 1, y - 1, z))),
      l(
        v,
        l(u, g(p[AA + 1], x, y, z - 1), g(p[BA + 1], x - 1, y, z - 1)),
        l(u, g(p[AB + 1], x, y - 1, z - 1), g(p[BB + 1], x - 1, y - 1, z - 1)),
      ),
    );
  };
}
const RAD = Math.PI / 180;

export function heights({ seed, land, size }) {
  // terrain height at lon/lat, 0 = sea level
  const n = noise3(seed),
    m = noise3(seed + 99),
    f = [0.9, 1.35, 2.1][size ?? 1];
  const raw = (lon, lat) => {
    const c = Math.cos(lat * RAD),
      x = c * Math.cos(lon * RAD) + 5,
      y = c * Math.sin(lon * RAD) + 5,
      z = Math.sin(lat * RAD) + 5;
    let v = 0,
      a = 1,
      q = f;
    const wx = m(x * 2, y * 2, z * 2) * 0.35;
    for (let i = 0; i < 6; i++) {
      v += a * n((x + wx) * q, (y + wx) * q, (z - wx) * q);
      a *= 0.52;
      q *= 2.03;
    }
    const ridge = 1 - Math.abs(m(x * 2.6, y * 2.6, z * 2.6)) * 2.4;
    return v - Math.max(0, (Math.abs(lat) - 66) / 20) * 0.5 + Math.max(0, ridge) * 0.16;
  };
  const s = [];
  const r = rng(seed + 5);
  for (let i = 0; i < 6000; i++) s.push(raw(r() * 360 - 180, Math.asin(r() * 2 - 1) / RAD));
  s.sort((a, b) => a - b);
  const sea = s[Math.floor(s.length * (1 - land))];
  return {
    at: (lon, lat) => raw(lon, lat) - sea,
    rough: (lon, lat) => {
      const c = Math.cos(lat * RAD);
      return m(c * Math.cos(lon * RAD) * 9 + 7, c * Math.sin(lon * RAD) * 9 + 7, Math.sin(lat * RAD) * 9 + 7);
    },
  };
}

const CULT = [
  {
    a: ['Ka', 'Tor', 'Vel', 'Bran', 'Dor', 'Hal', 'Mor', 'Skar', 'Ul', 'Gar', 'Eld', 'Thal'],
    b: ['dan', 'gar', 'mark', 'heim', 'vik', 'land', 'holt', 'dal', 'stad', 'fell'],
  },
  {
    a: ['Ama', 'Ori', 'Sela', 'Cara', 'Vio', 'Lumi', 'Tera', 'Isa', 'Ela', 'Mari', 'Avi', 'Solen'],
    b: ['ra', 'nia', 'lia', 'dora', 'via', 'zza', 'ne', 'mora', 'tica', 'ssa'],
  },
  {
    a: ['Zha', 'Qir', 'Kho', 'Sar', 'Ash', 'Nur', 'Bal', 'Tash', 'Mer', 'Jal', 'Yaz', 'Dur'],
    b: ['istan', 'abad', 'kand', 'azar', 'ium', 'esh', 'oum', 'ira', 'ath', 'an'],
  },
  {
    a: ['Shen', 'Hai', 'Lin', 'Tou', 'Kyo', 'Ming', 'Ryu', 'Nam', 'Jin', 'Sho', 'Bao', 'Xi'],
    b: ['zhou', 'kai', 'jima', 'guo', 'ho', 'ran', 'yang', 'tani', 'wei', 'do'],
  },
  {
    a: ['Oku', 'Mba', 'Zan', 'Kili', 'Uru', 'Nda', 'Tembo', 'Sabi', 'Awa', 'Lua', 'Koro', 'Bena'],
    b: ['ma', 'ndi', 'wa', 'be', 'ngo', 'ra', 'shi', 'kwe', 'lani', 'zi'],
  },
];
export const makeName = (r, c = CULT[Math.floor(r() * CULT.length)]) => {
  const n = c.a[Math.floor(r() * c.a.length)] + c.b[Math.floor(r() * c.b.length)];
  return n.replace(/(.)\1\1/g, '$1$1').replace(/aa/g, 'a');
};
const TITLES = [
  '',
  '',
  '',
  '',
  'Kingdom of ',
  'Republic of ',
  'Empire of ',
  'Free ',
  'United ',
  'Greater ',
  'Union of ',
];

export function generate(o) {
  // -> { W: world for the mesh, relief canvas, assign() }
  const { seed } = o,
    r = rng(seed),
    H = heights(o),
    pts = [],
    N = 7000;
  for (let i = 0; i < N; i++) {
    const z = ((i + 0.5) / N) * 1.96 - 0.98,
      lat = Math.asin(z) / RAD,
      lon = ((i * 137.50776405) % 360) - 180;
    pts.push([lon + ((r() - 0.5) * 2.6) / Math.max(0.2, Math.cos(lat * RAD)), lat + (r() - 0.5) * 2.2]);
  }
  const all = pts.slice(),
    src = pts.map((_, i) => i);
  pts.forEach((p, i) => {
    if (p[0] < -150) {
      all.push([p[0] + 360, p[1]]);
      src.push(i);
    }
    if (p[0] > 150) {
      all.push([p[0] - 360, p[1]]);
      src.push(i);
    }
  });
  const vor = d3.Delaunay.from(all).voronoi([-180, -90, 180, 90]),
    isLand = pts.map(p => Math.abs(p[1]) < 84 && H.at(...p) > 0),
    cells = new Map();
  const near = new Map(),
    snap = (x, y) => {
      const a = Math.round(x * Q),
        b = Math.round(y * Q),
        k = key(Math.round(a / 4), Math.round(b / 4));
      let v = near.get(k);
      if (!v) near.set(k, (v = [a, b]));
      return v;
    };
  const rough = (a, b) => {
    const f = key(...a) < key(...b),
      s = f ? a : b,
      e = f ? b : a,
      out = [];
    const go = (p, q, d) => {
      const dx = q[0] - p[0],
        dy = q[1] - p[1],
        c = Math.max(0.2, Math.cos(((p[1] + q[1]) / 2 / Q) * RAD)),
        L = Math.hypot(dx * c, dy);
      if (d <= 0 || L < 700 || (Math.abs(p[0]) >= 1799990 && Math.abs(q[0]) >= 1799990)) {
        out.push(q);
        return;
      }
      const mx = (p[0] + q[0]) / 2,
        my = (p[1] + q[1]) / 2,
        k = H.rough(mx / Q + d * 7, my / Q) * 0.34;
      const m = [Math.round(mx - (dy * k) / c), Math.round(my + dx * c * k)];
      go(p, m, d - 1);
      go(m, q, d - 1);
    };
    go(s, e, 4);
    const l = [s, ...out];
    return f ? l : l.reverse();
  };
  const cache = new Map();
  for (let i = 0; i < all.length; i++) {
    const id = src[i];
    if (!isLand[id]) continue;
    const c = vor.cellPolygon(i);
    if (!c) continue;
    const ring = c
      .slice(0, -1)
      .map(p => snap(p[0], p[1]))
      .filter((p, k, a) => p !== a[(k + a.length - 1) % a.length]);
    if (ring.length < 3) continue;
    let ar = 0;
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % ring.length];
      ar += p[0] * q[1] - q[0] * p[1];
    });
    if (ar < 0) ring.reverse();
    const fl = [];
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k],
        b = ring[(k + 1) % ring.length],
        ka = key(...a),
        kb = key(...b),
        kk = ka < kb ? edgeKey(ka, kb) : edgeKey(kb, ka);
      let l = cache.get(kk);
      if (!l) {
        l = rough(a, b);
        cache.set(kk, l);
      }
      const seq = l[0] === a || (l[0][0] === a[0] && l[0][1] === a[1]) ? l : l.slice().reverse();
      for (let q = 0; q < seq.length - 1; q++) {
        const x = seq[q];
        if (fl.length < 2 || fl.at(-2) !== x[0] || fl.at(-1) !== x[1]) fl.push(x[0], x[1]);
      }
    }
    const ri = Int32Array.from(fl);
    if (ri.length < 6 || ringArea(ri) < 1000) continue;
    const e = cells.get(id);
    if (e) e.push([ri]);
    else cells.set(id, [[ri]]);
  }
  const cult = noise3(seed + 31),
    provs = [],
    back = [];
  for (const [id, polys] of cells) {
    const p = pts[id],
      c = CULT[Math.abs(Math.floor(cult(p[0] / 34 + 9, p[1] / 34 + 9, 1.5) * 9)) % CULT.length];
    provs.push({ id: provs.length, name: makeName(r, c), iso: 'GEN', polys });
    back.push(id);
  }
  return {
    provs,
    height: H,
    r,
    cult: p => CULT[Math.abs(Math.floor(cult(p.cx / 34 + 9, p.cy / 34 + 9, 1.5) * 9)) % CULT.length],
  };
}

export function reliefCanvas(H) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const x = c.getContext('2d'),
    im = x.createImageData(1024, 512);
  c.heights = new Float32Array(1024 * 512);
  for (let j = 0; j < 512; j++)
    for (let i = 0; i < 1024; i++) {
      const h = H.at(((i + 0.5) / 1024) * 360 - 180, 90 - ((j + 0.5) / 512) * 180),
        v = h > 0 ? Math.min(255, 18 + Math.pow(h, 1.25) * 170) : 0,
        k = (j * 1024 + i) * 4;
      c.heights[k / 4] = h;
      im.data[k] = im.data[k + 1] = im.data[k + 2] = v;
      im.data[k + 3] = 255;
    }
  x.putImageData(im, 0, 0);
  return c;
}

export function populate(g, count) {
  // grow countries from random seats, big and small
  const r = rng(g.seed + 77),
    P = M.mesh.provs,
    A = M.mesh.adj(),
    ids = P.filter(p => p?.polys).map(p => p.id);
  if (!ids.length) return;
  const seats = [],
    tries = count * 30;
  for (let i = 0; i < tries && seats.length < count; i++) {
    const id = ids[Math.floor(r() * ids.length)],
      p = P[id];
    if (
      seats.some(s => {
        const q = P[s.id],
          dx = Math.abs(p.cx - q.cx);
        return Math.hypot(Math.min(dx, 360 - dx) * Math.cos(p.cy * RAD), p.cy - q.cy) < 5;
      })
    )
      continue;
    seats.push({ id, w: 0.35 + r() * r() * 2.6 });
  }
  const best = new Float64Array(P.length).fill(Infinity),
    own = new Int32Array(P.length).fill(-1),
    heap = [];
  const push = (c, i, s) => {
      heap.push([c, i, s]);
      let k = heap.length - 1;
      while (k) {
        const u = (k - 1) >> 1;
        if (heap[u][0] <= heap[k][0]) break;
        [heap[u], heap[k]] = [heap[k], heap[u]];
        k = u;
      }
    },
    pop = () => {
      const t = heap[0],
        l = heap.pop();
      if (heap.length) {
        heap[0] = l;
        let k = 0;
        for (;;) {
          let m = k;
          for (const c of [k * 2 + 1, k * 2 + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]];
          k = m;
        }
      }
      return t;
    };
  seats.forEach((s, i) => {
    best[s.id] = 0;
    push(0, s.id, i);
  });
  while (heap.length) {
    const [c, i, s] = pop();
    if (c > best[i] || own[i] >= 0) continue;
    own[i] = s;
    for (const n of A[i]) {
      const h = g.height.at(P[n].cx, P[n].cy),
        d = c + (1 + r() * 1.4 + Math.max(0, h - 0.35) * 5) / seats[s].w;
      if (d < best[n]) {
        best[n] = d;
        push(d, n, s);
      }
    }
  }
  for (const i of ids)
    if (own[i] < 0) {
      let bd = 1e9;
      seats.forEach((s, k) => {
        const q = P[s.id],
          dx = Math.abs(P[i].cx - q.cx),
          d = Math.hypot(Math.min(dx, 360 - dx) * Math.cos(q.cy * RAD), P[i].cy - q.cy) / Math.sqrt(seats[k].w);
        if (d < bd) {
          bd = d;
          own[i] = k;
        }
      });
    }
  const PC = [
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
    ],
    nb = seats.map(() => new Set());
  for (const i of ids) for (const n of A[i]) if (own[i] !== own[n]) nb[own[i]].add(own[n]);
  const col = [];
  seats.forEach((s, i) => {
    const used = new Set([...nb[i]].map(k => col[k])),
      f = PC.filter(c => !used.has(c));
    col[i] = (f.length ? f : PC)[Math.floor(r() * (f.length || PC.length))];
  });
  const map = seats.map((s, i) =>
    newNation({ name: TITLES[Math.floor(r() * TITLES.length)] + makeName(r, g.cult(P[s.id])), color: col[i] }),
  );
  for (const i of ids) M.owner[i] = map[own[i]];
}

/* Break freshly raised land into provinces, so the brush has something to paint. */
export function divide(ids, each = 42000) {
  const made = [],
    r = rng(Math.floor(Math.random() * 1e9)),
    cult = CULT[Math.floor(r() * CULT.length)];
  for (const id of ids) {
    const p = M.mesh.provs[id],
      n = Math.min(140, Math.round(p.area / each));
    if (n < 2) {
      p.name = makeName(r, cult);
      M.custom.get(id).name = p.name;
      made.push(id);
      continue;
    }
    const b = p.bbox,
      c = Math.max(0.2, Math.cos(p.cy * RAD)),
      pts = []; // evenly spread seats, best of a few tries each
    while (pts.length < n) {
      let best = null,
        bd = -1;
      for (let t = 0, k = 0; k < 8 && t < 400; t++) {
        const x = b[0] + r() * (b[2] - b[0]),
          y = b[1] + r() * (b[3] - b[1]);
        if (!inPolys(p.polys, x, y)) continue;
        k++;
        let d = Infinity;
        for (const q of pts) d = Math.min(d, Math.hypot((q[0] / c - x) * c, q[1] - y));
        if (d > bd) {
          bd = d;
          best = [x * c, y];
        }
      }
      if (!best) break;
      pts.push(best);
    }
    if (pts.length < 2) {
      made.push(id);
      continue;
    }
    const w = Math.max(b[2] - b[0], b[3] - b[1]) * 4,
      mx = ((b[0] + b[2]) / 2) * c,
      my = (b[1] + b[3]) / 2;
    for (let k = 0; k < 12; k++) pts.push([mx + Math.cos(k * 0.5236) * w, my + Math.sin(k * 0.5236) * w]);
    const D = d3.Delaunay.from(pts),
      V = D.voronoi([mx - w * 3, my - w * 3, mx + w * 3, my + w * 3]),
      C = V.circumcenters,
      at = t => [Math.round(C[t * 2] / c), Math.round(C[t * 2 + 1])],
      chords = [];
    const jag = (a, z, d) => {
      const dx = z[0] - a[0],
        dy = z[1] - a[1],
        L = Math.hypot(dx * c, dy);
      if (d <= 0 || L < 700) return [z];
      const k = (r() - 0.5) * 0.42,
        m = [Math.round((a[0] + z[0]) / 2 - (dy * k) / c), Math.round((a[1] + z[1]) / 2 + dx * c * k)];
      return [...jag(a, m, d - 1), ...jag(m, z, d - 1)];
    };
    for (let e = 0; e < D.halfedges.length; e++) {
      const f = D.halfedges[e];
      if (f <= e) continue;
      const a = at(Math.floor(e / 3)),
        z = at(Math.floor(f / 3));
      if (a[0] === z[0] && a[1] === z[1]) continue;
      if (
        Math.max(a[0], z[0]) < b[0] ||
        Math.min(a[0], z[0]) > b[2] ||
        Math.max(a[1], z[1]) < b[1] ||
        Math.min(a[1], z[1]) > b[3]
      )
        continue;
      chords.push({ pts: Int32Array.from([a, ...jag(a, z, 5)].flat()), closed: false });
    }
    if (!chords.length) {
      made.push(id);
      continue;
    }
    const provs = new Map();
    for (const q of M.mesh.near(polysBBox(p.polys))) provs.set(q, M.mesh.provs[q].polys);
    const res = cut(provs, chords, q => q === id),
      ch = new Map();
    for (const [q, polys] of res.noded) {
      const o = M.mesh.provs[q];
      ch.set(q, { polys, name: o.name, iso: o.iso });
    }
    const parts = (res.pieces.get(id) || []).map(x => x.poly).sort((x, y) => polysAreaKm2([y]) - polysAreaKm2([x])),
      keep = parts.filter((x, i) => i < 1 || polysAreaKm2([x]) > each * 0.06),
      rest = parts.filter(x => !keep.includes(x)),
      groups = keep.map(x => [x]);
    for (const x of rest) {
      const m = polysBBox([x]),
        cx = (m[0] + m[2]) / 2,
        cy = (m[1] + m[3]) / 2;
      let bi = 0,
        bd = Infinity;
      groups.forEach((g, i) => {
        const q = polysBBox([g[0]]),
          d = Math.hypot((q[0] + q[2]) / 2 - cx, (q[1] + q[3]) / 2 - cy);
        if (d < bd) {
          bd = d;
          bi = i;
        }
      });
      groups[bi].push(x);
    } // slivers join a neighbour
    let nid = M.mesh.provs.length;
    if (!groups.length) {
      made.push(id);
      continue;
    }
    groups.forEach((g, i) => {
      const k = i ? nid++ : id;
      ch.set(k, { polys: g, name: makeName(r, cult), iso: 'NEW' });
      M.owner[k] = M.owner[id];
      M.ov[k] = 0;
      made.push(k);
    });
    commitGeom(ch);
  }
  return made;
}
