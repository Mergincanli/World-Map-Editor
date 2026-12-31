// Boot, camera motion and the draw loop. Everything redraws on demand, never on a timer.
import { view, clamp } from './view.js';
import {
  M,
  on,
  emit,
  uid,
  gpuState,
  setBase,
  openScene,
  addScene,
  pack,
  scene,
  provsOf,
  bboxOf,
  sphereOf,
  edit,
} from './model.js';
import { densify, triangulate, LAKE, NONE } from './mesh.js';
import { decodeWorld } from './geo.js';
import { Renderer } from './gl.js';
import { THEMES } from './themes.js';
import { drawLabels, drawMarks, staleLabels, forgetText } from './labels.js';
import { generate, populate, reliefCanvas } from './gen.js';
import { T, bind, animate, drawCursor, hasCursor, setTool, cursor, pickAt, stopMotion } from './tools.js';
import * as store from './store.js';
import { fits, toMoment } from './import.js';
import { picture } from './export.js';
import { initUI } from './ui.js';
import { decodeRivers, segments, drain, toLines, hash } from './rivers.js';
import { Terrain, place, glyphTop, landMask, wild } from './ink.js';
import { openWater, drawDecor } from './decor.js';

const $ = s => document.querySelector(s),
  cv = $('#gl'),
  over = $('#over'),
  cur = $('#cur');
const octx = over.getContext('2d'),
  cctx = cur.getContext('2d');
const saved = store.pref('look') || {};
export const look = {
  style: null,
  mode: 0,
  proj: 0,
  labelScale: 1,
  legend: true,
  ...saved,
  layers: {
    relief: true,
    provs: true,
    lakes: true,
    rivers: false,
    flow: true,
    glyphs: true,
    decor: true,
    grid: true,
    labels: true,
    seas: true,
    cities: true,
    marks: true,
    ...saved.layers,
  },
};
const isDark = () => {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};
export const theme = () => THEMES[look.style] || THEMES[isDark() ? 'night' : 'atlas'];
let R, ui, EARTH, EXTRA, reliefEarth;

/* ---------- draw loop ---------- */
const need = new Set();
let raf = 0,
  lastT = 0,
  moving = 0,
  meshNow = -1; // the version of the land that the graphics card has
let hoverPt = null,
  hover = { prov: -1, nat: 0 },
  fade = 1,
  fadeT = 0,
  flight = null,
  base = null,
  overCost = 0;
export function inv(...k) {
  for (const x of k) need.add(x);
  if (!raf && M.world) raf = requestAnimationFrame(frame); // nothing to draw until a world is open
}
const layersNow = () => ({
  ...look.layers,
  provsMin: 0,
  lakes: look.layers.lakes && M.world?.base.type === 'earth',
  rivers: look.layers.rivers && M.world?.base.type === 'earth',
});
const isEarth = () => M.world?.base.type === 'earth';

function drawOver() {
  const t = performance.now(),
    d = view.dpr;
  if (over.width !== Math.round(view.w * d) || over.height !== Math.round(view.h * d)) {
    over.width = Math.round(view.w * d);
    over.height = Math.round(view.h * d);
  }
  octx.setTransform(1, 0, 0, 1, 0, 0);
  octx.clearRect(0, 0, over.width, over.height);
  paintText(octx);
  over.style.transform = '';
  base = { lon: view.lon, lat: view.lat, k: view.k, proj: view.proj };
  overCost = performance.now() - t;
}
function paintText(ctx) {
  const st = theme();
  needFonts(st);
  decor(ctx, st);
  drawLabels(ctx, st, {
    layers: look.layers,
    seas: isEarth() ? EXTRA.seas : null,
    cities: isEarth() ? EXTRA.cities : null,
    labelScale: look.labelScale,
  });
  if (look.layers.marks) drawMarks(ctx, st);
}
function slideOver() {
  // while the map moves, slide the finished labels along instead of setting them again
  if (!base || base.proj !== view.proj || view.proj === 2 || overCost < 5) return false;
  const p = view.project(base.lon, base.lat),
    dx = p[0] - view.w / 2,
    dy = p[1] - view.h / 2,
    r = view.k / base.k;
  if (Math.abs(dx) > view.w * 0.3 || Math.abs(dy) > view.h * 0.3 || r > 1.7 || r < 0.6) return false;
  over.style.transform = `translate(${dx}px,${dy}px) scale(${r})`;
  return true;
}
let curDrawn = false;
function drawCur() {
  const d = view.dpr,
    W = Math.round(view.w * d),
    H = Math.round(view.h * d),
    show = hasCursor();
  if (cur.width !== W || cur.height !== H) {
    cur.width = W;
    cur.height = H;
  } else if (!show && !curDrawn) return; // still empty
  cctx.setTransform(1, 0, 0, 1, 0, 0);
  cctx.clearRect(0, 0, W, H);
  if (show) drawCursor(cctx);
  curDrawn = show;
}

