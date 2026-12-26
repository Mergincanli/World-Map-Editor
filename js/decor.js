// Compass rose, ships and sea beasts for the old map styles. They look for open water by themselves.
import { view } from './view.js';

const W = 180,
  H = 90,
  RAD = Math.PI / 180;
/* land: 180 x 90 mask; seas: places already taken by sea names. Returns [{ kind, lon, lat, r }], r in degrees */
export function openWater(land, seas) {
  const pts = [],
    shore = [];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (
        land[i] &&
        !(
          land[y * W + ((x + 1) % W)] &&
          land[y * W + ((x + W - 1) % W)] &&
          land[Math.max(0, y - 1) * W + x] &&
          land[Math.min(H - 1, y + 1) * W + x]
        )
      )
        shore.push([x * 2 - 179, 89 - y * 2]);
      else if (!land[i] && Math.abs(89 - y * 2) < 54 && x % 2 && y % 2) pts.push([x * 2 - 179, 89 - y * 2]);
    }
  const d = (a, b) => {
      let l = Math.abs(a[0] - b[0]);
      if (l > 180) l = 360 - l;
      return Math.hypot(l * Math.cos(((a[1] + b[1]) / 2) * RAD), a[1] - b[1]);
    },
    free = pts.map(p => {
      let m = 60;
      for (const s of shore) {
        const v = d(p, s);
        if (v < m) m = v;
      }
      for (const s of seas) m = Math.min(m, Math.max(0, d(p, s) - 5));
      if (Math.abs(p[0]) > 150) m = Math.min(m * 0.6, 10);
      return m;
    });
  const out = [];
  for (const kind of ['rose', 'ship', 'serpent', 'ship2', 'whale', 'ship', 'serpent']) {
    let b = -1,
      bv = 6.5;
    pts.forEach((p, i) => {
      let v = free[i];
      for (const o of out) v = Math.min(v, d(p, [o.lon, o.lat]) * 0.5 - o.r * 0.4);
      if (v > bv) {
        bv = v;
        b = i;
      }
    });
    if (b < 0) break;
    out.push({ kind, lon: pts[b][0], lat: pts[b][1], r: Math.min(kind === 'rose' ? 14 : 9, bv * 0.85) });
  }
  return out;
}

