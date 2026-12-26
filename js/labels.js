// Text and markers on a 2D canvas above the map. Country names bend along the territory.
import { view } from './view.js';
import { M } from './model.js';
import { Q } from './geo.js';

const RAD = Math.PI / 180;
const layouts = new Map(); // country -> its names on the open map
const laid = new Map(); // every layout made lately, by what it was made from: going back to a moment costs nothing
let laidFor = '',
  stale = true;
export const staleLabels = () => {
  stale = true;
};
export function forgetText() {
  // a font arrived: whatever was measured before may be off
  widths.clear();
  lengths.clear();
  laid.clear();
  stale = true;
}
const widths = new Map(),
  lengths = new Map();
function textWidth(ctx, text) {
  const k = ctx.font + '|' + text;
  let w = lengths.get(k);
  if (w === undefined) {
    if (lengths.size > 8000) lengths.clear();
    lengths.set(k, (w = ctx.measureText(text).width));
  }
  return w;
}
const mctx = document.createElement('canvas').getContext('2d');
function glyphs(text, font) {
  const k = font + '|' + text;
  let w = widths.get(k);
  if (!w) {
    mctx.font = font.replace('$', '100px');
    w = [...text].map(c => [c, mctx.measureText(c).width / 100]);
    w.total = w.reduce((s, x) => s + x[1], 0);
    widths.set(k, w);
    if (widths.size > 4000) widths.delete(widths.keys().next().value);
  }
  return w;
}

// Groups of provinces that sit close together, so far-off colonies get their own label.
function clusters(ids) {
  const A = M.mesh.adj(),
    P = M.mesh.provs,
    set = new Set(ids),
    seen = new Set(),
    out = [];
  for (const s of ids) {
    if (seen.has(s)) continue;
    const g = [s];
    seen.add(s);
    for (let i = 0; i < g.length; i++)
      for (const n of A[g[i]] || [])
        if (set.has(n) && !seen.has(n)) {
          seen.add(n);
          g.push(n);
        }
    out.push(box(g, g));
  }
  function box(g, main) {
    let b = [1e9, 1e9, -1e9, -1e9],
      a = 0;
    for (const i of g) {
      const p = P[i],
        q = p.bbox;
      b = [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])];
      a += p.area;
    }
    return { g, b, a, main };
  }
  out.sort((x, y) => y.a - x.a);
  if (out.length > 260) out.length = 260;
  const gap = 16000,
    far = (p, q) => q[0] - p[2] >= gap || p[0] - q[2] >= gap || q[1] - p[3] >= gap || p[1] - q[3] >= gap; // 1.6 degrees
  const touch = (A, B) => {
    if (far(A.b, B.b)) return false;
    const near = A.g.filter(i => !far(P[i].bbox, B.b));
    return B.g.some(j => {
      const q = P[j].bbox;
      return !far(q, A.b) && near.some(i => !far(P[i].bbox, q));
    });
  };
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++)
      if (touch(out[i], out[j])) {
        out[i] = box([...out[i].g, ...out[j].g], out[i].main);
        out.splice(j, 1);
        j = i;
      }
  return out.sort((x, y) => y.a - x.a);
}