/* Each style has its own lettering, fetched when the style is first used. */
const fonts = new Map();
function needFonts(st) {
  if (!fonts.has(st)) {
    const own = [st.font, st.smallFont, st.seaFont].map(f => f.replace('$', '20px').split(',')[0]);
    fonts.set(
      st,
      Promise.all(own.map(f => document.fonts.load(f, 'AaĞé').catch(() => 0))).then(() => {
        forgetText();
        inv('over');
      }),
    );
  }
  return fonts.get(st);
}

/* Fewer pixels while the map moves, on devices that need it, and back to all of them once there is room. */
const pace = { quality: 1, avg: 16, drew: false, frames: 0, calm: 0, wait: 45, before: 0, tried: false, off: false };
function keepPace(dt) {
  if (pace.off || ++pace.frames <= 3) return; // the first frames after a rest say nothing
  pace.avg = pace.avg * 0.8 + dt * 0.2;
  if (pace.avg > 25) {
    pace.calm = 0;
    if (pace.frames <= 9) return;
    if (pace.quality > 0.4) {
      if (pace.quality === 1) pace.before = pace.avg;
      if (pace.tried) pace.wait = Math.min(900, pace.wait * 2); // going up again was too soon
      pace.quality = Math.max(0.4, pace.quality * 0.75);
      pace.tried = false;
      pace.frames = 3;
      pace.avg = 16;
    } else if (pace.frames > 40 && pace.avg > pace.before * 0.85) {
      pace.off = true; // fewer pixels changed nothing, so something else sets the pace, such as a battery saver
      pace.quality = 1;
    }
  } else if (pace.quality < 1 && pace.avg < 19 && ++pace.calm > pace.wait) {
    pace.quality = Math.min(1, pace.quality / 0.75);
    pace.tried = true;
    pace.calm = 0;
    pace.frames = 3;
  }
}

function upload(suffix, s) {
  for (const k of ['prov', 'nat', 'sph']) R.upload(k + suffix, ...s[k]);
}
function frame(t) {
  raf = 0;
  const dt = Math.min(60, t - lastT || 16);
  lastT = t;
  const go = animate(dt),
    fly = flying(dt),
    k = new Set(need);
  need.clear();
  if (!moving) pace.frames = 0;
  else if (pace.drew) keepPace(dt); // dt is what the last picture took
  pace.drew = go || fly || k.has('move');
  if (pace.drew) {
    k.add('cam');
    moving = t;
  }
  if (moving && t - moving > 130) {
    moving = 0;
    k.add('cam').add('over');
  } else if (moving) need.add('wait');
  if (meshNow !== M.mesh.version) {
    meshNow = M.mesh.version;
    R.sync(M.mesh);
    k.add('state');
  }
  needFlow();
  needTerrain();
  if (hoverPt !== null && !moving) {
    const q = hoverPt;
    hoverPt = null;
    setHover(q);
    if (need.has('hover')) {
      need.delete('hover');
      k.add('hover');
    }
  }
  if (k.has('state') || k.has('hover')) upload('', gpuState(hoverNation(), theme().tone));
  if (fade < 1) {
    fade = Math.min(1, (t - fadeT) / 380);
    k.add('comp');
    need.add('comp');
  }
  const full = k.has('cam') || k.has('state') || k.has('size');
  if (theme().pen && look.layers.glyphs) placeGlyphs();
  if (full || k.has('comp') || k.has('hover'))
    R.render({
      mode: look.mode,
      style: theme(),
      layers: layersNow(),
      dpr: view.dpr * (moving || T.stroke ? pace.quality : 1),
      fade: fade < 1 ? 1 - (1 - fade) ** 2 : 1,
      hover: hoverProv(),
      composeOnly: !full,
    });
  if (k.has('cam') || k.has('over') || (k.has('state') && !T.stroke) || k.has('size')) {
    if (!(moving && !k.has('over') && slideOver())) drawOver();
  }
  if (k.has('cur') || k.has('cam') || k.has('size')) drawCur();
  if (need.size || go || fly) inv();
}
/* what the pointer is over */
const wholeCountry = () =>
  T.tool === 'select' ||
  (T.tool === 'sphere' && T.scope.sphere === 'country') ||
  (T.tool === 'paint' && T.scope.paint === 'country');