const D = {
  // drawn in a box from -50 to 50
  rose(x, c) {
    x.lineWidth = 1;
    for (const q of [30, 32.5, 19]) {
      x.beginPath();
      x.arc(0, 0, q, 0, 7);
      x.stroke();
    }
    for (let i = 0; i < 64; i++) {
      const a = (i * Math.PI) / 32;
      x.beginPath();
      x.moveTo(Math.cos(a) * 30, Math.sin(a) * 30);
      x.lineTo(Math.cos(a) * 32.5, Math.sin(a) * 32.5);
      x.stroke();
    }
    const ray = (a, l, w) => {
      const t = [Math.cos(a) * l, Math.sin(a) * l],
        g = q => [Math.cos(a + (q * Math.PI) / 4) * w, Math.sin(a + (q * Math.PI) / 4) * w];
      for (const s of [-1, 1]) {
        const b = g(s);
        x.beginPath();
        x.moveTo(0, 0);
        x.lineTo(...t);
        x.lineTo(...b);
        x.closePath();
        x.fillStyle = s > 0 ? c.ink : c.paper;
        x.fill();
        x.stroke();
      }
    };
    for (let i = 0; i < 8; i++) ray(((i + 0.5) * Math.PI) / 4, 25, 5);
    for (let i = 0; i < 4; i++) ray(((i + 0.5) * Math.PI) / 2, 33, 8);
    for (let i = 0; i < 4; i++) ray((i * Math.PI) / 2, 43, 10);
    x.beginPath();
    x.arc(0, 0, 2.6, 0, 7);
    x.fillStyle = c.accent;
    x.fill();
    x.stroke();
    x.fillStyle = c.accent;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.font = c.font.replace('$', '13px');
    x.fillText('N', 0, -50.5);
    x.fillStyle = c.ink;
    x.font = c.font.replace('$', '10px');
    x.fillText('E', 49, 0.5);
    x.fillText('S', 0, 49.5);
    x.fillText('W', -49.5, 0.5);
  },
  ship(x, c) {
    const P = (pts, fill = c.paper) => {
        x.beginPath();
        pts.forEach((p, i) => (p.length > 2 ? x.quadraticCurveTo(...p) : x[i ? 'lineTo' : 'moveTo'](...p)));
        x.closePath();
        x.fillStyle = fill;
        x.fill();
        x.stroke();
      },
      L = (...p) => {
        x.beginPath();
        x.moveTo(p[0], p[1]);
        for (let i = 2; i < p.length; i += 2) x.lineTo(p[i], p[i + 1]);
        x.stroke();
      };
    x.lineWidth = 1.5;
    L(-16, 20, -16, -26);
    L(4, 20, 4, -40);
    L(22, 20, 22, -20);
    L(28, 16, 47, 4);
    L(4, -36, -16, -23);
    L(4, -36, 22, -18);
    L(22, -17, 46, 5);
    const sail = (a, y0, y1, w0, w1) => {
      P([
        [a - w0, y0],
        [a + w0, y0],
        [a + w1 + 9, (y0 + y1) / 2, a + w1, y1],
        [a + 4, y1 - 5, a - w1, y1],
        [a - w1 + 8, (y0 + y1) / 2, a - w0, y0],
      ]);
      x.save();
      x.lineWidth = 0.8;
      for (const t of [0.3, 0.55, 0.78]) L(a + w0 + 3 + t * 2, y0 + (y1 - y0) * t, a + w0 - 3, y0 + (y1 - y0) * t + 1);
      x.restore();
    };
    sail(4, -33, -18, 7, 9);
    sail(4, -16, 4, 10, 13);
    sail(-16, -21, -7, 6, 8);
    sail(-16, -5, 9, 8, 10);
    sail(22, -15, -2, 5, 7);
    sail(22, 0, 11, 7, 8);
    P([
      [30, 13],
      [45, 5],
      [35, 12, 38, 18],
    ]);
    x.fillStyle = c.accent;
    for (const [a, b] of [
      [4, -40],
      [-16, -26],
      [22, -20],
    ]) {
      x.beginPath();
      x.moveTo(a, b);
      x.quadraticCurveTo(a - 6, b - 5, a - 12, b - 1);
      x.quadraticCurveTo(a - 6, b, a, b + 4);
      x.closePath();
      x.fill();
    }
    P([
      [-34, 6],
      [-22, 9],
      [-20, 15],
      [22, 16],
      [30, 11],
      [36, 13],
      [30, 32],
      [27, 36, 20, 36],
      [-20, 36],
      [-29, 35, -31, 24],
    ]);
    x.lineWidth = 1;
    L(-32, 18, -20, 21, 24, 22, 33, 20);
    L(-31, 25, 30, 27);
    for (let i = 0; i < 6; i++) {
      x.fillStyle = c.ink;
      x.fillRect(-18 + i * 8, 28.5, 3, 2.6);
    }
    x.lineWidth = 1.2;
    for (const [a, b, w] of [
      [-44, 37, 26],
      [-16, 40, 30],
      [16, 38, 30],
      [-30, 45, 22],
      [4, 46, 24],
    ]) {
      x.beginPath();
      x.moveTo(a, b);
      x.quadraticCurveTo(a + w / 4, b - 5, a + w / 2, b);
      x.quadraticCurveTo(a + w * 0.75, b + 4, a + w, b - 1);
      x.stroke();
    }
  },
  ship2(x, c) {
    x.scale(-1, 1);
    D.ship(x, c);
  },
  serpent(x, c) {
    x.lineWidth = 1.6;
    const hump = (a, w, h) => {
      x.beginPath();
      x.moveTo(a - w, 24);
      x.bezierCurveTo(a - w, 24 - h * 1.4, a + w, 24 - h * 1.4, a + w, 24);
      x.lineTo(a + w - 7, 24);
      x.bezierCurveTo(a + w - 8, 24 - h * 0.72, a - w + 8, 24 - h * 0.72, a - w + 7, 24);
      x.closePath();
      x.fillStyle = c.paper;
      x.fill();
      x.stroke();
      x.save();
      x.lineWidth = 1;
      for (let i = 1; i < 9; i++) {
        const t = i / 9,
          u = 1 - t,
          X = u ** 3 * (a - w) + 3 * u * u * t * (a - w) + 3 * u * t * t * (a + w) + t ** 3 * (a + w),
          Y = 24 - 3 * u * t * h * 1.4;
        x.beginPath();
        x.arc(X, Y + 3, 2.6, 0.4, 2.8);
        x.stroke();
        x.beginPath();
        x.moveTo(X - 1.5, Y);
        x.lineTo(X, Y - 4);
        x.lineTo(X + 2, Y);
        x.fillStyle = c.ink;
        x.fill();
      }
      x.restore();
    };
    hump(12, 13, 26);
    hump(-12, 10, 19);
    x.beginPath();
    x.moveTo(-34, 24);
    x.quadraticCurveTo(-32, 10, -42, 4);
    x.quadraticCurveTo(-47, 2, -49, -6);
    x.quadraticCurveTo(-42, -4, -40, -1);
    x.quadraticCurveTo(-38, -7, -33, -8);
    x.quadraticCurveTo(-37, 2, -31, 8);
    x.quadraticCurveTo(-27, 14, -28, 24);
    x.closePath();
    x.fillStyle = c.paper;
    x.fill();
    x.stroke();
    x.beginPath();
    x.moveTo(30, 24);
    x.bezierCurveTo(24, 2, 42, -4, 30, -18);
    x.bezierCurveTo(26, -23, 20, -16, 12, -13);
    x.lineTo(14, -18);
    x.lineTo(9, -18);
    x.bezierCurveTo(14, -30, 26, -37, 35, -30);
    x.lineTo(41, -37);
    x.lineTo(40, -26);
    x.bezierCurveTo(52, -8, 34, 6, 40, 24);
    x.closePath();
    x.fillStyle = c.paper;
    x.fill();
    x.stroke();
    x.beginPath();
    x.arc(26, -26, 1.7, 0, 7);
    x.fillStyle = c.ink;
    x.fill();
    x.beginPath();
    x.moveTo(12, -14);
    x.quadraticCurveTo(5, -10, 2, -14);
    x.moveTo(12, -14);
    x.quadraticCurveTo(6, -8, 4, -7);
    x.strokeStyle = c.accent;
    x.stroke();
    x.strokeStyle = c.ink;
    x.lineWidth = 1;
    for (let i = 0; i < 6; i++) {
      x.beginPath();
      x.arc(39 - Math.sin(i * 0.6) * 4, -14 + i * 6, 3, 0.5, 2.6);
      x.stroke();
    }
    x.lineWidth = 1.2;
    for (const [a, b, w] of [
      [-46, 25, 24],
      [-24, 26, 24],
      [-2, 26, 28],
      [24, 26, 24],
      [-34, 32, 30],
      [2, 33, 34],
    ]) {
      x.beginPath();
      x.moveTo(a, b);
      x.quadraticCurveTo(a + w / 4, b - 4, a + w / 2, b);
      x.quadraticCurveTo(a + w * 0.75, b + 4, a + w, b);
      x.stroke();
    }
  },
  whale(x, c) {
    x.lineWidth = 1.6;
    x.beginPath();
    x.moveTo(-40, 18);
    x.bezierCurveTo(-46, -14, -8, -20, 14, 0);
    x.bezierCurveTo(24, 9, 32, 4, 33, -6);
    x.bezierCurveTo(24, -8, 22, -16, 24, -20);
    x.quadraticCurveTo(32, -18, 36, -12);
    x.quadraticCurveTo(40, -18, 49, -17);
    x.bezierCurveTo(49, -8, 42, -4, 39, -4);
    x.bezierCurveTo(40, 14, 24, 24, 10, 22);
    x.lineTo(-28, 24);
    x.quadraticCurveTo(-37, 24, -40, 18);
    x.closePath();
    x.fillStyle = c.paper;
    x.fill();
    x.stroke();
    x.beginPath();
    x.moveTo(-40, 14);
    x.quadraticCurveTo(-28, 17, -20, 8);
    x.stroke();
    x.lineWidth = 1;
    for (let i = 0; i < 6; i++) {
      x.beginPath();
      x.moveTo(-36 + i * 5, 17 + (i > 2 ? 0 : 1));
      x.quadraticCurveTo(-32 + i * 5, 21, -26 + i * 6, 22);
      x.stroke();
    }
    x.beginPath();
    x.arc(-22, 1, 1.9, 0, 7);
    x.fillStyle = c.ink;
    x.fill();
    for (let i = 0; i < 9; i++) {
      x.beginPath();
      x.moveTo(-8 + i * 4, -8 + i * 1.6);
      x.lineTo(-4 + i * 4, -3 + i * 1.8);
      x.stroke();
    }
    x.lineWidth = 1.4;
    for (const s of [-1, 1])
      for (const q of [6, 11]) {
        x.beginPath();
        x.moveTo(-20, -13);
        x.bezierCurveTo(-20, -26 - q, -20 + s * q, -28 - q, -20 + s * (q + 3), -18 - q * 0.4);
        x.stroke();
      }
    for (const [a, b, w] of [
      [-48, 25, 28],
      [-18, 26, 30],
      [12, 25, 28],
      [-32, 32, 30],
      [0, 33, 26],
    ]) {
      x.beginPath();
      x.moveTo(a, b);
      x.quadraticCurveTo(a + w / 4, b - 4, a + w / 2, b);
      x.quadraticCurveTo(a + w * 0.75, b + 4, a + w, b);
      x.stroke();
    }
  },
};
export function drawDecor(ctx, st, spots) {
  const ppd = view.pxPerDeg,
    fade = Math.min(1, Math.max(0, (34 - ppd) / 12));
  if (!fade) return;
  const c = { ink: st.ink, paper: st.land, accent: st.text === st.ink ? st.sel : st.text, font: st.font };
  for (const s of spots) {
    const p = view.project(s.lon, s.lat);
    if (!p[2] || (view.proj === 2 && Math.hypot(p[0] - view.w / 2, p[1] - view.h / 2) > view.k * 0.78)) continue;
    const r = Math.min(s.kind === 'rose' ? 105 : 62, s.r * ppd);
    if (r < 17 || p[0] < -r || p[0] > view.w + r || p[1] < -r || p[1] > view.h + r) continue;
    ctx.save();
    ctx.setTransform((view.dpr * r) / 50, 0, 0, (view.dpr * r) / 50, p[0] * view.dpr, p[1] * view.dpr);
    ctx.globalAlpha = fade * 0.88;
    ctx.strokeStyle = st.ink;
    ctx.lineJoin = ctx.lineCap = 'round';
    D[s.kind](ctx, c);
    ctx.restore();
  }
}
