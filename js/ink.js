// The hand-drawn landscape: little pen drawings of mountains, hills, woods and dunes, and where they stand.
// Drawings keep their size on screen. Zooming in makes room between them, and new ones grow into the gaps.
import { noise3 } from './gen.js';
import { Q } from './geo.js';

const RAD = Math.PI / 180,
  DEG = 180 / Math.PI,
  ss = (x, a, b) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
const rnd = s => () => {
  s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
  let x = Math.imul(s ^ (s >>> 12), 0x297a2d39);
  return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
};
const hash = (a, b, c, d) => {
  let x = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d) ^ Math.imul(d, 0x27d4eb2f);
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
};

/* ---------- the drawings ---------- */
// One sheet, 8 by 6 cells. Red holds ink, green the tint of woods, blue the tint of rock; alpha hides what stands behind.
export const SHEET = { cols: 8, rows: 6, cw: 128, ch: 96, foot: 84 };
export function drawSheet() {
  const { cols, rows, cw, ch, foot } = SHEET,
    c = document.createElement('canvas');
  c.width = cols * cw;
  c.height = rows * ch;
  const x = c.getContext('2d');
  x.lineJoin = x.lineCap = 'round';
  const INK = '#f00',
    ROCK = '#00f',
    LEAF = '#0f0',
    r = rnd(20);
  const at = (i, f) => {
    x.save();
    x.beginPath();
    x.rect((i % cols) * cw + 1, ((i / cols) | 0) * ch + 1, cw - 2, ch - 2);
    x.clip();
    x.translate((i % cols) * cw, ((i / cols) | 0) * ch);
    f();
    x.restore();
  };
  const path = p => {
    x.beginPath();
    p.forEach((q, i) => x[i ? 'lineTo' : 'moveTo'](q[0], q[1]));
  };
  const nib = (a, b, w, bend = 0) => {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      l = Math.hypot(dx, dy) || 1,
      nx = -dy / l,
      ny = dx / l,
      m = [(a[0] + b[0]) / 2 + nx * bend, (a[1] + b[1]) / 2 + ny * bend];
    x.fillStyle = INK;
    x.beginPath();
    x.moveTo(a[0] + (nx * w) / 2, a[1] + (ny * w) / 2);
    x.quadraticCurveTo(m[0] + nx * w * 0.35, m[1] + ny * w * 0.35, b[0], b[1]);
    x.quadraticCurveTo(m[0] - nx * w * 0.35, m[1] - ny * w * 0.35, a[0] - (nx * w) / 2, a[1] - (ny * w) / 2);
    x.fill();
  };
  const peak = (cx, y, w, h, dark = 1) => {
    const ax = cx + (r() - 0.5) * w * 0.16,
      ay = y - h,
      flank = (to, k) => {
        const p = [[ax, ay]];
        for (let i = 1; i <= 7; i++) {
          const t = i / 7;
          p.push([
            ax + (to - ax) * (t * 0.82 + t * t * 0.18) + (i < 7 ? (r() - 0.5) * w * 0.07 : 0),
            ay + h * (t * 1.12 - t * t * 0.12) + (i < 7 ? (r() - 0.5) * h * 0.07 : 0) + k * 0,
          ]);
        }
        return p;
      },
      L = flank(cx - w / 2, 0),
      R = flank(cx + w / 2, 1);
    let rx = ax;
    const ridge = [[ax, ay]];
    for (let i = 1; i <= 8; i++) {
      rx += (i % 2 ? 1 : -0.62) * w * (0.035 + r() * 0.045);
      ridge.push([rx, ay + ((h * i) / 8) * 0.97]);
    }
    const on = (p, t) => {
      const k = Math.min(p.length - 1.001, t * (p.length - 1)),
        i = Math.floor(k),
        f = k - i;
      return [p[i][0] + (p[i + 1][0] - p[i][0]) * f, p[i][1] + (p[i + 1][1] - p[i][1]) * f];
    };
    path([...L.slice().reverse(), ...R]);
    x.closePath();
    x.fillStyle = ROCK;
    x.fill();
    x.fillStyle = INK;
    path([ridge[0], ridge[1], ridge[2], on(ridge, 0.36), on(R, 0.3), on(R, 0.16)]);
    x.closePath();
    x.fill(); // the dark face under the top
    const n = Math.round(w / 5.2);
    for (let i = 0; i < n; i++) {
      const t = 0.08 + (i / n) * 0.82,
        a = on(ridge, t),
        z = on(R, Math.min(1, t + 0.16 + r() * 0.2)),
        k = 0.5 + r() * 0.45;
      nib(a, [a[0] + (z[0] - a[0]) * k, a[1] + (z[1] - a[1]) * k + h * 0.05], (3.9 - 1.5 * t) * dark, -1.5);
    }
    for (let i = 0; i < n * 0.7; i++) {
      const t = 0.1 + r() * 0.7,
        a = on(R, t),
        b = on(ridge, Math.min(1, t + 0.22 + r() * 0.16)),
        k = 0.3 + r() * 0.4;
      nib(a, [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], 2.6 * dark, 1);
    }
    for (let i = 0; i < 4; i++) {
      const t = 0.18 + i * 0.17 + r() * 0.08,
        a = on(ridge, t),
        b = on(L, Math.min(1, t + 0.3)),
        k = 0.25 + r() * 0.3;
      nib(a, [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], 1.7, 1);
    }
    x.strokeStyle = INK;
    x.lineWidth = 1.9;
    path(L);
    x.stroke();
    x.lineWidth = 2.6;
    path(R);
    x.stroke();
    x.lineWidth = 1.7;
    path(ridge.slice(0, 6));
    x.stroke();
  };
  for (let i = 0; i < 8; i++)
    at(i, () => {
      const s = i % 2 ? 1 : -1;
      if (i > 1) peak(64 - s * 26, foot - 7, 56 + r() * 10, 33 + r() * 8);
      if (i > 4) peak(64 + s * 31, foot - 6, 48 + r() * 10, 27 + r() * 8);
      peak(64 + s * 3, foot, 84 + r() * 10, 46 + r() * 10);
      if (i % 3 === 0) peak(64 + s * 32, foot + 3, 42 + r() * 8, 19 + r() * 5);
    });
  for (let i = 8; i < 16; i++)
    at(i, () => {
      if (i < 12) {
        peak(64 - 22 + r() * 8, foot - 2, 56 + r() * 8, 28 + r() * 7);
        peak(64 + 20 - r() * 8, foot + 1, 54 + r() * 10, 22 + r() * 6);
      } else {
        if (i % 2) peak(64 - 26, foot - 8, 42, 40);
        peak(64 + (i % 2 ? 4 : -2), foot, 104 + r() * 8, 64 + r() * 8, 1.05);
        peak(64 + (i % 2 ? 34 : -34), foot + 2, 34, 20);
      }
    });
  const hump = (cx, y, w, h) => {
    x.beginPath();
    x.moveTo(cx - w / 2, y);
    x.bezierCurveTo(cx - w * 0.3, y - h * 1.15, cx + w * 0.12, y - h * 1.3, cx + w / 2, y);
    x.fillStyle = ROCK;
    x.fill();
    x.strokeStyle = INK;
    x.lineWidth = 2.2;
    x.stroke();
    for (let k = 0; k < 7; k++) {
      const t = 0.5 + k * 0.065,
        px = cx - w / 2 + w * t,
        py = y - h * 1.02 * Math.sin(Math.PI * Math.min(0.96, t)) + 1.5;
      nib([px, py], [px + w * 0.07, py + h * (0.3 + r() * 0.3)], 2.6, -1);
    }
  };
  for (let i = 16; i < 20; i++)
    at(i, () => {
      hump(50 + r() * 6, foot - 5, 46, 20 + r() * 5);
      if (i % 2) hump(84, foot - 3, 38, 16);
      hump(66 + r() * 8, foot + 2, 50, 17 + r() * 5);
    });
  for (let i = 20; i < 24; i++)
    at(i, () => {
      x.fillStyle = INK;
      for (let k = 0; k < 3; k++) {
        const y = foot - 26 + k * 13,
          x0 = 26 + r() * 22,
          w = 40 + r() * 30;
        for (let q = 0; q < 9; q++) {
          const t = q / 8;
          x.beginPath();
          x.arc(x0 + w * t, y - Math.sin(t * Math.PI) * 7 + (r() - 0.5) * 2, 1.7 + r() * 0.7, 0, 7);
          x.fill();
        }
      }
    });
  const ball = (cx, cy, q) => {
    x.beginPath();
    for (let k = 0; k <= 18; k++) {
      const a = (k / 18) * 6.283,
        d = q * (k % 18 ? 0.96 + r() * 0.08 : 1);
      x[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.96);
    }
    x.closePath();
    x.fillStyle = LEAF;
    x.fill();
    x.strokeStyle = INK;
    x.lineWidth = 2.3;
    x.stroke();
    x.beginPath();
    x.lineWidth = 3.4;
    x.arc(cx - 0.6, cy - 0.6, q * 0.86, 0.05, 1.7);
    x.stroke();
  };
  const fir = (cx, y, h) => {
    const w = h * 0.56;
    nib([cx, y + 3], [cx, y - 4], 3);
    x.beginPath();
    x.moveTo(cx, y - h);
    for (const [a, b] of [
      [0.26, 0.4],
      [0.13, 0.42],
      [0.4, 0.7],
      [0.22, 0.72],
      [0.5, 1],
      [-0.5, 1],
      [-0.22, 0.72],
      [-0.4, 0.7],
      [-0.13, 0.42],
      [-0.26, 0.4],
    ])
      x.lineTo(cx + w * a, y - h + h * b * 0.92);
    x.closePath();
    x.fillStyle = LEAF;
    x.fill();
    x.strokeStyle = INK;
    x.lineWidth = 1.7;
    x.stroke();
    for (const [a, b, e, f] of [
      [0.07, 0.42, 0.3, 0.64],
      [0.1, 0.7, 0.42, 0.94],
    ])
      nib([cx + w * a, y - h + h * b * 0.92], [cx + w * e, y - h + h * f * 0.92], 2.6);
  };
  for (let i = 24; i < 32; i++)
    at(i, () => {
      for (let k = 0; k < 3; k++) {
        const n = 4 + ((i + k) % 2),
          y = foot - 37 + k * 15.5;
        for (let q = 0; q < n; q++)
          ball(64 + (q - (n - 1) / 2) * 19.5 + (r() - 0.5) * 6, y + (r() - 0.5) * 6, 10.4 + r() * 2.4);
      }
    });
  for (let i = 32; i < 40; i++)
    at(i, () => {
      for (let k = 0; k < 3; k++) {
        const n = 3 + ((i + k) % 2),
          y = foot - 32 + k * 16;
        for (let q = 0; q < n; q++)
          fir(64 + (q - (n - 1) / 2) * 27 + (r() - 0.5) * 8, y + (r() - 0.5) * 6, 31 + r() * 7);
      }
    });
  const tree = (cx, y, q) => {
    nib([cx, y + 2], [cx + 0.5, y - 9], 3.2);
    nib([cx - 3, y + 2], [cx + 12, y + 2.5], 2);
    ball(cx, y - 8 - q, q);
  };
  for (let i = 40; i < 43; i++)
    at(i, () => {
      if (i > 40) tree(48, foot - 6, 11);
      if (i > 41) tree(84, foot - 9, 9.5);
      tree(66, foot, 12.5);
    });
  for (let i = 43; i < 46; i++)
    at(i, () => {
      if (i > 43) fir(46, foot - 5, 34);
      if (i > 44) fir(82, foot - 8, 30);
      fir(65, foot, 40);
    });
  for (let i = 46; i < 48; i++)
    at(i, () => {
      const palm = (cx, y, h, s) => {
        x.strokeStyle = INK;
        x.lineWidth = 3;
        x.beginPath();
        x.moveTo(cx, y);
        x.quadraticCurveTo(cx + 2 * s, y - h * 0.6, cx + 8 * s, y - h);
        x.stroke();
        for (const [a, b] of [
          [-19, 3],
          [-15, -9],
          [-2, -14],
          [13, -9],
          [18, 4],
        ]) {
          x.beginPath();
          x.lineWidth = 3;
          x.moveTo(cx + 8 * s, y - h);
          x.quadraticCurveTo(cx + 8 * s + a * 0.6, y - h + b - 9, cx + 8 * s + a, y - h + b + 5);
          x.stroke();
        }
        nib([cx - 5, y + 1], [cx + 14, y + 1.5], 2);
      };
      palm(60, foot, 38, 1);
      if (i > 46) palm(76, foot - 4, 27, -1);
    });
  return c;
}