function layout(name, ids, font, [scale, track]) {
  const flat = view.proj === 0;
  let W = 0,
    sx = 0,
    sy = 0,
    e = 0,
    w = 0;
  for (const id of ids) {
    const p = M.mesh.provs[id];
    if (p.cx > 90) e += p.area;
    else if (p.cx < -90) w += p.area;
  }
  const shift = e && w ? (e >= w ? 1 : -1) : 0;
  let lat0 = 0,
    aw = 0;
  for (const id of ids) {
    const p = M.mesh.provs[id];
    lat0 += p.cy * p.area;
    aw += p.area;
  }
  lat0 /= aw;
  const c0 = Math.cos(lat0 * RAD);
  const parts = ids.map(id => M.mesh.points(id, flat)),
    pts = new Float64Array(parts.reduce((n, q) => n + q.length, 0)),
    wide = flat ? 1 : c0;
  let k = 0;
  for (const q of parts)
    for (let i = 0; i < q.length; i += 3) {
      let x = q[i];
      if (shift > 0 && x < 0) x += 2 * Math.PI;
      else if (shift < 0 && x > 0) x -= 2 * Math.PI;
      const y = q[i + 1],
        m = q[i + 2];
      x *= wide;
      pts[k++] = x;
      pts[k++] = y;
      pts[k++] = m;
      W += m;
      sx += x * m;
      sy += y * m;
    }
  if (!pts.length) return null;
  const mx = sx / W,
    my = sy / W;
  let xx = 0,
    yy = 0,
    xy = 0;
  for (let i = 0; i < pts.length; i += 3) {
    const x = pts[i] - mx,
      y = pts[i + 1] - my,
      m = pts[i + 2];
    xx += x * x * m;
    yy += y * y * m;
    xy += x * y * m;
  }
  let th = 0.5 * Math.atan2(2 * xy, xx - yy);
  th = Math.max(-1.05, Math.min(1.05, th));
  const unit2 = flat ? (1e-8 * RAD * RAD) / 2 : ((1e-8 * RAD * RAD) / 2) * c0;
  const G = glyphs(name, font),
    n = G.length,
    tw = G.total + (n - 1) * 0.06;
  const fit = th => {
    const co = Math.cos(th),
      si = Math.sin(th),
      B = 40;
    let lo = Infinity,
      hi = -Infinity;
    const U = new Float64Array(pts.length);
    for (let i = 0; i < pts.length; i += 3) {
      const x = pts[i] - mx,
        y = pts[i + 1] - my,
        u = x * co + y * si;
      U[i] = u;
      U[i + 1] = y * co - x * si;
      U[i + 2] = pts[i + 2];
      if (u < lo) lo = u;
      if (u > hi) hi = u;
    }
    const h = new Float64Array(B),
      bw = (hi - lo) / B || 1e-9;
    for (let i = 0; i < U.length; i += 3) h[Math.min(B - 1, Math.floor((U[i] - lo) / bw))] += U[i + 2];
    let acc = 0,
      u0 = lo,
      u1 = hi;
    for (let b = 0; b < B; b++) {
      const a0 = acc;
      acc += h[b];
      if (a0 < W * 0.035 && acc >= W * 0.035) u0 = lo + b * bw;
      if (a0 < W * 0.965 && acc >= W * 0.965) u1 = lo + (b + 1) * bw;
    }
    const mid = (u0 + u1) / 2,
      span = u1 - u0;
    if (!(span > 0)) return null;
    let S0 = 0,
      S1 = 0,
      S2 = 0,
      S3 = 0,
      S4 = 0,
      T0 = 0,
      T1 = 0,
      T2 = 0;
    for (let i = 0; i < U.length; i += 3) {
      const t = ((U[i] - mid) / span) * 2,
        m = U[i + 2],
        v = U[i + 1];
      if (t < -1 || t > 1) continue;
      const t2 = t * t;
      S0 += m;
      S1 += m * t;
      S2 += m * t2;
      S3 += m * t2 * t;
      S4 += m * t2 * t2;
      T0 += m * v;
      T1 += m * v * t;
      T2 += m * v * t2;
    }
    const D = S4 * (S2 * S0 - S1 * S1) - S3 * (S3 * S0 - S1 * S2) + S2 * (S3 * S1 - S2 * S2);
    let a = 0,
      b = 0,
      c = T0 / S0;
    if (Math.abs(D) > 1e-30) {
      a = (T2 * (S2 * S0 - S1 * S1) - S3 * (T1 * S0 - T0 * S1) + S2 * (T1 * S1 - T0 * S2)) / D;
      b = (S4 * (T1 * S0 - T0 * S1) - T2 * (S3 * S0 - S1 * S2) + S2 * (S3 * T0 - S2 * T1)) / D;
      c = (S4 * (S2 * T0 - S1 * T1) - S3 * (S3 * T0 - S1 * T2) + T2 * (S3 * S1 - S2 * S2)) / D;
    }
    const lim = span * 0.13;
    if (Math.abs(a) > lim) {
      c += (a - Math.sign(a) * lim) / 3;
      a = Math.sign(a) * lim;
    }
    b = Math.max(-span * 0.12, Math.min(span * 0.12, b));
    const thick = (W * unit2) / span,
      s = Math.min((span * 0.86) / tw, thick * 0.62) * scale;
    const gap = Math.max(0.06, Math.min(track, ((span * 0.74) / s - G.total) / Math.max(1, n - 1)));
    const half = Math.min(1, ((G.total + gap * (n - 1)) * s) / span + 0.04);
    const path = [];
    for (let i = 0; i <= 12; i++) {
      const t = (i / 6 - 1) * half,
        u = mid + (t * span) / 2,
        v = a * t * t + b * t + c,
        x = mx + u * co - v * si,
        y = my + u * si + v * co;
      path.push([x / (flat ? 1 : c0) / RAD, flat ? (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RAD : y / RAD]);
    }
    return { path, s, gap, G };
  };
  const mid = (xx + yy) / 2,
    spreadOut = Math.hypot((xx - yy) / 2, xy),
    slim = (mid + spreadOut) / Math.max(1e-12, mid - spreadOut); // long and thin lands may tilt their name, roundish ones keep it level
  const A = fit(th),
    H = Math.abs(th) > 0.08 ? fit(0) : null;
  return H && A && H.s > A.s * (slim < 3.2 ? 0.5 : 0.82) ? H : A || H;
}

const abroad = (path, o) =>
  path.filter(q => {
    const lon = ((((q[0] + 180) % 360) + 360) % 360) - 180,
      id = M.mesh.pick(lon, q[1]);
    return id >= 0 && M.owner[id] !== o;
  }).length > 2; // a name that would run across a neighbour stays on the biggest part
const upper = s => s.toLocaleUpperCase('en');
export function relayout(st) {
  const { font, spread = [1, 0.75] } = st,
    key = [view.proj === 0, font, spread].join('|');
  if (!stale && laidFor === key) return;
  stale = false;
  laidFor = key;
  layouts.clear();
  const by = new Map();
  for (const p of M.mesh.provs)
    if (p?.polys) {
      const o = M.owner[p.id];
      if (!o || !M.nations[o]) continue;
      const l = by.get(o);
      if (l) l.push(p.id);
      else by.set(o, [p.id]);
    }
  for (const [o, ids] of by) {
    const name = M.nations[o].name;
    let h = 7,
      area = 0;
    for (const i of ids) {
      h = (h * 31 + i) | 0;
      area += M.mesh.provs[i].area;
    }
    const k = [key, name, ids.length, h, Math.round(area)].join('|'),
      L = laid.get(k) || place(o, upper(name), ids, font, spread);
    laid.delete(k);
    laid.set(k, L); // the latest go last, so the first is the one to drop
    layouts.set(o, L);
  }
  for (const k of laid.keys()) {
    if (laid.size <= 3000) break;
    laid.delete(k);
  }
}
function place(o, name, ids, font, spread) {
  const cs = clusters(ids),
    L = [];
  for (const c of cs) {
    if (L.length && (c.a < Math.max(25000, cs[0].a * 0.012) || L.length > 14)) break;
    let l = layout(name, c.g, font, spread);
    if (l && c.main.length < c.g.length && abroad(l.path, o)) l = layout(name, c.main, font, spread) || l;
    if (l) {
      l.main = !L.length;
      l.area = c.a;
      L.push(l);
    }
  }
  return L;
}

/* ---------- drawing ---------- */
function along(ctx, px, G, size, gap, stroke) {
  const d = [0];
  for (let i = 1; i < px.length; i++) d.push(d[i - 1] + Math.hypot(px[i][0] - px[i - 1][0], px[i][1] - px[i - 1][1]));
  const L = d[d.length - 1],
    need = size * (G.total + gap * (G.length - 1));
  let at = (L - need) / 2,
    k = 1;
  for (const [c, w] of G) {
    const m = Math.max(0, Math.min(L, at + (w * size) / 2));
    while (k < px.length - 1 && d[k] < m) k++;
    const t = (m - d[k - 1]) / (d[k] - d[k - 1] || 1),
      a = px[k - 1],
      b = px[k],
      ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (c !== ' ') {
      const cs = Math.cos(ang),
        sn = Math.sin(ang),
        X = a[0] + (b[0] - a[0]) * t,
        Y = a[1] + (b[1] - a[1]) * t;
      ctx.setTransform(view.dpr * cs, view.dpr * sn, -view.dpr * sn, view.dpr * cs, X * view.dpr, Y * view.dpr);
      if (stroke) ctx.strokeText(c, 0, 0);
      else ctx.fillText(c, 0, 0);
    }
    at += (w + gap) * size;
  }
}
const boxes = [];
const hit = (x, y, w, h) => {
  for (const b of boxes) if (x < b[2] && x + w > b[0] && y < b[3] && y + h > b[1]) return true;
  return false;
};

export function drawLabels(ctx, st, o) {
  const W = view.w,
    H = view.h,
    dpr = view.dpr,
    ppd = view.pxPerDeg;
  boxes.length = 0;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineJoin = 'round';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  if (o.layers.seas && o.seas) {
    ctx.fillStyle = st.seaText;
    for (const [n, lon, lat, r, a] of o.seas) {
      const size = Math.min(30, 9 + (a * ppd) / 46);
      if (r > 1 && a * ppd < 95) continue;
      if (r > 3 && ppd < 14) continue;
      const p = view.project(lon, lat);
      if (
        !p[2] ||
        p[0] < -80 ||
        p[0] > W + 80 ||
        p[1] < -20 ||
        p[1] > H + 20 ||
        (view.proj === 2 && Math.hypot(p[0] - W / 2, p[1] - H / 2) > view.k * 0.86)
      )
        continue;
      const sz = Math.max(12, Math.min(26, size));
      ctx.font = st.seaFont.replace('$', sz + 'px');
      const words = n.split(' '),
        lines =
          words.length > 1 && r > 0 ? words : words.length > 2 ? [words.slice(0, -1).join(' '), words.at(-1)] : words;
      ctx.globalAlpha = st.pen ? 1 : 0.85;
      lines.forEach((l, i) => {
        const y = p[1] + (i - (lines.length - 1) / 2) * sz * 1.05;
        if (st.pen) {
          ctx.lineWidth = 4;
          ctx.strokeStyle = st.sea;
          ctx.strokeText(l, p[0], y);
        }
        ctx.fillText(l, p[0], y);
      });
    }
    ctx.globalAlpha = 1;
  }
  if (o.layers.labels) {
    relayout(st);
    const L = [];
    for (const [k, ls] of layouts)
      for (const l of ls) {
        const size = l.s * view.k * o.labelScale;
        if (size < 7.5) {
          if (!l.main || size < 3.4 || ppd < 11) continue;
        }
        L.push([k, l, size]);
      }
    L.sort((a, b) => b[2] - a[2]);
    ctx.font = '';
    for (const [k, l, s0] of L) {
      const c = l.path[6],
        pc = view.project(c[0], c[1]);
      if (!pc[2] || (view.proj === 2 && Math.hypot(pc[0] - W / 2, pc[1] - H / 2) > view.k * 0.9)) continue;
      const ext = s0 * (l.G.total + l.gap * l.G.length);
      if (pc[0] < -ext || pc[0] > W + ext || pc[1] < -ext || pc[1] > H + ext) continue;
      const small = s0 < 10.5,
        size = small ? 11 : Math.min(s0, 120),
        fade = s0 > 80 ? Math.max(0.12, 1 - (s0 - 80) / 160) : 1;
      const N = M.nations[k];
      ctx.globalAlpha = fade;
      ctx.lineWidth = Math.min(6, Math.max(2.4, size * 0.14));
      ctx.strokeStyle = st.halo;
      ctx.fillStyle = st.text;
      if (small) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.font = st.smallFont.replace('$', '12px');
        const w = textWidth(ctx, N.name);
        if (hit(pc[0] - w / 2, pc[1] - 6, w, 12)) continue;
        boxes.push([pc[0] - w / 2 - 2, pc[1] - 8, pc[0] + w / 2 + 2, pc[1] + 8]);
        ctx.lineWidth = 3;
        ctx.strokeText(N.name, pc[0], pc[1]);
        ctx.fillText(N.name, pc[0], pc[1]);
        continue;
      }
      const px = l.path.map(q => view.project(q[0], q[1]));
      if (px.some(q => !q[2])) continue;
      for (let i = 1; i < px.length; i++)
        if (Math.abs(px[i][0] - px[i - 1][0]) > W) {
          px.bad = 1;
          break;
        }
      if (px.bad) continue;
      if (px[12][0] < px[0][0]) px.reverse();
      let sz = size,
        len = 0;
      for (let i = 1; i < px.length; i++) len += Math.hypot(px[i][0] - px[i - 1][0], px[i][1] - px[i - 1][1]);
      let gap = l.gap;
      const need = sz * (l.G.total + gap * (l.G.length - 1));
      if (need > len * 1.02) {
        if (view.proj === 2 && len < need * 0.6) continue;
        gap = Math.max(0.03, (len / sz - l.G.total) / Math.max(1, l.G.length - 1));
        if (gap <= 0.03) sz = len / (l.G.total + 0.03 * l.G.length);
      }
      ctx.font = st.font.replace('$', sz + 'px');
      if (!st.noHalo) along(ctx, px, l.G, sz, gap, true);
      along(ctx, px, l.G, sz, gap, false);
      const xs = px.map(q => q[0]),
        ys = px.map(q => q[1]);
      if (Math.max(...ys) - Math.min(...ys) < sz * 1.5)
        boxes.push([Math.min(...xs), Math.min(...ys) - sz * 0.5, Math.max(...xs), Math.max(...ys) + sz * 0.5]);
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (o.layers.cities && o.cities && ppd > 11) {
    const max = ppd < 16 ? 0 : ppd < 28 ? 2 : ppd < 55 ? 4 : ppd < 90 ? 5 : 7;
    ctx.textAlign = 'left';
    ctx.font = st.smallFont.replace('$', '12.5px');
    ctx.lineWidth = 3;
    ctx.strokeStyle = st.halo;
    for (const [n, lon, lat, cap, r] of o.cities) {
      if (r > max && !(cap && r <= max + 3)) continue;
      const p = view.project(lon, lat);
      if (!p[2] || p[0] < 0 || p[0] > W || p[1] < 0 || p[1] > H) continue;
      const w = textWidth(ctx, n);
      if (hit(p[0] - 3, p[1] - 7, w + 12, 14)) continue;
      boxes.push([p[0] - 4, p[1] - 8, p[0] + w + 12, p[1] + 8]);
      ctx.fillStyle = st.text;
      ctx.beginPath();
      if (cap && st.star)
        for (let i = 0; i < 10; i++) {
          const a = Math.PI * (i / 5 - 0.5),
            q = i % 2 ? 2 : 4.8;
          ctx[i ? 'lineTo' : 'moveTo'](p[0] + Math.cos(a) * q, p[1] + Math.sin(a) * q);
        }
      else if (cap) ctx.rect(p[0] - 2.8, p[1] - 2.8, 5.6, 5.6);
      else ctx.arc(p[0], p[1], 2.1, 0, 7);
      ctx.fill();
      ctx.strokeText(n, p[0] + 7, p[1]);
      ctx.fillText(n, p[0] + 7, p[1]);
    }
    ctx.textAlign = 'center';
  }
  if (o.layers.provs && o.layers.labels && ppd > 48) {
    ctx.font = st.smallFont.replace('$', '12px');
    ctx.fillStyle = st.text;
    ctx.globalAlpha = 0.62;
    for (const p of M.mesh.provs) {
      if (!p?.polys || ((p.bbox[2] - p.bbox[0]) / Q) * ppd < 46) continue;
      const q = view.project(p.cx, p.cy);
      if (!q[2] || q[0] < 0 || q[0] > W || q[1] < 0 || q[1] > H) continue;
      const w = textWidth(ctx, p.name);
      if (w > ((p.bbox[2] - p.bbox[0]) / Q) * ppd * 1.15 || hit(q[0] - w / 2, q[1] - 6, w, 12)) continue;
      boxes.push([q[0] - w / 2, q[1] - 7, q[0] + w / 2, q[1] + 7]);
      ctx.fillText(p.name, q[0], q[1]);
    }
    ctx.globalAlpha = 1;
  }
}

export const PINS = {
  capital: 'Capital',
  city: 'City',
  fort: 'Fortress',
  port: 'Port',
  air: 'Airbase',
  battle: 'Battle',
  nuke: 'Missile site',
  res: 'Resource',
  ruin: 'Ruins',
  magic: 'Anomaly',
};
export function pinIcon(ctx, k, x, y, r) {
  // white glyph inside a pin
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(r / 10, r / 10);
  ctx.lineWidth = 2;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  const P = (...a) => {
    ctx.moveTo(a[0], a[1]);
    for (let i = 2; i < a.length; i += 2) ctx.lineTo(a[i], a[i + 1]);
  };
  if (k === 'capital') {
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5,
        q = i % 2 ? 2.7 : 6.6;
      ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q);
    }
    ctx.closePath();
    ctx.fill();
  } else if (k === 'city') {
    ctx.rect(-5, -1, 4, 6);
    ctx.rect(0, -5.5, 5, 10.5);
    ctx.fill();
  } else if (k === 'fort') {
    P(-5, 5, -5, -4, -2.5, -4, -2.5, -1.5, -1.2, -1.5, -1.2, -4, 1.2, -4, 1.2, -1.5, 2.5, -1.5, 2.5, -4, 5, -4, 5, 5);
    ctx.closePath();
    ctx.fill();
  } else if (k === 'port') {
    ctx.arc(0, -4, 1.6, 0, 7);
    P(0, -2.4, 0, 5.4);
    ctx.moveTo(-5, 1);
    ctx.quadraticCurveTo(-4, 5.4, 0, 5.4);
    ctx.quadraticCurveTo(4, 5.4, 5, 1);
    P(-2.6, 0, 2.6, 0);
    ctx.stroke();
  } else if (k === 'air') {
    P(
      0,
      -6,
      1.2,
      -2,
      6,
      1.4,
      6,
      3,
      1.2,
      1.6,
      0.9,
      4.2,
      2.6,
      5.6,
      2.6,
      6.4,
      0,
      5.7,
      -2.6,
      6.4,
      -2.6,
      5.6,
      -0.9,
      4.2,
      -1.2,
      1.6,
      -6,
      3,
      -6,
      1.4,
      -1.2,
      -2,
    );
    ctx.closePath();
    ctx.fill();
  } else if (k === 'battle') {
    P(-5, -5, 5, 5);
    P(5, -5, -5, 5);
    P(-5.4, 2, -2, 5.4);
    P(5.4, 2, 2, 5.4);
    ctx.stroke();
  } else if (k === 'nuke') {
    ctx.arc(0, 0, 1.5, 0, 7);
    ctx.fill();
    for (let i = 0; i < 3; i++) {
      const a = -Math.PI / 2 + i * 2.0944;
      ctx.beginPath();
      ctx.arc(0, 0, 6.4, a - 0.5, a + 0.5);
      ctx.arc(0, 0, 2.6, a + 0.5, a - 0.5, true);
      ctx.fill();
    }
  } else if (k === 'res') {
    P(0, -6, 5, 0, 0, 6, -5, 0);
    ctx.closePath();
    ctx.fill();
  } else if (k === 'ruin') {
    P(-5, 5, 5, 5);
    P(-3.6, 4, -3.6, -3);
    P(0, 4, 0, 0);
    P(3.6, 4, 3.6, -4);
    P(-5, -4.4, -1.6, -4.4);
    ctx.stroke();
  } else {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4,
        q = i % 2 ? 2 : 6.4;
      ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
const smooth = (ctx, p) => {
  ctx.moveTo(p[0][0], p[0][1]);
  for (let i = 1; i < p.length - 1; i++) {
    const m = [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2];
    ctx.quadraticCurveTo(p[i][0], p[i][1], m[0], m[1]);
  }
  const e = p.at(-1);
  ctx.lineTo(e[0], e[1]);
};
export function arrowShape(ctx, p, w, style, color) {
  if (p.length < 2) return;
  const e = p.at(-1);
  let j = p.length - 2;
  const head = w * 2.3;
  while (j > 0 && Math.hypot(e[0] - p[j][0], e[1] - p[j][1]) < head * 0.9) j--;
  const a = Math.atan2(e[1] - p[j][1], e[0] - p[j][0]),
    hx = e[0] - Math.cos(a) * head,
    hy = e[1] - Math.sin(a) * head;
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  if (style === 'route') {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, w * 0.32);
    ctx.setLineDash([w * 0.9, w * 0.6]);
    ctx.beginPath();
    smooth(ctx, p);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const mid = [...p.slice(0, j + 1), [hx, hy]],
    L = [],
    R = [],
    n = mid.length;
  if (n < 2) {
    ctx.restore();
    return;
  }
  for (let i = 0; i < n; i++) {
    const q = mid[Math.max(0, i - 1)],
      r = mid[Math.min(n - 1, i + 1)],
      t = Math.atan2(r[1] - q[1], r[0] - q[0]),
      h = (w * (0.95 - (0.45 * i) / (n - 1))) / 1.6;
    L.push([mid[i][0] - Math.sin(t) * h, mid[i][1] + Math.cos(t) * h]);
    R.unshift([mid[i][0] + Math.sin(t) * h, mid[i][1] - Math.cos(t) * h]);
  }
  const hw = w * 1.15;
  ctx.beginPath();
  smooth(ctx, L);
  ctx.lineTo(hx - Math.sin(a) * hw, hy + Math.cos(a) * hw);
  ctx.lineTo(e[0], e[1]);
  ctx.lineTo(hx + Math.sin(a) * hw, hy - Math.cos(a) * hw);
  ctx.lineTo(R[0][0], R[0][1]);
  for (let i = 1; i < R.length; i++) ctx.lineTo(R[i][0], R[i][1]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.9;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(255,255,255,.85)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
}
export const markPx = m => (m.pts || [m.at]).map(q => view.project(q[0], q[1]));
export function drawMarks(ctx, st) {
  const dpr = view.dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.textBaseline = 'middle';
  for (const m of M.marks) {
    if (m.type !== 'arrow') continue;
    const p = markPx(m);
    if (p.some(q => !q[2])) continue;
    if (p.some((q, i) => i && Math.abs(q[0] - p[i - 1][0]) > view.w)) continue;
    const w = Math.max(5, Math.min(40, (m.size * view.k) / 4000));
    arrowShape(ctx, p, w, m.style, m.color);
    if (m.id === M.markSel) {
      ctx.strokeStyle = st.sel;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      smooth(ctx, p);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (m.label) {
      const c = p[p.length >> 1];
      tag(ctx, st, m.label, c[0], c[1] - w - 9, 13);
    }
  }
  for (const m of M.marks) {
    if (m.type === 'arrow') continue;
    const [p] = markPx(m);
    if (!p[2] || p[0] < -200 || p[0] > view.w + 200 || p[1] < -60 || p[1] > view.h + 60) continue;
    if (m.type === 'text') {
      const s = Math.max(8, Math.min(110, (m.size * view.k) / 4000));
      ctx.font = (m.italic ? st.seaFont : st.font).replace('$', s + 'px');
      ctx.textAlign = 'center';
      ctx.lineWidth = Math.max(3, s * 0.16);
      ctx.strokeStyle = st.halo;
      ctx.strokeText(m.label, p[0], p[1]);
      ctx.fillStyle = m.color || st.text;
      ctx.fillText(m.label, p[0], p[1]);
      if (m.id === M.markSel) {
        const w = ctx.measureText(m.label).width / 2 + 8;
        ctx.strokeStyle = st.sel;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(p[0] - w, p[1] - s * 0.7, w * 2, s * 1.4);
      }
      continue;
    }
    const r = m.id === M.markSel ? 13 : 11;
    ctx.beginPath();
    ctx.arc(p[0], p[1], r, 0, 7);
    ctx.fillStyle = m.color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = m.id === M.markSel ? st.sel : '#fff';
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle = '#fff';
    pinIcon(ctx, m.kind, p[0], p[1], r * 0.86);
    if (m.label) tag(ctx, st, m.label, p[0], p[1] + r + 10, 13);
  }
}
function tag(ctx, st, t, x, y, s) {
  ctx.font = st.smallFont.replace('$', s + 'px');
  ctx.textAlign = 'center';
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = st.halo;
  ctx.strokeText(t, x, y);
  ctx.fillStyle = st.text;
  ctx.fillText(t, x, y);
}
export function hitMark(x, y) {
  for (let i = M.marks.length - 1; i >= 0; i--) {
    const m = M.marks[i],
      p = markPx(m);
    if (p.some(q => !q[2])) continue;
    if (m.type === 'arrow') {
      for (let k = 1; k < p.length; k++) {
        const a = p[k - 1],
          b = p[k],
          dx = b[0] - a[0],
          dy = b[1] - a[1],
          t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        if (Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y) < 9) return m;
      }
    } else if (m.type === 'text') {
      const s = Math.max(8, Math.min(110, (m.size * view.k) / 4000));
      if (Math.abs(x - p[0][0]) < s * m.label.length * 0.36 + 6 && Math.abs(y - p[0][1]) < s * 0.8 + 4) return m;
    } else if (Math.hypot(x - p[0][0], y - p[0][1]) < 15) return m;
  }
  return null;
}