const hoverNation = () => (wholeCountry() && hover.nat !== M.sel ? hover.nat : 0);
const hoverProv = () =>
  ((T.tool === 'paint' && T.scope.paint === 'provinces') || (T.tool === 'sphere' && T.scope.sphere === 'provinces')) &&
  !T.stroke
    ? hover.prov
    : -1;
function setHover(p) {
  const id = p ? pickAt(p[0], p[1]) : -1,
    n = id >= 0 ? M.owner[id] : 0,
    ch = id !== hover.prov || n !== hover.nat;
  hover = { prov: id, nat: n };
  ui.tip(p, id, n);
  if (ch) need.add('hover');
}

/* ---------- camera moves ---------- */
export function flyTo(goal, ms = 700) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    Object.assign(view, goal);
    view.clampView();
    inv('cam');
    return;
  }
  stopMotion();
  let dl = goal.lon - view.lon;
  dl -= Math.round(dl / 360) * 360;
  if (view.proj === 1) dl = goal.lon - view.lon;
  const d = (Math.hypot(dl, goal.lat - view.lat) * Math.min(view.k, goal.k) * Math.PI) / 180;
  flight = {
    t: 0,
    ms,
    a: { lon: view.lon, lat: view.lat, k: Math.log(view.k) },
    dl,
    b: goal,
    hop: clamp(Math.log(d / view.w + 0.001) * 0.8, 0, 1.7),
  };
  inv('move');
}
function flying(dt) {
  const f = flight;
  if (!f) return false;
  f.t += dt / f.ms;
  const x = Math.min(1, f.t),
    e = x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
  view.lon = f.a.lon + f.dl * e;
  view.lat = f.a.lat + (f.b.lat - f.a.lat) * e;
  view.k = Math.exp(f.a.k + (Math.log(f.b.k) - f.a.k) * e - f.hop * Math.sin(Math.PI * e));
  view.clampView();
  if (x >= 1) flight = null;
  return !!flight;
}
export function flyBox(b, pad = 0.62) {
  if (!b) return;
  const k = { lon: view.lon, lat: view.lat, k: view.k };
  view.fit(b, pad);
  view.k = Math.min(view.k, 7000);
  const g = { lon: view.lon, lat: view.lat, k: view.k };
  const side = ui.sideWidth();
  if (side && view.proj !== 2) g.lon += side / 2 / ((view.k * Math.PI) / 180);
  Object.assign(view, k);
  flyTo(g);
}
export const flyNation = i => flyBox(bboxOf(provsOf(i)));
function resize() {
  const w = innerWidth,
    h = innerHeight;
  view.w = w;
  view.h = h;
  view.dpr = Math.min(2, devicePixelRatio || 1);
  view.clampView();
  inv('size');
}
export const app = {
  look,
  theme,
  inv,
  flyBox,
  flyNation,
  setLook(p) {
    const { layers, ...rest } = p;
    Object.assign(look, rest);
    if (layers) Object.assign(look.layers, layers);
    store.pref('look', look);
    if (p.proj !== undefined && p.proj !== view.proj) {
      const c = [view.lon, view.lat];
      view.proj = p.proj;
      if (p.proj === 2) {
        view.k = Math.min(view.k, Math.min(view.w, view.h) * 0.46);
      }
      [view.lon, view.lat] = c;
      view.clampView();
    }
    inv('state', 'cam', 'over', 'comp'); // state: every style tones the colours its own way
    ui.refresh('look');
  },
  goto(id) {
    if (id === M.world.cur) return;
    blend(() => openScene(id));
  },
  duplicate(o = {}) {
    const s = scene();
    return addScene({
      label: 'New',
      title: 'Copy of ' + s.title,
      note: '',
      edited: true,
      after: s.id,
      data: pack(),
      ...o,
    });
  },
  removeScene(id) {
    const l = M.world.scenes,
      i = l.findIndex(s => s.id === id);
    if (l.length < 2 || i < 0) return;
    const cur = M.world.cur === id;
    if (cur) {
      M.world.cur = null;
      l.splice(i, 1);
      openScene(l[Math.max(0, i - 1)].id);
    } else l.splice(i, 1);
    M.dirty = true;
    emit('saved', 'scene');
  },
  async snapshot(o) {
    await needFonts(theme());
    const p = picture({ ...o, style: theme() }, (x, w, h) => {
      if (theme().pen && look.layers.glyphs) placeGlyphs();
      R.render({ mode: look.mode, style: theme(), layers: layersNow(), dpr: view.dpr, fade: 1, hover: -1 });
      x.drawImage(cv, 0, 0, w, h);
      paintText(x);
    });
    if (theme().pen && look.layers.glyphs) placeGlyphs();
    R.render({ mode: look.mode, style: theme(), layers: layersNow(), fade: 1, hover: -1 });
    inv('size');
    return p;
  },
  openWorld,
  newWorld,
  // shapes from a file: a new moment when they belong to the open world, otherwise a world of their own
  shapesFit: shapes => fits(shapes, M.base),
  addShapes(shapes) {
    blend(() => addScene({ ...momentOf(shapes), after: M.world.cur, data: toMoment(shapes, M.base) }));
    return scene();
  },
  async openShapes(shapes) {
    const was = shapes.extra?.base,
      random = shapes.ours && was?.type === 'random' && generate(was).provs;
    let base = { type: 'blank' },
      from = [];
    if (shapes.ours && fits(shapes, EARTH.provs)) [base, from] = [{ type: 'earth' }, EARTH.provs];
    else if (random && fits(shapes, random)) [base, from] = [was, random];
    const w = {
      id: uid(),
      name: String(shapes.extra?.world || shapes.title || 'Imported map').slice(0, 60),
      base,
      cur: null,
      scenes: [{ id: uid(), ...momentOf(shapes), data: toMoment(shapes, from) }],
    };
    await openWorld(w);
    M.dirty = true;
    emit('saved');
    flyShapes();
    return w;
  },
  flyShapes,
  store,
};
const momentOf = ({ extra, title }) => {
  const m = extra?.moment || {};
  return {
    label: String(m.label || title.match(/\b\d{3,4}\b/)?.[0] || 'New').slice(0, 14),
    title: String(m.title || title || 'Imported map').slice(0, 70),
    note: String(m.note || ''),
    edited: true,
  };
};
// an imported region can be small, so show all of it
function flyShapes() {
  if (M.world.base.type !== 'blank') return;
  const b = bboxOf(M.mesh.provs.filter(p => p?.polys).map(p => p.id));
  if (b && b[2] - b[0] < 200) flyBox(b);
}
function blend(f) {
  upload('0', gpuState(0, theme().tone));
  f();
  fade = 0;
  fadeT = performance.now();
  inv('state', 'over');
}