/* ---------- the land under them ---------- */
export function landMask(provs, w, h, box = [-180, -90, 180, 90]) {
  // 1 where a province lies
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }),
    s = w / (box[2] - box[0]),
    t = h / (box[3] - box[1]);
  x.beginPath();
  let n = 0;
  const flush = () => {
    x.fill('evenodd');
    x.beginPath();
    n = 0;
  };
  for (const p of provs) {
    if (!p?.polys) continue;
    for (const q of p.polys)
      for (const r of q) {
        for (let i = 0; i < r.length; i += 2)
          x[i ? 'lineTo' : 'moveTo']((r[i] / Q - box[0]) * s, (box[3] - r[i + 1] / Q) * t);
        x.closePath();
      }
    if (++n > 40) flush();
  }
  flush();
  const d = x.getImageData(0, 0, w, h).data,
    o = new Uint8Array(w * h);
  for (let i = 0; i < o.length; i++) o[i] = d[i * 4 + 3] > 110 ? 1 : 0;
  return o;
}
const gray = (img, w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data,
    o = new Uint8Array(w * h);
  for (let i = 0; i < o.length; i++) o[i] = d[i * 4];
  return o;
};

let N1 = null,
  N2 = null; // invented terrain, for random worlds and for land raised from the sea
const ball3 = (n, lon, lat, f) => {
  const c = Math.cos(lat * RAD);
  return n((c * Math.cos(lon * RAD) + 3) * f, (c * Math.sin(lon * RAD) + 3) * f, (Math.sin(lat * RAD) + 3) * f);
};
export function wild(lon, lat) {
  N1 ||= noise3(71);
  N2 ||= noise3(72);
  const r = 1 - Math.abs(ball3(N1, lon, lat, 5) + 0.35 * ball3(N1, lon, lat, 13)) * 3.1,
    w = ball3(N2, lon, lat, 3.4) + 0.5 * ball3(N2, lon, lat, 11),
    a = Math.abs(lat),
    belt = ss(a, 12, 20) * (1 - ss(a, 30, 38)),
    v = w + (a < 11 ? 0.3 : 0) + ss(a, 40, 50) * 0.2 - belt * 0.42;
  return { m: ss(r, 0.3, 0.95), f: ss(v, -0.02, 0.34) * (1 - ss(a, 66, 72)), d: ss(-v, 0.1, 0.4) };
}
/* relief: picture of heights; cover: picture of woods (bright) and dry land (dark), or null to invent it; mask: land known to the relief */
export class Terrain {
  constructor(relief, cover, mask) {
    const W = 1024,
      H = 512;
    this.W = W;
    this.mask = mask;
    this.land = mask;
    this.lv = [];
    if (relief) {
      const h = gray(relief, 2048, 1024),
        c = cover && gray(cover, W, H),
        m = new Float32Array(W * H),
        f = new Float32Array(W * H),
        d = new Float32Array(W * H);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          if (mask && !mask[i]) continue;
          let lo = 255,
            hi = 0;
          for (let b = -2; b < 4; b++) {
            const yy = Math.max(0, Math.min(1023, y * 2 + b)) * 2048;
            for (let a = -2; a < 4; a++) {
              const v = h[yy + ((x * 2 + a + 2048) % 2048)];
              if (v < lo) lo = v;
              if (v > hi) hi = v;
            }
          }
          m[i] = cover ? ss(hi - lo, 13, 58) : ss(hi - lo, 9, 34);
          if (c) {
            const v = c[i];
            f[i] = Math.max(0, (v - 134) / 121);
            d[i] = Math.max(0, (122 - v) / 122);
          } else {
            const v = wild(((x + 0.5) / W) * 360 - 180, 90 - ((y + 0.5) / H) * 180);
            f[i] = v.f;
            d[i] = v.d;
          }
        }
      for (let w = W, l = { w, m, f, d }; ;) {
        this.lv.push(l);
        if (w <= 32) break;
        const w2 = w / 2,
          h2 = w2 / 2,
          n = { w: w2, m: new Float32Array(w2 * h2), f: new Float32Array(w2 * h2), d: new Float32Array(w2 * h2) };
        for (let y = 0; y < h2; y++)
          for (let x = 0; x < w2; x++) {
            const a = y * 2 * w + x * 2,
              o = y * w2 + x,
              q = [a, a + 1, a + w, a + w + 1];
            let s = 0,
              t = 0,
              u = 0,
              k = 0;
            for (const e of q) {
              s += l.m[e];
              if (l.m[e] > t) t = l.m[e];
              u += l.f[e];
              k += l.d[e];
            }
            n.m[o] = s * 0.06 + t * 0.7;
            n.f[o] = u / 4;
            n.d[o] = k / 4;
          }
        l = n;
        w = w2;
      }
    }
  }
  add(provs) {
    if (!provs.length) {
      this.land = this.mask;
      return;
    }
    const m = landMask(provs, this.W, this.W / 2);
    if (this.mask) for (let i = 0; i < m.length; i++) m[i] |= this.mask[i];
    this.land = m;
  } // land drawn by hand
  isLand(lon, lat) {
    return (
      !!this.land &&
      !!near(
        this.land,
        this.W,
        Math.floor(((lon + 180) / 360) * this.W) & (this.W - 1),
        Math.max(0, Math.min(this.W / 2 - 1, Math.floor(((90 - lat) / 360) * this.W))),
      )
    );
  }
  at(lon, lat, size) {
    // size of the patch asked about, in degrees
    const M = this.mask,
      W = this.W;
    if (this.lv.length) {
      const x = Math.floor(((lon + 180) / 360) * W) & (W - 1),
        y = Math.max(0, Math.min(W / 2 - 1, Math.floor(((90 - lat) / 360) * W)));
      if (!M || near(M, W, x, y)) {
        const k = Math.max(0, Math.min(this.lv.length - 1, Math.round(Math.log2((size / 360) * W)))),
          l = this.lv[k],
          i = (y >> k) * l.w + (x >> k);
        return { m: l.m[i], f: l.f[i], d: l.d[i] };
      }
    }
    return wild(lon, lat);
  }
}
const near = (M, W, x, y) =>
  M[y * W + x] ||
  M[y * W + ((x + 1) % W)] ||
  M[y * W + ((x + W - 1) % W)] ||
  (y ? M[(y - 1) * W + x] : 0) ||
  M[Math.min(W / 2 - 1, y + 1) * W + x];

