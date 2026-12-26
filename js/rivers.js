// Rivers from terrain. Water floods inland from the coast over the lowest ground first, which gives every
// piece of land its way to the sea. The Earth data was made with this file, and it also runs in the page
// for random worlds and freshly raised land.

const DX = [1, 1, 0, -1, -1, -1, 0, 1],
  DY = [0, 1, 1, 1, 0, -1, -1, -1];
class Heap {
  // smallest key first, typed arrays so millions of cells stay cheap
  constructor(n) {
    this.k = new Float32Array(n);
    this.v = new Int32Array(n);
    this.n = 0;
  }
  push(k, v) {
    if (this.n >= this.k.length) {
      const a = new Float32Array(this.n * 2),
        b = new Int32Array(this.n * 2);
      a.set(this.k);
      b.set(this.v);
      this.k = a;
      this.v = b;
    }
    let i = this.n++;
    const K = this.k,
      V = this.v;
    while (i) {
      const p = (i - 1) >> 1;
      if (K[p] <= k) break;
      K[i] = K[p];
      V[i] = V[p];
      i = p;
    }
    K[i] = k;
    V[i] = v;
  }
  pop() {
    const K = this.k,
      V = this.v,
      top = V[0],
      n = --this.n;
    this.key = K[0];
    if (n) {
      const k = K[n],
        v = V[n];
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && K[c + 1] < K[c]) c++;
        if (K[c] >= k) break;
        K[i] = K[c];
        V[i] = V[c];
        i = c;
      }
      K[i] = k;
      V[i] = v;
    }
    return top;
  }
}
export const hash = i => {
  let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};

/* g: { w, h, x0, y0, dx, dy (degrees per cell, y runs south), wrap, land: Uint8Array, elev: Float32Array,
        wet: Float32Array (0 to 1), sinks?: [cell],
        wall?: Uint8Array (dry cells that are no way out), burn?: Uint8Array (1 where a surveyed river runs), ox?, oy?: exact position inside those cells,
        link?: Uint8Array (bit d set: the river continues to neighbour d), down?: Int32Array (cell it must flow to, or -1) }
   min: smallest flow, in km2 of fully wet land, that still draws a stream.
   Returns { lines: [{ basin, pts: [lon, lat, ...], flow: [per point] }], basins: Map(id -> { area, near:Set }) } */