/* ---------- raised and sunk land, looked up once per change ---------- */
let coastFor = -1,
  coast = { key: '', raised: [] };
function coastNow() {
  if (coastFor === M.mesh.version) return coast;
  coastFor = M.mesh.version;
  const raised = [];
  let key = loadedBase;
  for (const [id, g] of M.custom) {
    if (g && g.iso !== 'NEW' && g.iso !== 'IMP') continue; // a border drawn over old land leaves the coast alone
    const p = M.mesh.provs[id];
    if (p?.polys) raised.push(p);
    key += '|' + id + ':' + (p?.polys ? p.bbox + ',' + p.area : '');
  }
  return (coast = { key, raised });
}

/* ---------- rivers and terrain, fetched when a style first needs them ---------- */
let flowFor = '', // the world whose rivers are loaded or on their way
  flowBase = null,
  flowCoast = null,
  flowRaised = '',
  flowWait = 0,
  riverFile = null;
function needFlow() {
  const st = theme();
  if (!(st.flow || st.pen) || !look.layers.flow || !M.world) return;
  if (flowFor !== loadedBase) loadFlow();
  else if (flowBase && !T.stroke && flowCoast !== coastNow().key) {
    const first = flowCoast === null;
    flowCoast = coast.key;
    clearTimeout(flowWait);
    flowWait = setTimeout(addRaisedRivers, first ? 0 : 200);
  }
}
async function loadFlow() {
  const id = (flowFor = loadedBase),
    { type } = M.world.base;
  let segs = new Float32Array(0);
  flowBase = null;
  R.setFlow([]);
  if (type === 'earth') {
    try {
      riverFile ||= fetch('data/rivers.json')
        .then(r => r.json())
        .then(j => segments(decodeRivers(j.s)));
      segs = await riverFile;
    } catch {
      riverFile = null;
      flowFor = '';
      return;
    }
  } else if (type === 'random')
    segs = inventRivers([-180, -90, 180, 90], 2048, 1024, landMask(M.base, 2048, 1024), null, baseRelief.heights, 1300);
  if (flowFor !== id) return;
  flowBase = segs;
  flowCoast = null;
  flowRaised = null;
  inv('comp');
}
function addRaisedRivers() {
  const r = raisedRivers(coastNow().raised);
  if (r.key === flowRaised) return;
  flowRaised = r.key;
  R.setFlow([flowBase, r.make()]);
  inv('cam', 'comp');
}
function inventRivers(box, w, h, land, wall, heights, min) {
  const n = w * h,
    elev = new Float32Array(n),
    wet = new Float32Array(n),
    dx = (box[2] - box[0]) / w,
    dy = (box[3] - box[1]) / h;
  for (let i = 0; i < n; i++)
    if (land[i]) {
      const t = wild(box[0] + ((i % w) + 0.5) * dx, box[3] - (((i / w) | 0) + 0.5) * dy);
      elev[i] =
        (heights ? Math.max(0, heights[((i / w) >> 1) * (w >> 1) + ((i % w) >> 1)]) : t.m * 0.3 + 0.1) * 200 +
        (hash(i) * 1.4 + t.f) * 5;
      wet[i] = heights ? 0.22 + 0.78 * Math.min(1, t.f + t.m * 0.5) : 0.12 + 0.5 * Math.min(1, t.f + t.m * 0.4);
    }
  return segments(
    toLines(
      drain({ w, h, x0: box[0], y0: box[3], dx, dy, wrap: box[2] - box[0] >= 360, land, wall, elev, wet }, min),
      500,
    ),
  );
}
const NO_RIVERS = { key: '', make: () => new Float32Array(0) };
function raisedRivers(provs) {
  // land lifted out of the sea gets rivers of its own. key: the shape of that land, make: works the rivers out
  if (!provs.length) return NO_RIVERS;
  const b = [180, 90, -180, -90];
  for (const p of provs) {
    b[0] = Math.min(b[0], p.bbox[0] / 1e4);
    b[1] = Math.min(b[1], p.bbox[1] / 1e4);
    b[2] = Math.max(b[2], p.bbox[2] / 1e4);
    b[3] = Math.max(b[3], p.bbox[3] / 1e4);
  }
  const box = [b[0] - 0.3, b[1] - 0.3, b[2] + 0.3, b[3] + 0.3],
    cell = Math.max((box[2] - box[0]) / 1100, (box[3] - box[1]) / 700, 0.05),
    w = Math.ceil((box[2] - box[0]) / cell),
    h = Math.ceil((box[3] - box[1]) / cell);
  box[2] = box[0] + w * cell;
  box[1] = box[3] - h * cell;
  const land = landMask(provs, w, h, box),
    old = landMask(
      M.base.filter(p => p?.polys),
      w,
      h,
      box,
    );
  let n = 0,
    key = 7;
  for (let i = 0; i < land.length; i++) {
    if (!land[i]) continue;
    if (old[i]) land[i] = 0;
    else {
      n++;
      key = (Math.imul(key, 31) + i) | 0;
    }
  }
  if (n < 30) return NO_RIVERS;
  return {
    key: [...box, n, key].join(),
    make: () => inventRivers(box, w, h, land, old, null, Math.max(1100, cell * cell * 12364 * 14)),
  };
}
let spots = [],
  spotsFor = '';
