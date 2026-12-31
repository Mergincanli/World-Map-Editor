// Pictures and data files made from the open world.
import { M, stats, sphereOf, scene } from './model.js';
import { view } from './view.js';
import { Q } from './geo.js';
import { pct } from './dom.js';
import { toned } from './tone.js';

export const slug = s =>
  (s || 'world')
    .normalize('NFKD')
    .replace(/[^\w]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'world';
export async function saveFile(filename, data) {
  const d = await globalThis.claude?.use?.('downloads').catch(() => null);
  if (d) {
    try {
      await d.save({ filename, data });
      return 'Saved ' + filename;
    } catch (e) {
      return e?.code === 'declined'
        ? 'Not saved'
        : 'This view could not save the file. Open the page in a browser and try again.';
    }
  }
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    return 'Saved ' + filename;
  } catch {
    return 'This view cannot save files.';
  }
}
export const blobOf = c => new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('empty'))), 'image/png'));

export function geojson() {
  const f = [];
  for (const p of M.mesh.provs) {
    if (!p?.polys) continue;
    const n = M.nations[M.owner[p.id]],
      s = sphereOf(p.id),
      S = M.spheres[s[0]];
    f.push({
      type: 'Feature',
      id: p.id,
      properties: {
        name: p.name,
        country: n?.name ?? null,
        country_color: n?.color ?? null,
        sphere: S?.name ?? null,
        sphere_strength: S ? s[1] : 0,
        area_km2: Math.round(p.area),
      },
      geometry: {
        type: 'MultiPolygon',
        coordinates: p.polys.map(q =>
          q.map(r => {
            const o = [];
            for (let i = 0; i < r.length; i += 2) o.push([r[i] / Q, r[i + 1] / Q]);
            o.push(o[0]);
            return o;
          }),
        ),
      },
    });
  }
  const { label, title, note } = scene(),
    // everything GeoJSON has no place for, so importing the file brings the whole moment back
    more = {
      v: 1,
      world: M.world.name,
      base: M.world.base,
      moment: { label, title, note },
      nations: M.nations,
      spheres: M.spheres,
      marks: M.marks,
    };
  return `{"type":"FeatureCollection","world_map_editor":${JSON.stringify(more)},"features":[\n${f.map(x => JSON.stringify(x)).join(',\n')}\n]}`;
}
const idColor = i => {
  const v = (Math.imul(i + 1, 0x9e3779b1) >>> 8) & 0xffffff;
  return v || 1;
};
export async function provinceMap(w) {
  // flat unique-colour province bitmap plus its table, as strategy games use
  const h = w / 2,
    c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#000';
  x.fillRect(0, 0, w, h);
  const used = new Set(),
    col = new Map(),
    s = w / 360;
  for (const p of M.mesh.provs) {
    if (!p?.polys) continue;
    let i = p.id,
      v = idColor(i);
    while (used.has(v)) v = idColor((i += 65536));
    used.add(v);
    col.set(p.id, v);
    x.fillStyle = '#' + v.toString(16).padStart(6, '0');
    x.beginPath();
    for (const q of p.polys)
      for (const r of q) {
        for (let k = 0; k < r.length; k += 2) x[k ? 'lineTo' : 'moveTo']((r[k] / Q + 180) * s, (90 - r[k + 1] / Q) * s);
        x.closePath();
      }
    x.fill('evenodd');
  }
  const im = x.getImageData(0, 0, w, h),
    d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
    if (v && !used.has(v)) {
      const j = i >= 4 ? i - 4 : i + 4;
      d[i] = d[j];
      d[i + 1] = d[j + 1];
      d[i + 2] = d[j + 2];
    }
  }
  x.putImageData(im, 0, 0);
  const esc = t => (/[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t),
    rows = [
      'province_id,red,green,blue,province,country,country_color,sphere,sphere_strength,area_km2,center_lon,center_lat',
    ];
  for (const [id, v] of col) {
    const p = M.mesh.provs[id],
      n = M.nations[M.owner[id]],
      q = sphereOf(id),
      S = M.spheres[q[0]];
    rows.push(
      [
        id,
        v >> 16,
        (v >> 8) & 255,
        v & 255,
        esc(p.name),
        esc(n?.name || ''),
        n?.color || '',
        esc(S?.name || ''),
        S ? q[1] : 0,
        Math.round(p.area),
        p.cx.toFixed(3),
        p.cy.toFixed(3),
      ].join(','),
    );
  }
  return { png: await blobOf(c), csv: rows.join('\n') };
}