export function drain(g, min) {
  const { w, h, land, elev, wet, burn, link, down } = g,
    N = w * h,
    up = new Int32Array(N).fill(-2),
    basin = new Int32Array(N),
    order = new Int32Array(N),
    q = new Heap(1 << 18);
  let no = 0;
  const near = (i, d) => {
    const x = (i % w) + DX[d],
      y = ((i / w) | 0) + DY[d];
    if (y < 0 || y >= h) return -1;
    if (x < 0) return g.wrap ? y * w + w - 1 : -1;
    if (x >= w) return g.wrap ? y * w : -1;
    return y * w + x;
  };
  const key = i => (burn && burn[i] ? elev[i] * 0.004 : elev[i]);
  for (let i = 0; i < N; i++) {
    if (!land[i]) continue;
    let sea = false;
    for (let d = 0; d < 8 && !sea; d += 2) {
      const n = near(i, d);
      sea = n < 0 ? !g.wrap : !land[n] && !g.wall?.[n];
    }
    if (sea) {
      up[i] = -1;
      basin[i] = i + 1;
      q.push(key(i) + 0.01, i);
    }
  }
  for (const i of g.sinks || [])
    if (land[i] && up[i] === -2) {
      up[i] = -1;
      basin[i] = i + 1;
      q.push(key(i), i);
    }
  const claim = (i, n, k) => {
    up[n] = i;
    basin[n] = basin[i];
    q.push(Math.max(key(n), k + 1e-4), n);
  };
  const spread = () => {
    while (q.n) {
      const i = q.pop(),
        k = q.key;
      order[no++] = i;
      for (let d = 0; d < 8; d++) {
        const n = near(i, d);
        if (n < 0 || !land[n] || up[n] !== -2) continue;
        if (d & 1) {
          const a = near(i, d - 1),
            b = near(i, (d + 1) & 7);
          if (a >= 0 && b >= 0 && !land[a] && !land[b]) continue;
        }
        if (burn && burn[n]) {
          if (down[n] >= 0 ? down[n] !== i : burn[i] && !((link[i] >> d) & 1)) continue;
        }
        claim(i, n, k);
      }
    }
  };
  spread();
  if (burn)
    for (let i = 0; i < N; i++)
      if (land[i] && up[i] === -2)
        for (let d = 0; d < 8; d++) {
          const n = near(i, d);
          if (n >= 0 && up[n] !== -2 && land[n]) {
            claim(n, i, elev[i]);
            spread();
            break;
          }
        }
  const acc = new Float32Array(N),
    size = new Map();
  const area = y => 12364 * g.dx * g.dy * Math.cos(((g.y0 - (y + 0.5) * g.dy) * Math.PI) / 180);
  for (let k = no - 1; k >= 0; k--) {
    const i = order[k],
      a = area((i / w) | 0);
    acc[i] += a * wet[i];
    if (up[i] >= 0) acc[up[i]] += acc[i];
    size.set(basin[i], (size.get(basin[i]) || 0) + a);
  }
  // follow every river from its mouth, always along the bigger branch; the smaller ones start lines of their own
  const kids = new Map();
  for (let k = 0; k < no; k++) {
    const i = order[k];
    if (acc[i] < min) continue;
    const p = up[i],
      l = kids.get(p);
    if (l) l.push(i);
    else kids.set(p, [i]);
  }
  const lines = [],
    basins = new Map(),
    at = i => {
      const x = i % w,
        y = (i / w) | 0;
      return g.ox && burn[i]
        ? [g.x0 + (x + g.ox[i]) * g.dx, g.y0 - (y + g.oy[i]) * g.dy]
        : [g.x0 + (x + 0.5 + (hash(i) - 0.5) * 0.7) * g.dx, g.y0 - (y + 0.5 + (hash(i + N) - 0.5) * 0.7) * g.dy];
    };
  const stack = (kids.get(-1) || []).map(i => [-1, i]);
  while (stack.length) {
    let [from, i] = stack.pop();
    const cells = from >= 0 ? [from] : [];
    const id = basin[i];
    for (;;) {
      cells.push(i);
      const l = kids.get(i);
      if (!l) break;
      let b = l[0];
      for (const c of l) if (acc[c] > acc[b]) b = c;
      for (const c of l) if (c !== b) stack.push([i, c]);
      i = b;
    }
    if (cells.length < 3) continue;
    const pts = [],
      flow = [];
    let lx = null;
    for (const c of cells) {
      const p = at(c);
      if (lx !== null) {
        if (p[0] - lx > 180) p[0] -= 360;
        else if (p[0] - lx < -180) p[0] += 360;
      }
      lx = p[0];
      pts.push(p);
      flow.push(acc[c]);
    }
    if (from >= 0) flow[0] = flow[1];
    lines.push({ basin: id, ...soft(pts, flow) });
    if (!basins.has(id)) basins.set(id, { area: size.get(id), near: new Set() });
  }
  for (let i = 0; i < N; i++) {
    const a = basin[i];
    if (!a || !basins.has(a)) continue;
    for (const d of [0, 1, 2, 3]) {
      const n = near(i, d),
        b = n < 0 ? 0 : basin[n];
      if (b && b !== a && basins.has(b)) {
        basins.get(a).near.add(b);
        basins.get(b).near.add(a);
      }
    }
  }
  return { lines, basins };
}
function soft(p, f) {
  // round the corners twice, ends stay put
  for (let r = 0; r < 2; r++) {
    const q = [p[0]],
      g = [f[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i],
        b = p[i + 1];
      if (i) {
        q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        g.push(f[i]);
      }
      if (i < p.length - 2) {
        q.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
        g.push(f[i + 1]);
      }
    }
    q.push(p.at(-1));
    g.push(f.at(-1));
    p = q;
    f = g;
  }
  return { pts: p, flow: f };
}
/* A colour number for every basin, so that neighbours never match. */
export function colorBasins(basins, colors = 9) {
  const out = new Map();
  for (const [id, b] of [...basins].sort((a, z) => z[1].area - a[1].area)) {
    const used = new Array(colors).fill(0);
    for (const n of b.near) {
      const c = out.get(n);
      if (c === undefined) continue;
      used[c] += 10;
      used[(c + 1) % colors] += 2;
      used[(c + colors - 1) % colors] += 2;
    }
    let best = 0,
      s = Infinity;
    for (let c = 0; c < colors; c++) {
      const v = used[c] + hash(id * 31 + c) * 3;
      if (v < s) {
        s = v;
        best = c;
      }
    }
    out.set(id, best);
  }
  return out;
}
/* Flow to a drawing class 0 (brook) to 15 (Amazon). */
export const flowClass = (f, min) => Math.max(0, Math.min(15, Math.round(Math.log2(f / min) * 1.35)));

/* Lines -> [ax, ay, bx, by, class, colour]* in map units, ready for the graphics card. */
export function segments(list, Q = 1e4) {
  let n = 0,
    k = 0;
  for (const l of list) n += Math.max(0, (l.p.length >> 1) - 1);
  const o = new Float32Array(n * 6);
  for (const { p, c, color } of list)
    for (let i = 0; i + 3 < p.length; i += 2, k += 6) {
      o[k] = p[i] * Q;
      o[k + 1] = p[i + 1] * Q;
      o[k + 2] = p[i + 2] * Q;
      o[k + 3] = p[i + 3] * Q;
      o[k + 4] = c[i / 2 + 1];
      o[k + 5] = color;
    }
  return o;
}

export function toLines(r, min) {
  const col = colorBasins(r.basins);
  return r.lines.map(l => ({ color: col.get(l.basin), p: l.pts.flat(), c: l.flow.map(f => flowClass(f, min)) }));
}

/* Compact file form: varints, points as differences in 1/500 degree. */
export const RQ = 500;
export function decodeRivers(s) {
  const b = Uint8Array.from(atob(s), c => c.charCodeAt(0));
  let i = 0;
  const u = () => {
      let v = 0,
        k = 0,
        x;
      do {
        x = b[i++];
        v |= (x & 127) << k;
        k += 7;
      } while (x & 128);
      return v;
    },
    z = () => {
      const v = u();
      return (v >>> 1) ^ -(v & 1);
    };
  const out = [],
    n = u();
  let x = 0,
    y = 0;
  for (let l = 0; l < n; l++) {
    const color = u(),
      m = u(),
      p = [],
      c = [];
    while (c.length < m) {
      const cls = u(),
        run = u();
      for (let r = 0; r < run; r++) c.push(cls);
    }
    for (let k = 0; k < m; k++) {
      x += z();
      y += z();
      p.push(x / RQ, y / RQ);
    }
    out.push({ color, p, c });
  }
  return out;
}
