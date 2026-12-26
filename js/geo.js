// Geometry core. All map geometry lives on an integer grid (1e-4 degrees) so that
// neighbouring provinces share exactly the same vertices, before and after a cut.
// A province is a list of polygons, a polygon is a list of rings, a ring is a flat
// Int32Array [x0,y0,x1,y1,...] without a closing point. The interior is always on the left.

export const Q = 1e4;
const K = 4194304,
  OX = 2000000,
  OY = 1000000;
export const key = (x, y) => (x + OX) * K + (y + OY);
export const keyX = k => Math.floor(k / K) - OX;
export const keyY = k => (k % K) - OY;
export const edgeKey = (a, b) => a + ':' + b;

export function ringArea(r) {
  let s = 0;
  for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) s += r[j] * r[i + 1] - r[i] * r[j + 1];
  return s / 2;
}
export function reverseRing(r) {
  const n = r.length,
    o = new Int32Array(n);
  for (let i = 0; i < n; i += 2) {
    o[i] = r[n - 2 - i];
    o[i + 1] = r[n - 1 - i];
  }
  return o;
}
export function polysBBox(polys) {
  let a = Infinity,
    b = Infinity,
    c = -Infinity,
    d = -Infinity;
  for (const p of polys) {
    const r = p[0];
    for (let i = 0; i < r.length; i += 2) {
      const x = r[i],
        y = r[i + 1];
      if (x < a) a = x;
      if (x > c) c = x;
      if (y < b) b = y;
      if (y > d) d = y;
    }
  }
  return [a, b, c, d];
}
export function inRing(r, x, y) {
  let c = false;
  for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
    const yi = r[i + 1],
      yj = r[j + 1];
    if (yi > y !== yj > y && x < ((r[j] - r[i]) * (y - yi)) / (yj - yi) + r[i]) c = !c;
  }
  return c;
}
export function inPoly(p, x, y) {
  if (!inRing(p[0], x, y)) return false;
  for (let i = 1; i < p.length; i++) if (inRing(p[i], x, y)) return false;
  return true;
}
export function inPolys(ps, x, y) {
  for (const p of ps) if (inPoly(p, x, y)) return true;
  return false;
}

// Land area in square kilometres (spherical).
const RAD = Math.PI / 180;
export function polysAreaKm2(polys) {
  let t = 0;
  for (const p of polys)
    for (const r of p) {
      let s = 0;
      for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2)
        s += ((r[i] - r[j]) / Q) * RAD * (2 + Math.sin((r[j + 1] / Q) * RAD) + Math.sin((r[i + 1] / Q) * RAD));
      t -= s;
    }
  return (Math.abs(t) * 6371 * 6371) / 2;
}

// A point strictly inside a polygon, by scanline.
export function repPoint(p) {
  const [, y0, , y1] = polysBBox([p]);
  let best = null,
    bw = -1;
  for (const f of [0.5, 0.37, 0.63, 0.21, 0.79]) {
    const y = y0 + (y1 - y0) * f + 0.137,
      xs = [];
    for (const r of p)
      for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2)
        if (r[i + 1] > y !== r[j + 1] > y) xs.push(((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]);
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2)
      if (xs[i + 1] - xs[i] > bw) {
        bw = xs[i + 1] - xs[i];
        best = [(xs[i] + xs[i + 1]) / 2, y];
      }
    if (best && f === 0.37) break;
  }
  return best || [p[0][0], p[0][1]];
}

export function quantizeLine(pts) {
  // [[lon,lat],...] in degrees -> flat ints without repeats
  const o = [];
  for (const [x, y] of pts) {
    const a = Math.round(x * Q),
      b = Math.round(y * Q);
    if (!o.length || o[o.length - 2] !== a || o[o.length - 1] !== b) o.push(a, b);
  }
  return o;
}

