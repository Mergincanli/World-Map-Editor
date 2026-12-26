// Pointer, touch and keyboard: what each tool does to the map.
import { view } from './view.js';
import {
  M,
  begin,
  end,
  edit,
  emit,
  undo,
  newNation,
  sphereOf,
  carve,
  raiseLand,
  sinkLand,
  splitAlong,
  uid,
} from './model.js';
import { roughen, quantizeLine, simplifyLine, ringArea, reverseRing, Q } from './geo.js';
import { hitMark, arrowShape, markPx } from './labels.js';
import { divide } from './gen.js';

export const T = {
  tool: 'select',
  brush: 0,
  scope: { paint: 'provinces', sphere: 'country' },
  exact: true,
  wobble: 0.25,
  lock: false,
  target: 'country',
  land: 'raise',
  landOwner: 'none',
  parts: true,
  coast: 0.55,
  pin: 'capital',
  arrow: 'attack',
  contested: false,
  color: '#c0392b',
  hover: -1,
  hoverNation: 0,
  stroke: null,
  cursor: null,
  drawing: null,
};
export const TOOLS = {
  select: ['Select', 'V', 'Click a country to open it. Drag to move the map, scroll to zoom.'],
  paint: [
    'Paint',
    'B',
    'Click or drag over land to hand it to the chosen country. Alt-click picks a country up from the map.',
  ],
  sphere: ['Sphere', 'S', 'Click countries to bring them into the chosen sphere. Click again to take them out.'],
  redraw: ['Redraw', 'R', 'Draw a loop around any area. The border follows your line exactly.'],
  split: ['Split', 'C', 'Draw a line across a country. The smaller side breaks away as a new country.'],
  land: ['Land', 'L', 'Draw a loop on the sea to raise land, or on land to sink it.'],
  marker: ['Marker', 'M', 'Click to drop a marker, then name it above.'],
  arrow: ['Arrow', 'A', 'Drag along the path of an offensive or a trade route.'],
  text: ['Text', 'T', 'Click where the label should go, then type above.'],
};
let api, el;
const ptrs = new Map();
let pan = null,
  pinch = null,
  space = false,
  moved = 0,
  vel = [0, 0],
  glide = 0,
  zoomGoal = 0,
  zoomPt = null,
  dragMark = null;

const at = e => {
  const r = el.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};
export const pickAt = (x, y) => {
  const p = view.unproject(x, y);
  return p ? M.mesh.pick(p[0], p[1]) : -1;
};
export function setTool(t) {
  cancel();
  T.tool = t;
  if (t !== 'select') M.markSel = null;
  api.toolChanged();
}
export function eyedrop(x, y) {
  const id = pickAt(x, y);
  const o = id >= 0 ? M.owner[id] : 0;
  if (!o) return;
  if (T.tool === 'sphere') {
    const s = sphereOf(id)[0];
    if (s) M.sphere = s;
  } else M.active = o;
  emit('lists', 'tool');
}