function decor(ctx, st) {
  if (!st.pen || !look.layers.decor || !M.world) return;
  if (!T.stroke && spotsFor !== coastNow().key) {
    spotsFor = coast.key;
    spots = openWater(
      landMask(M.mesh.provs, 180, 90),
      isEarth() ? EXTRA.seas.filter(s => s[3] < 1).map(s => [s[1], s[2]]) : [],
    );
  }
  drawDecor(ctx, st, spots);
}
let terrain = null,
  terrainFor = '',
  terrainCoast = null,
  coverFile = null,
  placed = null,
  baseRelief = null;
function needTerrain() {
  if (theme().pen && look.layers.glyphs && M.world && terrainFor !== loadedBase) loadTerrain();
}
async function loadTerrain() {
  const id = (terrainFor = loadedBase);
  terrain = null;
  placed = null;
  let cover = null;
  if (M.world.base.type === 'earth') {
    try {
      coverFile ||= fetch('data/cover.jpg')
        .then(r => r.blob())
        .then(b => createImageBitmap(b, { colorSpaceConversion: 'none' }));
      cover = await coverFile;
    } catch {
      coverFile = null;
      terrainFor = '';
      return;
    }
    if (terrainFor !== id) return;
  }
  terrain = new Terrain(baseRelief, cover, baseRelief && landMask(M.base, 1024, 512));
  terrainCoast = null;
  inv('cam', 'comp');
}
function viewBox(pad) {
  // lon/lat box on screen, with a margin
  const p = view.proj,
    ppd = view.pxPerDeg,
    hw = (view.w / 2 / ppd) * (1 + pad),
    hh = (view.h / 2 / ppd) * (1 + pad);
  let lon, a, b;
  if (p === 0) {
    const y = (view.mercY(view.lat) * 180) / Math.PI,
      inv = v => ((2 * Math.atan(Math.exp((v * Math.PI) / 180)) - Math.PI / 2) * 180) / Math.PI;
    a = inv(y - hh);
    b = inv(y + hh);
    lon = hw;
  } else {
    const r =
        p === 1
          ? Math.max(hw, hh)
          : ((Math.asin(Math.min(1, (Math.hypot(hw, hh) * Math.PI) / 180)) * 180) / Math.PI) * (1 + pad * 0.4),
      v = p === 1 ? hh * 1.25 : r;
    a = Math.max(-90, view.lat - v);
    b = Math.min(90, view.lat + v);
    lon = Math.min(
      180,
      (p === 1 ? hw : r) / Math.max(0.02, Math.cos((Math.max(Math.abs(a), Math.abs(b)) * Math.PI) / 180)),
    );
  }
  return lon >= 180 ? [-180, a, 179.999, b] : [view.lon - lon, a, view.lon + lon, b];
}
function placeGlyphs() {
  if (!terrain) return;
  if (terrainCoast !== coastNow().key) {
    terrain.add(coast.raised);
    terrainCoast = coast.key;
    placed = null;
  }
  const v = { proj: view.proj, ppd: view.pxPerDeg, box: viewBox(0) },
    gap = theme().gap,
    top = glyphTop(v, gap),
    q = placed;
  if (
    q &&
    q.proj === v.proj &&
    q.gap === gap &&
    q.top >= top &&
    q.top % 100 >= top % 100 &&
    q.ppd < v.ppd * 3 &&
    q.box[0] <= v.box[0] &&
    q.box[1] <= v.box[1] &&
    q.box[2] >= v.box[2] &&
    q.box[3] >= v.box[3]
  )
    return;
  const box = viewBox(0.4),
    g = place(terrain, { ...v, box }, gap);
  R.setGlyphs(g);
  placed = { ...v, box, gap, top: g.top, n: g.n };
}