// Walk directed half-edges (interior on the left) into closed rings, always turning as far
// left as possible, then sort holes into the smallest outer ring that contains them.
export function traceFaces(edges) {
  // edges: flat [x0,y0,x1,y1,tag, ...]
  const n = edges.length / 5,
    out = new Map();
  for (let i = 0; i < n; i++) {
    const k = key(edges[i * 5], edges[i * 5 + 1]);
    const l = out.get(k);
    if (l) l.push(i);
    else out.set(k, [i]);
  }
  const used = new Uint8Array(n),
    outer = [],
    holes = [];
  for (let s = 0; s < n; s++) {
    if (used[s]) continue;
    const ring = [],
      tags = new Set();
    let e = s,
      ok = false;
    for (let guard = 0; guard <= n; guard++) {
      used[e] = 1;
      const o = e * 5,
        ux = edges[o],
        uy = edges[o + 1],
        vx = edges[o + 2],
        vy = edges[o + 3];
      ring.push(ux, uy);
      if (edges[o + 4]) tags.add(edges[o + 4]);
      const l = out.get(key(vx, vy));
      let next = -1;
      if (l) {
        if (l.length === 1) next = l[0];
        else {
          // first outgoing edge met when turning clockwise from the way back
          const bx = ux - vx,
            by = uy - vy;
          let bestA = Infinity;
          for (const c of l) {
            if (used[c] && c !== s) continue;
            const dx = edges[c * 5 + 2] - vx,
              dy = edges[c * 5 + 3] - vy;
            let a = Math.atan2(bx * dy - by * dx, bx * dx + by * dy);
            a = -a;
            if (a <= 1e-12) a += Math.PI * 2;
            if (a < bestA) {
              bestA = a;
              next = c;
            }
          }
        }
      }
      if (next === s) {
        ok = true;
        break;
      }
      if (next < 0 || used[next]) break;
      e = next;
    }
    if (!ok || ring.length < 6) continue;
    const r = Int32Array.from(ring),
      a = ringArea(r);
    if (a > 0.5) outer.push({ r, a, tags, holes: [] });
    else if (a < -0.5) holes.push({ r, a: -a, tags });
  }
  outer.sort((p, q) => p.a - q.a);
  for (const h of holes) {
    for (const o of outer) {
      if (o.a <= h.a) continue;
      let inside = 0,
        tried = 0;
      for (let i = 0; i < h.r.length && tried < 5; i += Math.max(2, 2 * Math.floor(h.r.length / 10))) {
        const j = (i + 2) % h.r.length,
          mx = (h.r[i] + h.r[j]) / 2 + 0.013,
          my = (h.r[i + 1] + h.r[j + 1]) / 2 + 0.017;
        tried++;
        if (inRing(o.r, mx, my)) inside++;
      }
      if (inside * 2 > tried) {
        o.holes.push(h.r);
        for (const t of h.tags) o.tags.add(t);
        break;
      }
    }
  }
  return outer.map(o => ({ poly: [o.r, ...o.holes], tags: o.tags, area: o.a }));
}

function segHit(ax, ay, bx, by, cx, cy, dx, dy) {
  // proper or touching crossing of ab with cd
  const rx = bx - ax,
    ry = by - ay,
    sx = dx - cx,
    sy = dy - cy,
    den = rx * sy - ry * sx;
  if (den === 0) return null;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / den,
    u = ((cx - ax) * ry - (cy - ay) * rx) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return [t, u];
}

/* Cut provinces along chords.
   provs: Map(id -> polys); chords: [{pts: flat ints, closed: bool}] (closed ones counter-clockwise).
   Returns { noded: Map(id -> polys with the crossing points inserted),
             pieces: Map(id -> [{poly, side}]) for provinces a chord really divides,
             seaEdges: chord edges that lie on no province (for raising land) }
   side: 1 left of the chord (inside a closed one), -1 right of it, 0 not touched by a chord. */