/* ---------- strokes ---------- */
function under(x, y) {
  // province ids below the brush
  const r = T.brush,
    o = [],
    c = pickAt(x, y);
  if (c >= 0) o.push(c);
  if (!r) return o;
  const pts = [];
  for (let i = 0; i < 8; i++) {
    const p = view.unproject(x + Math.cos((i * Math.PI) / 4) * r * 1.1, y + Math.sin((i * Math.PI) / 4) * r * 1.1);
    if (p) pts.push(p);
  }
  const m = view.unproject(x, y);
  if (!pts.length || !m) return o;
  let x0 = 1e9,
    y0 = 1e9,
    x1 = -1e9,
    y1 = -1e9;
  for (const p of pts) {
    let l = p[0];
    if (l - m[0] > 180) l -= 360;
    if (l - m[0] < -180) l += 360;
    x0 = Math.min(x0, l);
    x1 = Math.max(x1, l);
    y0 = Math.min(y0, p[1]);
    y1 = Math.max(y1, p[1]);
  }
  for (const id of M.mesh.near([x0 * Q, y0 * Q, x1 * Q, y1 * Q])) {
    if (id === c) continue;
    const p = M.mesh.provs[id],
      q = view.project(p.cx, p.cy);
    if (q[2] && Math.hypot(q[0] - x, q[1] - y) <= r) o.push(id);
  }
  return o;
}
function dab(x, y) {
  const s = T.stroke;
  let ch = false;
  for (const id of under(x, y)) {
    const o = M.owner[id];
    if (T.lock && o !== s.from) continue;
    if (T.tool === 'paint') {
      const to = s.erase ? 0 : M.active;
      if (T.scope.paint === 'country' && o && o !== to) {
        for (const p of M.mesh.provs) if (p?.polys && M.owner[p.id] === o) M.owner[p.id] = to;
        ch = true;
      } else if (o !== to) {
        M.owner[id] = to;
        ch = true;
      }
    } else {
      const S = M.sphere,
        L = M.level;
      if (T.scope.sphere === 'country') {
        const n = M.nations[o];
        if (!n) continue;
        if (T.contested) {
          const v = s.off ? 0 : S;
          if (n.s2 !== v || n.l2 !== L) {
            n.s2 = v;
            n.l2 = L;
            ch = true;
          }
        } else {
          const v = s.off ? 0 : S;
          if (n.s !== v || (v && n.l !== L)) {
            n.s = v;
            n.l = L;
            if (n.s2 === v) n.s2 = 0;
            ch = true;
          }
        }
      } else {
        const v = s.off || !S ? 1 : (S + 1) | (L << 8);
        if (M.ov[id] !== v) {
          M.ov[id] = v;
          ch = true;
        }
      }
    }
  }
  return ch;
}
function startStroke(x, y) {
  const id = pickAt(x, y),
    o = id >= 0 ? M.owner[id] : 0;
  T.stroke = { x, y, from: o, changed: false };
  if (T.tool === 'paint') {
    if (!M.active || !M.nations[M.active]) {
      M.active = newNation();
      emit('lists');
    }
    begin('Paint');
  } else {
    if (!M.sphere && M.spheres.some(Boolean)) M.sphere = M.spheres.findIndex(Boolean);
    if (!M.sphere) {
      T.stroke = null;
      api.toast('Make a sphere first, in the Spheres panel.');
      api.openTab('spheres');
      return;
    }
    begin('Sphere');
    const n = M.nations[o];
    if (n && T.scope.sphere === 'country')
      T.stroke.off = T.contested ? n.s2 === M.sphere && n.l2 === M.level : n.s === M.sphere && n.l === M.level;
    else if (id >= 0) {
      const s = sphereOf(id);
      T.stroke.off = s[0] === M.sphere && s[1] === M.level;
    }
  }
  dabs(x, y);
}
function dabs(x, y) {
  // a trail of dabs from the last point to this one
  const s = T.stroke,
    d = Math.hypot(x - s.x, y - s.y),
    st = Math.max(3, T.brush * 0.45),
    n = Math.max(1, Math.ceil(d / st));
  let ch = false;
  for (let i = 1; i <= n; i++) ch = dab(s.x + ((x - s.x) * i) / n, s.y + ((y - s.y) * i) / n) || ch;
  if (ch) {
    s.changed = true;
    emit('state');
  }
  s.x = x;
  s.y = y;
}
export function cancel() {
  if (T.stroke) {
    const p = M.pending;
    T.stroke = null;
    if (p) {
      end(true);
      undo();
      M.redoStack.pop();
    }
  }
  T.drawing = null;
  api?.paintOverlay();
}