/* ---------- worlds ---------- */
const NOEXTRA = { v: new Float32Array(0), i: new Uint32Array(0), shore: [] };
let loadedBase = '';
function useBase(b) {
  const id = JSON.stringify(b);
  let g = null;
  M.world = null;
  if (b.type === 'earth') {
    const W = { ...EARTH, provs: EARTH.provs.map(p => ({ ...p })) };
    setBase(W);
    EARTH.lines = W.lines;
    R.setExtras(EXTRA.lakeMesh, EXTRA.riverSegs);
    if (loadedBase !== id) R.setRelief(reliefEarth);
  } else if (b.type === 'random') {
    g = generate(b);
    g.seed = b.seed;
    setBase(g);
    R.setExtras(NOEXTRA, []);
    R.setRelief((baseRelief = reliefCanvas(g.height)));
  } else {
    setBase({ provs: [] });
    R.setExtras(NOEXTRA, []);
    R.hasRelief = false;
  }
  if (!g) baseRelief = b.type === 'earth' ? reliefEarth : null;
  loadedBase = id;
  return g;
}
export async function openWorld(w, camera) {
  await store.flush();
  useBase(w.base);
  const c = store.pref('cur'),
    id =
      c?.id === w.id && w.scenes.some(s => s.id === c.cur)
        ? c.cur
        : w.scenes.some(s => s.id === w.cur)
          ? w.cur
          : w.scenes[0].id;
  w.cur = null;
  M.world = w;
  M.dirty = false;
  openScene(id);
  store.last(w.id);
  if (T.tool !== 'select') setTool('select');
  home(camera);
  emit('world', 'scene', 'lists', 'tool');
}
function home(c) {
  if (c) Object.assign(view, c);
  else if (isEarth()) Object.assign(view, { lon: 18, lat: 38, k: Math.max(view.w / 5.2, 250) });
  else Object.assign(view, { lon: 0, lat: 12, k: view.w / 6 });
  view.proj = look.proj;
  view.clampView();
  inv('cam');
}
export const earthWorld = () => ({
  id: uid(),
  name: 'Our Earth',
  base: { type: 'earth' },
  cur: 'today',
  scenes: M.eras.map(e => ({
    id: e.id,
    label: e.id === 'today' ? 'Today' : e.id === 'blocs' ? 'Two blocs' : String(e.year),
    title: e.id === 'today' ? '2026 borders' : e.id === 'blocs' ? 'West and East' : e.title,
    note: e.note,
    preset: e.id,
  })),
});
export async function newWorld(kind, o = {}) {
  if (kind === 'earth') {
    const w = earthWorld();
    if (o.name) w.name = o.name;
    await openWorld(w);
    return;
  }
  await store.flush();
  const w = {
    id: uid(),
    name: o.name || 'New world',
    base: kind === 'random' ? { type: 'random', seed: o.seed, land: o.land, size: o.size } : { type: 'blank' },
    cur: null,
    scenes: [
      {
        id: uid(),
        label: 'Year 1',
        title: kind === 'random' ? 'The known world' : 'An empty ocean',
        note: '',
        edited: true,
      },
    ],
  };
  const g = useBase(w.base);
  M.world = w;
  openScene(w.scenes[0].id);
  if (g) {
    populate(g, o.count);
    M.active = 1;
  }
  store.last(w.id);
  M.dirty = true;
  home();
  emit('world', 'scene', 'state', 'lists', 'saved', 'tool', 'geom');
  if (g) setTool('select');
  else {
    T.land = 'raise';
    setTool('land');
  }
}