export function cut(provs, chords, allow = () => true) {
  // chord segments + a uniform grid over them
  const seg = [];
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const c of chords) {
    const p = c.pts,
      n = p.length;
    for (let i = 0; i + 3 < n || (c.closed && i + 1 < n); i += 2) {
      const j = (i + 2) % n;
      if (p[i] === p[j] && p[i + 1] === p[j + 1]) continue;
      seg.push([p[i], p[i + 1], p[j], p[j + 1], null]);
      x0 = Math.min(x0, p[i], p[j]);
      x1 = Math.max(x1, p[i], p[j]);
      y0 = Math.min(y0, p[i + 1], p[j + 1]);
      y1 = Math.max(y1, p[i + 1], p[j + 1]);
    }
  }
  const G = Math.max(4, Math.min(256, Math.ceil(Math.sqrt(seg.length) * 2))),
    cw = (x1 - x0 + 1) / G,
    ch = (y1 - y0 + 1) / G,
    grid = new Map();
  const cells = (a, b, c, d, f) => {
    const i0 = Math.max(0, Math.floor((Math.min(a, c) - x0) / cw)),
      i1 = Math.min(G - 1, Math.floor((Math.max(a, c) - x0) / cw));
    const j0 = Math.max(0, Math.floor((Math.min(b, d) - y0) / ch)),
      j1 = Math.min(G - 1, Math.floor((Math.max(b, d) - y0) / ch));
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) f(i * 1000 + j);
  };
  seg.forEach((s, i) =>
    cells(s[0], s[1], s[2], s[3], k => {
      const l = grid.get(k);
      if (l) l.push(i);
      else grid.set(k, [i]);
    }),
  );
  const splitSeg = (s, t, x, y) => {
    (s[4] ??= []).push([t, x, y]);
  };
  // chord against itself (open lines may cross themselves)
  for (const l of grid.values())
    for (let a = 0; a < l.length; a++)
      for (let b = a + 1; b < l.length; b++) {
        if (Math.abs(l[a] - l[b]) < 2) continue;
        const s = seg[l[a]],
          q = seg[l[b]],
          h = segHit(...s.slice(0, 4), ...q.slice(0, 4));
        if (!h) continue;
        const x = Math.round(s[0] + (s[2] - s[0]) * h[0]),
          y = Math.round(s[1] + (s[3] - s[1]) * h[0]);
        splitSeg(s, h[0], x, y);
        splitSeg(q, h[1], x, y);
      }
  // node province edges against the chord
  const noded = new Map(),
    cache = new Map(),
    touched = new Map(),
    ringEdge = new Set(),
    nodeOnBorder = new Set();
  for (const [id, polys] of provs) {
    let changed = false;
    const hitPolys = new Set();
    const np = polys.map((poly, pi) =>
      poly.map(ring => {
        const n = ring.length;
        let o = null;
        for (let i = 0; i < n; i += 2) {
          const j = (i + 2) % n,
            ax = ring[i],
            ay = ring[i + 1],
            bx = ring[j],
            by = ring[j + 1];
          if (o) o.push(ax, ay);
          if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1 || Math.max(ay, by) < y0 || Math.min(ay, by) > y1)
            continue;
          const ka = key(ax, ay),
            kb = key(bx, by),
            fwd = ka < kb,
            ck = fwd ? edgeKey(ka, kb) : edgeKey(kb, ka);
          let pts = cache.get(ck);
          if (pts === undefined) {
            pts = null;
            const px = fwd ? ax : bx,
              py = fwd ? ay : by,
              qx = fwd ? bx : ax,
              qy = fwd ? by : ay,
              seen = new Set();
            cells(px, py, qx, qy, c => {
              for (const si of grid.get(c) || []) {
                if (seen.has(si)) continue;
                seen.add(si);
                const s = seg[si],
                  h = segHit(px, py, qx, qy, s[0], s[1], s[2], s[3]);
                if (!h) continue;
                let x = Math.round(px + (qx - px) * h[0]),
                  y = Math.round(py + (qy - py) * h[0]);
                // snap to an existing vertex when closer than two grid units
                if (Math.abs(x - px) + Math.abs(y - py) <= 2) {
                  x = px;
                  y = py;
                } else if (Math.abs(x - qx) + Math.abs(y - qy) <= 2) {
                  x = qx;
                  y = qy;
                } else (pts ??= []).push([h[0], x, y]);
                splitSeg(s, h[1], x, y);
                nodeOnBorder.add(key(x, y));
              }
            });
            if (pts) {
              pts.sort((a, b) => a[0] - b[0]);
              pts = pts.filter((p, i) => !i || p[1] !== pts[i - 1][1] || p[2] !== pts[i - 1][2]);
            }
            cache.set(ck, pts);
          }
          if (pts) {
            changed = true;
            hitPolys.add(pi);
            if (!o) {
              o = Array.from(ring.subarray(0, i + 2));
            }
            if (fwd) for (const p of pts) o.push(p[1], p[2]);
            else for (let k = pts.length - 1; k >= 0; k--) o.push(pts[k][1], pts[k][2]);
          }
        }
        return o ? Int32Array.from(o) : ring;
      }),
    );
    if (changed) noded.set(id, np);
    touched.set(id, np);
  }
  // chord sub-edges
  const sub = [];
  for (const s of seg) {
    const l = [[0, s[0], s[1]], ...(s[4] || []).sort((a, b) => a[0] - b[0]), [1, s[2], s[3]]];
    for (let i = 1; i < l.length; i++)
      if (l[i][1] !== l[i - 1][1] || l[i][2] !== l[i - 1][2]) sub.push([l[i - 1][1], l[i - 1][2], l[i][1], l[i][2]]);
  }
  for (const polys of touched.values())
    for (const poly of polys)
      for (const r of poly)
        for (let i = 0, n = r.length; i < n; i += 2) {
          const j = (i + 2) % n;
          if (
            Math.max(r[i], r[j]) < x0 ||
            Math.min(r[i], r[j]) > x1 ||
            Math.max(r[i + 1], r[j + 1]) < y0 ||
            Math.min(r[i + 1], r[j + 1]) > y1
          )
            continue;
          const a = key(r[i], r[i + 1]),
            b = key(r[j], r[j + 1]);
          ringEdge.add(a < b ? edgeKey(a, b) : edgeKey(b, a));
        }
  const boxes = new Map();
  for (const [id, p] of touched)
    boxes.set(
      id,
      p.map(q => polysBBox([q])),
    );
  const chordIn = new Map(),
    seaEdges = [];
  let last = null;
  for (let i = 0; i < sub.length; i++) {
    const [ax, ay, bx, by] = sub[i],
      a = key(ax, ay),
      b = key(bx, by);
    if (ringEdge.has(a < b ? edgeKey(a, b) : edgeKey(b, a))) {
      last = null;
      continue;
    }
    // the run of sub-edges between two border crossings stays in one polygon
    const cont = i > 0 && last && sub[i - 1][2] === ax && sub[i - 1][3] === ay && !nodeOnBorder.has(a);
    if (!cont) {
      const mx = (ax + bx) / 2,
        my = (ay + by) / 2;
      last = { id: -1 };
      find: for (const [id, polys] of touched)
        for (let k = 0; k < polys.length; k++) {
          const q = boxes.get(id)[k];
          if (mx < q[0] || mx > q[2] || my < q[1] || my > q[3]) continue;
          if (inPoly(polys[k], mx, my)) {
            last = { id, k };
            break find;
          }
        }
    }
    if (last.id < 0) seaEdges.push(sub[i]);
    else {
      const m = chordIn.get(last.id) || new Map();
      chordIn.set(last.id, m);
      const l = m.get(last.k);
      if (l) l.push(sub[i]);
      else m.set(last.k, [sub[i]]);
    }
  }
  // retrace every polygon a chord runs through
  const pieces = new Map();
  for (const [id, m] of chordIn) {
    if (!allow(id)) continue;
    const polys = touched.get(id),
      res = [];
    let split = false;
    polys.forEach((poly, k) => {
      let ch = m.get(k);
      if (!ch) {
        res.push({ poly, side: 0 });
        return;
      }
      const deg = new Map(),
        inc = (x, y, d) => {
          const q = key(x, y);
          deg.set(q, (deg.get(q) || 0) + d);
        };
      for (const r of poly) for (let i = 0; i < r.length; i += 2) inc(r[i], r[i + 1], 2);
      const seen = new Set();
      ch = ch.filter(e => {
        const a = key(e[0], e[1]),
          b = key(e[2], e[3]),
          q = a < b ? edgeKey(a, b) : edgeKey(b, a);
        if (seen.has(q)) return false;
        seen.add(q);
        return true;
      });
      for (const e of ch) {
        inc(e[0], e[1], 1);
        inc(e[2], e[3], 1);
      }
      for (let go = true; go;) {
        go = false;
        ch = ch.filter(e => {
          if (deg.get(key(e[0], e[1])) < 2 || deg.get(key(e[2], e[3])) < 2) {
            inc(e[0], e[1], -1);
            inc(e[2], e[3], -1);
            go = true;
            return false;
          }
          return true;
        });
      }
      if (!ch.length) {
        res.push({ poly, side: 0 });
        return;
      }
      const E = [];
      for (const r of poly)
        for (let i = 0, n = r.length; i < n; i += 2) {
          const j = (i + 2) % n;
          E.push(r[i], r[i + 1], r[j], r[j + 1], 0);
        }
      for (const e of ch) {
        E.push(e[0], e[1], e[2], e[3], 1);
        E.push(e[2], e[3], e[0], e[1], 2);
      }
      const faces = traceFaces(E);
      let sum = 0,
        want = 0;
      for (const f of faces) for (const r of f.poly) sum += ringArea(r);
      for (const r of poly) want += ringArea(r);
      if (!faces.length || Math.abs(sum - want) > Math.max(400, want * 1e-3)) {
        res.push({ poly, side: 0 });
        return;
      }
      if (faces.length > 1) split = true;
      for (const f of faces)
        res.push({ poly: f.poly, side: f.tags.has(1) ? (f.tags.has(2) ? 0 : 1) : f.tags.has(2) ? -1 : 0 });
    });
    if (split) pieces.set(id, res);
  }
  return { noded, pieces, seaEdges, touched };
}