/* ---------- freehand lines ---------- */
function linePts() {
  // screen path -> tidy degrees, not wrapped at the date line
  const px = simplifyLine(T.drawing.px, 1.1),
    o = [];
  for (const p of px) {
    const q = view.unprojectFlat(p[0], p[1]);
    if (!q) continue;
    if (o.length && view.proj !== 0) {
      while (q[0] - o.at(-1)[0] > 180) q[0] -= 360;
      while (q[0] - o.at(-1)[0] < -180) q[0] += 360;
    }
    o.push([q[0], Math.max(-89.9, Math.min(89.9, q[1]))]);
  }
  return o;
}
function areas(pts, wob, lim) {
  // closed path -> clean polygons on the grid, one copy per side of the date line
  const pc = globalThis.polygonClipping,
    ring = roughen(pts, wob, Math.random() * 1e9, true).map(p => [Math.round(p[0] * Q) / Q, Math.round(p[1] * Q) / Q]);
  let mp;
  try {
    mp = pc.union([[...ring, ring[0]]]);
  } catch {
    return [];
  }
  const out = [];
  for (const k of [-360, 0, 360]) {
    const sh = mp.map(p => p.map(r => r.map(q => [q[0] + k, q[1]])));
    const xs = sh.flat(2).map(q => q[0]);
    if (Math.min(...xs) >= lim || Math.max(...xs) <= -lim) continue;
    let c;
    try {
      c = pc.intersection(sh, [
        [
          [-lim, -89.9],
          [lim, -89.9],
          [lim, 89.9],
          [-lim, 89.9],
          [-lim, -89.9],
        ],
      ]);
    } catch {
      continue;
    }
    for (const p of c) {
      const rs = p
        .map(r => Int32Array.from(quantizeLine(r.slice(0, -1))))
        .filter(r => r.length >= 6)
        .map((r, i) => (ringArea(r) > 0 === (i === 0) ? r : reverseRing(r)));
      if (rs.length && Math.abs(ringArea(rs[0])) > 200) out.push(rs);
    }
  }
  return out;
}
function finishDraw() {
  const d = T.drawing;
  T.drawing = null;
  if (!d) return;
  const len = d.px.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - d.px[i - 1][0], p[1] - d.px[i - 1][1]) : 0), 0);
  if (len < 24) {
    api.toast(TOOLS[T.tool][2]);
    return;
  }
  const t0 = performance.now();
  T.drawing = d;
  const pts = linePts();
  T.drawing = null;
  if (T.tool === 'arrow') {
    const px = simplifyLine(d.px, 5),
      g = px.map(p => view.unprojectFlat(p[0], p[1])).filter(Boolean);
    if (g.length > 1)
      edit('Arrow', () => {
        const m = {
          id: uid(),
          type: 'arrow',
          pts: g.map(p => p.map(v => +v.toFixed(3))),
          style: T.arrow,
          color: T.color,
          size: (17 * 4000) / view.k,
          label: '',
        };
        M.marks.push(m);
        M.markSel = m.id;
      });
    emit('tool');
    return;
  }
  if (T.tool === 'split') {
    const mid = [0.5, 0.35, 0.65, 0.25, 0.75]
        .map(f => {
          const p = d.px[Math.floor((d.px.length - 1) * f)],
            id = pickAt(p[0], p[1]);
          return id >= 0 ? M.owner[id] : 0;
        })
        .filter(Boolean),
      n = mid.sort((a, b) => mid.filter(v => v === b).length - mid.filter(v => v === a).length)[0];
    if (!n) {
      api.toast('Start and end outside the country, and cross it in one stroke.');
      return;
    }
    if (pts.length > 1) {
      const e = (a, b) => [b[0] + (b[0] - a[0]) * 0.4, b[1] + (b[1] - a[1]) * 0.4];
      pts.unshift(e(pts[1], pts[0]));
      pts.push(e(pts.at(-2), pts.at(-1)));
    }
    begin('Split');
    const ids = splitAlong(Int32Array.from(quantizeLine(roughen(pts, T.wobble, Math.random() * 1e9, false))), n);
    if (!ids || !ids.length) {
      end(true);
      undo();
      M.redoStack.pop();
      api.toast('That line does not cut all the way through. Start and end outside the country.');
      return;
    }
    const src = M.nations[n],
      k = newNation({ name: 'New ' + src.name, s: src.s, l: src.l });
    for (const id of ids) M.owner[id] = k;
    end(true);
    M.sel = M.active = k;
    emit('state', 'lists', 'geom', 'tool');
    api.openNation(k, true);
    api.toast(`${M.nations[k].name} broke away from ${src.name}. Name it on the right.`);
    return;
  }
  const raise = T.tool === 'land' && T.land === 'raise',
    A = areas(pts, T.tool === 'land' ? T.coast : T.exact ? T.wobble : 0, raise ? 180 : 179.999);
  if (!A.length) return;
  begin(T.tool === 'land' ? (raise ? 'Raise land' : 'Sink land') : 'Redraw');
  let ok = false,
    msg = '';
  if (raise) {
    if (T.landOwner === 'new') M.active = newNation();
    const ids = raiseLand(A, T.landOwner === 'none' ? 0 : M.active, 'New land');
    ok = ids.length > 0;
    if (ok && T.parts) divide(ids);
    if (ok && T.landOwner === 'new') M.sel = M.active;
    msg = 'There is already land everywhere inside that loop.';
  } else if (T.tool === 'land') {
    const r = carve(A, () => true, true);
    if (r.inside.length) {
      sinkLand(r.inside);
      ok = true;
    }
    msg = 'There is no land inside that loop.';
  } else {
    const c = pts[0],
      sph = T.target === 'sphere';
    if (sph && !M.sphere) {
      end(false);
      api.toast('Make a sphere first, in the Spheres panel.');
      return;
    }
    if (!sph && !M.nations[M.active]) {
      M.active = newNation();
    }
    let from = 0;
    if (T.lock) {
      const cnt = new Map();
      const id0 = M.mesh.pick(((c[0] + 540) % 360) - 180, c[1]);
      if (id0 >= 0) from = M.owner[id0];
      if (!from) {
        for (const id of M.mesh.near([
          Math.min(...pts.map(p => p[0])) * Q,
          Math.min(...pts.map(p => p[1])) * Q,
          Math.max(...pts.map(p => p[0])) * Q,
          Math.max(...pts.map(p => p[1])) * Q,
        ])) {
          const o = M.owner[id];
          if (o !== M.active) cnt.set(o, (cnt.get(o) || 0) + M.mesh.provs[id].area);
        }
        from = [...cnt].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
      }
    }
    const take = id => (sph || M.owner[id] !== M.active) && (!T.lock || M.owner[id] === from),
      r = carve(A, take, T.exact);
    for (const id of r.inside)
      if (sph) M.ov[id] = (M.sphere + 1) | (M.level << 8);
      else M.owner[id] = M.active;
    ok = r.inside.length > 0;
    msg = 'Nothing changed: no land of another country inside that loop.';
  }
  if (!ok) {
    end(true);
    undo();
    M.redoStack.pop();
    api.toast(msg);
    return;
  }
  end(true);
  emit('state', 'lists', 'geom', 'tool');
  if (raise && T.landOwner === 'new') api.openNation(M.active, true);
  T.lastMs = performance.now() - t0;
}