/* ---------- where they stand ---------- */
export const S0 = 360 / 32; // the coarsest grid, in degrees of longitude on a Mercator plane; every level halves it
const mercDeg = lat => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) * DEG,
  invDeg = y => (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) * DEG;
const P = [0, 0, 0]; // x, y, level of the drawing a cell holds; a cell keeps its parent's drawing if that one stands inside it
function hold(i, j, L, kind) {
  if (L > 0) {
    hold(i >> 1, j >> 1, L - 1, kind);
    const s = S0 / 2 ** L;
    if (P[0] >= i * s && P[0] < (i + 1) * s && P[1] >= j * s && P[1] < (j + 1) * s) return;
  }
  const s = S0 / 2 ** L;
  P[0] = (i + 0.5 + (hash(i, j, L, kind) - 0.5) * 0.86) * s;
  P[1] = (j + 0.5 + (hash(i, j, L, kind + 1) - 0.5) * 0.86) * s;
  P[2] = L;
}
const clearing = (lon, lat) => {
  N2 ||= noise3(72);
  return 0.35 + 0.75 * ss(ball3(N2, lon, lat, 9) + 0.6 * ball3(N2, lon, lat, 27), -0.34, 0.02);
}; // woods have glades
/* v: { proj, lon, lat, ppd, box: [lon0, lat0, lon1, lat1] }, gap: [px between mountains, px between woods] */
export function place(T, v, gap) {
  const out = [],
    y0 = mercDeg(Math.max(-80, v.box[1])),
    y1 = mercDeg(Math.min(80, v.box[3])),
    c = v.proj === 0 ? 1 : 0,
    minLat = v.box[1] < 0 && v.box[3] > 0 ? 0 : Math.min(Math.abs(v.box[1]), Math.abs(v.box[3]));
  let top = 0;
  for (const kind of [0, 1]) {
    const lift = Math.log2(gap[kind]),
      lvAt = lat => Math.log2(v.ppd * S0 * (c ? 1 : Math.max(0.05, Math.cos(lat * RAD)))) - lift,
      last = Math.max(0, Math.min(16, Math.ceil(lvAt(c ? 0 : minLat))));
    top += last * (kind ? 100 : 1);
    for (let L = 0; L <= last; L++) {
      const s = S0 / 2 ** L,
        n = 32 << L,
        i0 = Math.floor(v.box[0] / s),
        i1 = Math.min(i0 + n - 1, Math.floor(v.box[2] / s)),
        j0 = Math.floor(y0 / s),
        j1 = Math.floor(y1 / s);
      for (let j = j0; j <= j1; j++) {
        const lat0 = invDeg((j + 0.5) * s);
        if (lvAt(lat0) - L + 1 <= -0.6) continue;
        const patch = s * Math.cos(lat0 * RAD); // the size depends on the level only, so a drawing never changes its mind
        for (let k = i0; k <= i1; k++) {
          const i = ((((k + n / 2) % n) + n) % n) - n / 2;
          hold(i, j, L, kind * 2 + 5);
          if (P[2] !== L) continue;
          const lon = P[0],
            lat = invDeg(P[1]);
          if (!T.isLand(lon, lat)) continue;
          const a = hash(i, j, L, 11 + kind),
            b = hash(i, j, L, 21 + kind),
            t = T.at(lon, lat, patch);
          let id = -1,
            z = 0;
          if (!kind) {
            if (t.m > 0.34 + a * 0.4) {
              const big = t.m > 0.7 && b > 0.84;
              id = big ? 12 + ((b * 997) & 3) : t.m < 0.55 ? 8 + ((b * 997) & 3) : (b * 997) & 7;
              z = (big ? 58 : t.m < 0.55 ? 42 : 47) * (0.84 + t.m * 0.22 + ((b * 131) % 1) * 0.16);
            } else if (t.m > 0.1 + a * 0.5) {
              id = 16 + ((b * 997) & 3);
              z = 34 * (0.85 + b * 0.3);
            } else if (t.d > 0.45 && a < 0.16) {
              id = b > 0.93 && Math.abs(lat) < 34 ? 46 + ((b * 997) & 1) : 20 + ((b * 997) & 3);
              z = 32;
            }
          } else {
            const cold = Math.abs(lat) + (b - 0.5) * 9 > 53,
              f = t.f * (1 - ss(t.m, 0.5, 0.8) * 0.75) * clearing(lon, lat);
            if (f > 0.34 + a * 0.3) {
              id = (cold ? 32 : 24) + ((b * 997) & 7);
              z = (cold ? 31 : 29) * (0.92 + b * 0.16);
            } else if (f > 0.06 + a * 0.5 && a < 0.5) {
              id = cold
                ? (43 + ((b * 997) % 3)) | 0
                : Math.abs(lat) < 14 && b > 0.6
                  ? 46 + ((b * 997) & 1)
                  : (40 + ((b * 997) % 3)) | 0;
              z = 26;
            }
          }
          if (id >= 0) out.push(lon, lat, L + lift, id + ((b * 64) & 1 ? 0.5 : 0), z);
        }
      }
    }
  }
  const n = out.length / 5,
    order = new Uint32Array(n),
    keys = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    order[i] = i;
    keys[i] = -out[i * 5 + 1];
  }
  order.sort((p, q) => keys[p] - keys[q]);
  const a = new Float32Array(n * 5);
  for (let k = 0; k < n; k++) {
    const i = order[k] * 5;
    a[k * 5] = out[i] * Q;
    a[k * 5 + 1] = out[i + 1] * Q;
    a[k * 5 + 2] = out[i + 2];
    a[k * 5 + 3] = out[i + 3];
    a[k * 5 + 4] = out[i + 4];
  }
  return { a, n, top };
}
export const glyphTop = (v, gap) => {
  const c =
    v.proj === 0
      ? 1
      : Math.max(
          0.05,
          Math.cos((v.box[1] < 0 && v.box[3] > 0 ? 0 : Math.min(Math.abs(v.box[1]), Math.abs(v.box[3]))) * RAD),
        );
  return gap.reduce(
    (s, g, k) => s + Math.max(0, Math.min(16, Math.ceil(Math.log2(v.ppd * S0 * c) - Math.log2(g)))) * (k ? 100 : 1),
    0,
  );
};