/* ---------- start ---------- */
const FILES = {
  world: ['data/world.json', 1909141],
  eras: ['data/eras.json', 78725],
  extras: ['data/extras.json', 364578],
  relief: ['data/relief.jpg', 367188],
};
async function fetchAll() {
  const total = Object.values(FILES).reduce((s, f) => s + f[1], 0);
  let got = 0;
  const bar = $('#lbar');
  return Object.fromEntries(
    await Promise.all(
      Object.entries(FILES).map(async ([k, [url]]) => {
        const r = await fetch(url);
        if (!r.ok) throw new Error(url + ' did not load');
        const parts = [],
          rd = r.body.getReader();
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          parts.push(value);
          got += value.length;
          bar.value = 4 + (got / total) * 80;
        }
        const b = new Blob(parts);
        return [
          k,
          await (k === 'relief' ? createImageBitmap(b, { colorSpaceConversion: 'none' }) : b.text().then(JSON.parse)),
        ];
      }),
    ),
  );
}
const unDelta = d => {
  const r = new Int32Array(d.length);
  r[0] = d[0];
  r[1] = d[1];
  for (let i = 2; i < d.length; i += 2) {
    r[i] = r[i - 2] + d[i];
    r[i + 1] = r[i - 1] + d[i + 1];
  }
  return r;
};
function prepareExtras(x) {
  const polys = x.lakes.map(l => l.map(unDelta)),
    shore = [];
  for (const p of polys)
    for (const r of p)
      for (let i = 0; i < r.length; i += 2) {
        const j = (i + 2) % r.length;
        shore.push(r[i], r[i + 1], r[j], r[j + 1], LAKE, NONE);
      }
  const seg = [];
  for (const [rank, d] of x.rivers) {
    const r = unDelta(d);
    for (let i = 0; i + 3 < r.length; i += 2) seg.push(r[i], r[i + 1], r[i + 2], r[i + 3], rank);
  }
  return { cities: x.cities, seas: x.seas, lakeMesh: { ...triangulate(polys), shore }, riverSegs: seg };
}
const paint = () => new Promise(r => setTimeout(r, 0));