/* ---------- pointers ---------- */
const panning = e => e.button === 1 || e.button === 2 || space || T.tool === 'select';
function down(e) {
  if (e.pointerType === 'mouse' && ptrs.size) return;
  el.focus({ preventScroll: true });
  el.setPointerCapture(e.pointerId);
  const p = at(e);
  ptrs.set(e.pointerId, p);
  moved = 0;
  vel = [0, 0];
  glide = 0;
  zoomGoal = 0;
  if (ptrs.size === 2) {
    cancel();
    pan = null;
    dragMark = null;
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    return;
  }
  if (e.altKey && e.button === 0) {
    eyedrop(...p);
    return;
  }
  if (T.tool === 'select' && e.button === 0 && !space) {
    const m = hitMark(...p);
    if (m) {
      M.markSel = m.id;
      dragMark = { m, last: p, began: false };
      emit('tool', 'marks');
      return;
    }
  }
  if (panning(e)) {
    pan = { last: p, t: performance.now(), btn: e.button };
    el.style.cursor = 'grabbing';
    return;
  }
  if (T.tool === 'paint' || T.tool === 'sphere') startStroke(...p);
  else if (T.tool === 'marker' || T.tool === 'text') place(...p);
  else T.drawing = { px: [p] };
}
function move(e) {
  const p = at(e);
  if (ptrs.has(e.pointerId)) {
    const o = ptrs.get(e.pointerId);
    moved += Math.hypot(p[0] - o[0], p[1] - o[1]);
    ptrs.set(e.pointerId, p);
  }
  if (pinch && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()],
      d = Math.hypot(a[0] - b[0], a[1] - b[1]),
      c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    view.panBy(c[0] - pinch.c[0], c[1] - pinch.c[1]);
    view.zoomAt(d / pinch.d, c[0], c[1]);
    pinch = { d, c };
    api.viewChanged(true);
    return;
  }
  if (dragMark) {
    if (moved > 4) {
      if (!dragMark.began) {
        begin('Move');
        dragMark.began = true;
      }
      const m = (dragMark.m = M.marks.find(q => q.id === dragMark.m.id)),
        px = markPx(m).map(q => [q[0] + p[0] - dragMark.last[0], q[1] + p[1] - dragMark.last[1]]),
        g = px.map(q => view.unprojectFlat(...q));
      if (g.every(Boolean)) {
        if (m.pts) m.pts = g;
        else m.at = g[0];
      }
      dragMark.last = p;
      api.paintOverlay();
    }
    return;
  }
  if (pan) {
    const n = performance.now(),
      dt = Math.max(1, n - pan.t),
      dx = p[0] - pan.last[0],
      dy = p[1] - pan.last[1];
    view.panBy(dx, dy);
    vel = [vel[0] * 0.6 + (dx / dt) * 0.4, vel[1] * 0.6 + (dy / dt) * 0.4];
    pan.last = p;
    pan.t = n;
    api.viewChanged(true);
    return;
  }
  T.cursor = p;
  if (T.stroke) {
    dabs(...p);
    api.paintOverlay();
    return;
  }
  if (T.drawing) {
    for (const c of e.getCoalescedEvents?.() || [e]) {
      const q = at(c),
        l = T.drawing.px.at(-1);
      if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 2.5) T.drawing.px.push(q);
    }
    api.paintOverlay();
    return;
  }
  if (e.pointerType === 'mouse') api.hover(p[0], p[1]);
}
function up(e) {
  if (!ptrs.has(e.pointerId)) return;
  const p = at(e);
  ptrs.delete(e.pointerId);
  if (pinch) {
    if (ptrs.size < 2) {
      pinch = null;
      for (const v of ptrs.values()) {
        pan = { last: v, t: performance.now() };
      }
    }
    return;
  }
  if (dragMark) {
    if (dragMark.began) end(true);
    dragMark = null;
    emit('marks');
    return;
  }
  if (pan) {
    const click = moved < 5 && pan.btn !== 1;
    const old = performance.now() - pan.t;
    pan = null;
    cursor();
    if (click) {
      if (T.tool === 'select') api.clicked(p[0], p[1]);
      else if (e.button === 2) eyedrop(p[0], p[1]);
    } else if (old < 60 && Math.hypot(...vel) > 0.15) {
      glide = performance.now();
      api.kick();
    }
    return;
  }
  if (T.stroke) {
    const s = T.stroke;
    T.stroke = null;
    end(s.changed);
    if (s.changed) emit('state', 'lists', 'tool');
    return;
  }
  if (T.drawing) {
    finishDraw();
    api.paintOverlay();
  }
}
function place(x, y) {
  const g = view.unproject(x, y);
  if (!g) return;
  const p = g.map(v => +v.toFixed(3));
  edit('Marker', () => {
    const m =
      T.tool === 'text'
        ? { id: uid(), type: 'text', at: p, label: 'New label', size: (24 * 4000) / view.k, color: '', italic: false }
        : { id: uid(), type: 'pin', at: p, kind: T.pin, label: '', color: T.color };
    M.marks.push(m);
    M.markSel = m.id;
  });
  emit('tool');
  api.focusMark();
}
export function cursor() {
  el.style.cursor = space
    ? 'grab'
    : T.tool === 'select'
      ? 'default'
      : T.tool === 'paint' || T.tool === 'sphere'
        ? T.brush
          ? 'none'
          : 'crosshair'
        : 'crosshair';
}