function frame(x, S, w, h) {
  // the ruled border of an old map sheet
  x.save();
  x.strokeStyle = S.ink;
  x.fillStyle = S.land;
  x.beginPath();
  x.rect(0, 0, w, h);
  x.rect(13, 13, w - 26, h - 26);
  x.fill('evenodd');
  for (const [d, l] of [
    [4, 1],
    [7, 2.4],
    [13, 1],
  ]) {
    x.lineWidth = l;
    x.strokeRect(d, d, w - d * 2, h - d * 2);
  }
  x.fillStyle = S.ink;
  const s = 40;
  for (let i = 0, a = 13; a < w - 13; a += s, i++)
    if (i % 2) for (const y of [8.2, h - 13]) x.fillRect(a, y, Math.min(s, w - 13 - a), 4.8);
  for (let i = 0, a = 13; a < h - 13; a += s, i++)
    if (i % 2) for (const q of [8.2, w - 13]) x.fillRect(q, a, 4.8, Math.min(s, h - 13 - a));
  x.restore();
}
export async function picture(o, draw) {
  // o: {w, whole, legend, title, sub, style}; draw(ctx2d canvas) paints map + labels at the current view size
  const keep = { w: view.w, h: view.h, dpr: view.dpr, k: view.k, lon: view.lon, lat: view.lat },
    css = o.whole ? [1600, view.proj === 0 ? 1080 : view.proj === 1 ? 800 : 1200] : [view.w, view.h];
  let c;
  try {
    const f = css[0] / view.w;
    view.w = css[0];
    view.h = css[1];
    view.dpr = o.w / css[0];
    if (o.whole) {
      if (view.proj === 0) {
        view.lon = 11;
        view.lat = 24;
        view.k = 1600 / (2 * Math.PI);
      } else if (view.proj === 1) {
        view.lon = 0;
        view.lat = 0;
        view.k = 1600 / 5.55;
      } else view.k = 540;
    } else view.k *= f;
    c = document.createElement('canvas');
    c.width = Math.round(css[0] * view.dpr);
    c.height = Math.round(css[1] * view.dpr);
    const x = c.getContext('2d');
    draw(x, c.width, c.height);
    x.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    const S = o.style;
    if (S.pen) frame(x, S, view.w, view.h);
    x.textBaseline = 'alphabetic';
    x.textAlign = 'left';
    const rows = o.legend ? legendRows(stats(), S.tone) : [];
    const pad = 18,
      H = (o.title ? 44 : 0) + (o.sub ? 24 : 0) + rows.length * 25 + (o.title || rows.length ? pad * 1.6 : 0);
    if (H) {
      x.font = S.font.replace('$', '32px');
      let W = o.title ? x.measureText(o.title).width : 0;
      x.font = '500 15px Figtree, sans-serif';
      if (o.sub) W = Math.max(W, x.measureText(o.sub).width);
      for (const r of rows) W = Math.max(W, 90 + x.measureText(r[0] + r[2]).width);
      W += pad * 2;
      const X = 24,
        Y = view.h - H - 24;
      x.fillStyle = S.land;
      x.globalAlpha = S.pen ? 1 : 0.93;
      x.beginPath();
      x.roundRect(X, Y, W, H, 6);
      x.fill();
      x.globalAlpha = 1;
      x.strokeStyle = S.ink;
      x.lineWidth = 1.2;
      x.stroke();
      if (S.pen) {
        x.lineWidth = 0.7;
        x.beginPath();
        x.roundRect(X + 4, Y + 4, W - 8, H - 8, 4);
        x.stroke();
      }
      let y = Y + pad * 0.8;
      x.fillStyle = S.text;
      if (o.title) {
        x.font = S.font.replace('$', '32px');
        x.fillText(o.title, X + pad, y + 29);
        y += 44;
      }
      x.fillStyle = S.pen ? S.ink : S.text;
      x.font = '500 15px Figtree, sans-serif';
      if (o.sub) {
        x.fillText(o.sub, X + pad, y + 12);
        y += 24;
      }
      for (const r of rows) {
        x.fillStyle = r[1];
        x.beginPath();
        x.roundRect(X + pad, y + 3, 26, 15, 3);
        x.fill();
        x.fillStyle = S.pen ? S.ink : S.text;
        x.fillText(r[0], X + pad + 36, y + 16);
        x.textAlign = 'right';
        x.fillText(r[2], X + W - pad, y + 16);
        x.textAlign = 'left';
        y += 25;
      }
    }
  } finally {
    Object.assign(view, keep);
  } // the screen is back to normal before the slow part
  return blobOf(c);
}
export function legendRows(s = stats(), tone) {
  return M.spheres
    .map((q, i) =>
      q && s.sphere[i] ? [q.name, toned(q.color, tone), pct(s.sphere[i] / s.land) + ' of land', s.sphere[i]] : null,
    )
    .filter(Boolean)
    .sort((a, b) => b[3] - a[3])
    .slice(0, 10);
}