async function start(hot) {
  const msg = $('#lmsg');
  try {
    try {
      R = new Renderer(cv);
    } catch (e) {
      if (e.message !== 'no-webgl2') throw e;
      msg.textContent =
        'This editor draws with WebGL 2, which this browser has switched off. Turn on hardware acceleration in its settings, or open the page in another browser.';
      $('#lbar').hidden = true;
      return;
    }
    const [d] = await Promise.all([fetchAll(), store.init(), needFonts(theme())]);
    R.ready();
    msg.textContent = 'Drawing borders';
    await paint();
    M.eras = d.eras.eras;
    M.blocs = d.eras.blocs;
    EARTH = decodeWorld(d.world, densify);
    EXTRA = prepareExtras(d.extras);
    reliefEarth = d.relief;
    $('#lbar').value = 92;
    await paint();
    view.proj = look.proj;
    ui = initUI(app);
    resize();
    on(k => {
      if (k.has('state') || k.has('geom')) inv('state');
      if (k.has('marks') || k.has('scene') || k.has('lists')) inv('over');
      if ((k.has('state') || k.has('lists') || k.has('geom') || k.has('scene')) && !T.stroke) staleLabels();
      if (k.has('tool')) inv('cur', 'hover');
      if (k.has('scene') && M.world?.cur) store.pref('cur', { id: M.world.id, cur: M.world.cur });
      if (k.has('saved')) store.schedule();
      ui.refresh(...k);
    });
    bind(cur, {
      toolChanged() {
        cursor();
        ui.toolChanged();
        inv('cur', 'over', 'hover');
      },
      toast: ui.toast,
      openTab: ui.openTab,
      paintOverlay() {
        inv('cur');
        if (T.tool === 'select') inv('over');
      },
      openNation: ui.openNation,
      viewChanged(m) {
        flight = null;
        ui.tip(null);
        inv(m ? 'move' : 'cam');
      },
      hover(x, y) {
        hoverPt = x === null ? false : [x, y];
        inv('cur');
      },
      clicked(x, y) {
        const id = pickAt(x, y),
          n = id >= 0 ? M.owner[id] : 0;
        if (n) {
          M.active = n;
          ui.pick(n);
        } else {
          M.sel = 0;
          emit('state', 'lists', 'tool');
        }
      },
      kick() {
        inv('move');
      },
      focusMark: ui.focusMark,
      undo: ui.undo,
      redo: ui.redo,
      deselect() {
        M.sel = 0;
        emit('state', 'lists', 'tool');
      },
      removeMark() {
        edit('Delete marker', () => {
          M.marks = M.marks.filter(m => m.id !== M.markSel);
          M.markSel = null;
        });
        emit('tool');
      },
      setMode(m) {
        app.setLook({ mode: m });
      },
      help: ui.help,
      nextProj() {
        app.setLook({ proj: (look.proj + 1) % 3 });
      },
    });
    let w = hot?.world || null;
    const lastId = store.last();
    if (!w && lastId) w = await store.load(lastId);
    const fresh = !w;
    await openWorld(w || earthWorld(), hot?.cam);
    if (hot?.world) {
      M.dirty = true;
      store.schedule();
    }
    addEventListener('resize', resize);
    new MutationObserver(() => {
      inv('state', 'cam', 'over');
      ui.refresh('look');
    }).observe(document.documentElement, { attributeFilter: ['data-theme'] });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      inv('state', 'cam', 'over');
      ui.refresh('look');
    });
    addEventListener('visibilitychange', () => {
      if (document.hidden) store.save();
    });
    cv.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      ui.toast('The graphics card dropped the map. Reload the page, your world is saved.');
      store.save();
    });
    window.claude?.hot?.snapshot?.(() => ({
      cam: { lon: view.lon, lat: view.lat, k: view.k },
      ...(M.dirty ? { world: store.worldJSON() } : {}),
    }));
    $('#lbar').value = 100;
    requestAnimationFrame(() => requestAnimationFrame(() => $('#load').classList.add('off')));
    if (await store.connect()) {
      // the same worlds on every device
      if (store.remoteNewer(M.world) && !M.dirty) {
        const r = await store.load(M.world.id);
        if (r) {
          await openWorld(r, { lon: view.lon, lat: view.lat, k: view.k });
          ui.toast('Loaded the newer version you saved elsewhere.');
        }
      } else if (fresh && !M.dirty) {
        const l = await store.list(),
          r = l.length ? await store.load(l[0].id) : null;
        if (r && !M.dirty) {
          await openWorld(r);
          ui.toast(`Opened ${r.name}, your latest world.`);
        }
      }
    }
    ui.refresh('world');
  } catch (e) {
    console.error(e);
    msg.textContent = 'The map could not load. Reload the page to try again. (' + e.message + ')';
    $('#lbar').hidden = true;
    $('#load').classList.remove('off');
  }
}
export const debug = {
  M,
  view,
  T,
  app,
  look,
  get R() {
    return R;
  },
  sphereOf,
};
if (window.claude?.hot?.ready) window.claude.hot.ready(start);
else start(window.claude?.hot?.data);