/* called every frame while something moves; returns true while it should go on */
export function animate(dt) {
  let go = false;
  if (glide) {
    view.panBy(vel[0] * dt, vel[1] * dt);
    const f = Math.exp(-dt / 210);
    vel = [vel[0] * f, vel[1] * f];
    if (Math.hypot(...vel) < 0.012) glide = 0;
    else go = true;
    api.viewChanged(true);
  }
  if (zoomGoal) {
    const f = 1 - Math.exp(-dt / 65),
      k = view.k * Math.pow(zoomGoal / view.k, f);
    view.zoomAt(k / view.k, zoomPt[0], zoomPt[1]);
    if (Math.abs(Math.log(zoomGoal / view.k)) < 0.004) zoomGoal = 0;
    else go = true;
    api.viewChanged(true);
  }
  return go;
}
export function zoomBy(f, x = view.w / 2, y = view.h / 2) {
  const base = zoomGoal || view.k;
  zoomGoal = Math.max(view.minK(), Math.min(view.maxK(), base * f));
  zoomPt = [x, y];
  glide = 0;
  api.kick();
}
export const stopMotion = () => {
  zoomGoal = 0;
  glide = 0;
};

const ringOn = () => T.cursor && T.brush && (T.tool === 'paint' || T.tool === 'sphere');
export const hasCursor = () => !!(ringOn() || T.drawing);
export function drawCursor(ctx) {
  // brush ring and the line being drawn
  const c = T.cursor,
    d = view.dpr;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  const col =
    T.tool === 'sphere' || (T.tool === 'redraw' && T.target === 'sphere')
      ? M.spheres[M.sphere]?.color
      : T.tool === 'land'
        ? T.land === 'raise'
          ? '#5a8f4e'
          : '#3f7fa6'
        : T.tool === 'arrow'
          ? T.color
          : M.nations[M.active]?.color;
  if (ringOn()) {
    ctx.beginPath();
    ctx.arc(c[0], c[1], T.brush, 0, 7);
    ctx.fillStyle = (col || '#888888') + '33';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = col || '#888';
    ctx.stroke();
  }
  if (T.drawing) {
    const p = T.drawing.px;
    if (T.tool === 'arrow') {
      arrowShape(ctx, simplifyLine(p, 5), 17, T.arrow, T.color);
      return;
    }
    ctx.beginPath();
    ctx.moveTo(...p[0]);
    for (const q of p) ctx.lineTo(...q);
    if (T.tool !== 'split') {
      ctx.fillStyle = (col || '#888888') + '40';
      ctx.fill();
    }
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.stroke();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = T.tool === 'split' ? '#c0392b' : col || '#333';
    ctx.stroke();
    if (T.tool !== 'split' && p.length > 6) {
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(...p[0]);
      ctx.lineTo(...p.at(-1));
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

export function bind(element, a) {
  el = element;
  api = a;
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', e => {
    ptrs.delete(e.pointerId);
    pinch = null;
    pan = null;
    dragMark = null;
    cancel();
  });
  el.addEventListener('pointerleave', () => {
    T.cursor = null;
    api.hover(null);
  });
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('dblclick', e => {
    if (T.tool === 'select') zoomBy(2, ...at(e));
  });
  el.addEventListener(
    'wheel',
    e => {
      e.preventDefault();
      const p = at(e);
      if (!e.ctrlKey && e.deltaMode === 0 && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) {
        view.panBy(-e.deltaX, 0);
        api.viewChanged(true);
        return;
      }
      const d = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 300 : e.deltaY;
      zoomBy(Math.exp(-Math.max(-240, Math.min(240, d)) * (e.ctrlKey ? 0.012 : 0.0022)), ...p);
    },
    { passive: false },
  );
  addEventListener('keydown', e => {
    const f = e.target.closest?.('input,textarea,select,[contenteditable]');
    if (document.querySelector('dialog[open]')) return;
    if ((e.ctrlKey || e.metaKey) && !f) {
      const k = e.key.toLowerCase();
      if (k === 'z') {
        e.preventDefault();
        e.shiftKey ? api.redo() : api.undo();
      } else if (k === 'y') {
        e.preventDefault();
        api.redo();
      }
      return;
    }
    if (f || e.ctrlKey || e.metaKey) return;
    if (e.key === ' ') {
      if (e.target.closest?.('button,a,summary')) return;
      e.preventDefault();
      space = true;
      cursor();
      return;
    }
    if (e.key === 'Escape') {
      cancel();
      if (M.markSel) {
        M.markSel = null;
        emit('tool', 'marks');
      } else if (T.tool !== 'select') setTool('select');
      else api.deselect();
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && M.markSel) {
      api.removeMark();
      return;
    }
    if (e.key === '[' || e.key === ']') {
      T.brush = Math.max(0, Math.min(120, T.brush + (e.key === ']' ? 8 : -8)));
      emit('tool');
      api.paintOverlay();
      return;
    }
    if (e.key === '+' || e.key === '=') return zoomBy(1.6);
    if (e.key === '-') return zoomBy(1 / 1.6);
    const ar = { ArrowLeft: [90, 0], ArrowRight: [-90, 0], ArrowUp: [0, 90], ArrowDown: [0, -90] }[e.key];
    if (ar && (e.target === el || e.target === document.body)) {
      e.preventDefault();
      view.panBy(...ar);
      api.viewChanged();
      return;
    }
    if (e.key >= '1' && e.key <= '3') return api.setMode(+e.key - 1);
    if (e.key === '?') return api.help();
    const t = Object.entries(TOOLS).find(([, v]) => v[1].toLowerCase() === e.key.toLowerCase());
    if (t && !e.altKey) setTool(t[0]);
    else if (e.key.toLowerCase() === 'g') api.nextProj();
    else if (e.key.toLowerCase() === 'n') {
      edit('New country', () => {
        M.sel = M.active = newNation();
      });
      setTool('paint');
      api.openNation(M.active, true);
    } else return;
    e.preventDefault();
  });
  addEventListener('keyup', e => {
    if (e.key === ' ') {
      space = false;
      cursor();
    }
  });
  addEventListener('blur', () => {
    space = false;
  });
}