// New land inside closed chords wherever there is sea now.
export function seaFaces(res, chordPolys) {
  const E = [];
  for (const e of res.seaEdges) E.push(e[0], e[1], e[2], e[3], 1);
  const twin = new Set(),
    all = [];
  for (const polys of res.touched.values())
    for (const p of polys)
      for (const r of p)
        for (let i = 0, n = r.length; i < n; i += 2) {
          const j = (i + 2) % n;
          const a = key(r[i], r[i + 1]),
            b = key(r[j], r[j + 1]);
          twin.add(edgeKey(a, b));
          all.push([r[i], r[i + 1], r[j], r[j + 1], a, b]);
        }
  for (const [ax, ay, bx, by, a, b] of all)
    if (!twin.has(edgeKey(b, a))) {
      const mx = (ax + bx) / 2,
        my = (ay + by) / 2;
      if (inPolys(chordPolys, mx, my)) E.push(bx, by, ax, ay, 0);
    }
  return traceFaces(E)
    .filter(f => f.area > 3000)
    .map(f => f.poly);
}

// Fractal roughening, so hand-drawn lines read as natural coasts and rivers.
export function roughen(pts, amount, seed, closed) {
  // pts [[x,y],..] degrees; bends at every scale, however the line was sampled
  if (amount < 0.02 || pts.length < 2) return pts;
  const src = closed ? [...pts, pts[0]] : pts,
    D = [0],
    sq = i => Math.max(0.2, Math.cos(src[i][1] * RAD));
  for (let i = 1; i < src.length; i++)
    D.push(D[i - 1] + Math.hypot((src[i][0] - src[i - 1][0]) * sq(i), src[i][1] - src[i - 1][1]));
  const len = D[D.length - 1];
  if (!len) return pts;
  const n = Math.max(48, Math.min(420, Math.round(len / 0.025)));
  let s = seed >>> 0 || 1;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2147483648 - 1;
  };
  const oct = [];
  for (let c = 9; c < n / 1.5; c *= 2)
    oct.push({
      c,
      amp: amount * 0.32 * Math.min((len / c) ** 0.8, (len / c) * 1.15),
      v: Array.from({ length: c + 1 }, rnd),
    });
  if (closed) for (const o of oct) o.v[o.c] = o.v[0];
  const off = t => {
    let v = 0;
    for (const o of oct) {
      const x = t * o.c,
        i = Math.min(o.c - 1, Math.floor(x)),
        f = x - i,
        e = f * f * (3 - 2 * f);
      v += o.amp * (o.v[i] * (1 - e) + o.v[i + 1] * e);
    }
    return v;
  };
  const at = d => {
    let k = 1;
    while (k < D.length - 1 && D[k] < d) k++;
    const t = (d - D[k - 1]) / (D[k] - D[k - 1] || 1),
      a = src[k - 1],
      b = src[k];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const w = len / 40,
    out = [];
  for (let i = 0; i < n + (closed ? 0 : 1); i++) {
    const t = i / n,
      d = t * len,
      p = at(d),
      lim = q => (closed ? (q + len) % len : Math.max(0, Math.min(len, q))),
      a = at(lim(d - w)),
      b = at(lim(d + w)),
      c = Math.max(0.2, Math.cos(p[1] * RAD)),
      dx = (b[0] - a[0]) * c,
      dy = b[1] - a[1],
      L = Math.hypot(dx, dy) || 1,
      v = off(t);
    out.push([p[0] - ((dy / L) * v) / c, p[1] + (dx / L) * v]);
  }
  return out;
}
export function simplifyLine(pts, eps) {
  // Douglas-Peucker on [[x,y],..]
  const n = pts.length;
  if (n < 3) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const st = [[0, n - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    let md = 0,
      mi = -1;
    const ax = pts[a][0],
      ay = pts[a][1],
      dx = pts[b][0] - ax,
      dy = pts[b][1] - ay,
      L = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      let t = L ? ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / L : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = pts[i][0] - ax - t * dx,
        ey = pts[i][1] - ay - t * dy,
        d = ex * ex + ey * ey;
      if (d > md) {
        md = d;
        mi = i;
      }
    }
    if (md > eps * eps) {
      keep[mi] = 1;
      st.push([a, mi], [mi, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

// Compact province file: arcs as zigzag varints in base64, rings as signed arc numbers.
export function decodeWorld(j, densify = a => a) {
  const bin = atob(j.arcs),
    n = bin.length,
    buf = new Uint8Array(n);
  for (let i = 0; i < n; i++) buf[i] = bin.charCodeAt(i);
  let p = 0;
  const rd = () => {
    let v = 0,
      m = 1,
      b;
    do {
      b = buf[p++];
      v += (b & 127) * m;
      m *= 128;
    } while (b & 128);
    return v % 2 ? -(v + 1) / 2 : v / 2;
  };
  const arcs = [];
  while (p < n) {
    const c = rd(),
      a = new Int32Array(c * 2);
    let x = 0,
      y = 0;
    for (let i = 0; i < c; i++) {
      x += rd();
      y += rd();
      a[i * 2] = x;
      a[i * 2 + 1] = y;
    }
    arcs.push(densify(a));
  }
  const L = new Int32Array(arcs.length).fill(-1),
    R = new Int32Array(arcs.length).fill(-1);
  const provs = j.provs.map(([name, iso, polys], id) => ({
    id,
    name,
    iso,
    polys: polys.map(rings =>
      rings.map(ids => {
        let len = 0;
        for (const k of ids) len += arcs[k < 0 ? ~k : k].length - 2;
        const r = new Int32Array(len);
        let o = 0;
        for (const k of ids) {
          const a = arcs[k < 0 ? ~k : k],
            m = a.length - 2;
          if (k >= 0) {
            r.set(a.subarray(0, m), o);
            L[k] = id;
          } else {
            for (let i = 0; i < m; i += 2) {
              r[o + i] = a[m - i];
              r[o + i + 1] = a[m - i + 1];
            }
            R[~k] = id;
          }
          o += m;
        }
        return r;
      }),
    ),
  }));
  return { arcs, L, R, provs };
}
