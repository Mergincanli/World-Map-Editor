// Camera and projections (CPU side). The GPU versions of the same formulas are in gl.js.
const RAD = Math.PI / 180,
  DEG = 180 / Math.PI,
  S3 = Math.sqrt(3) / 2,
  MAXLAT = 85.05;
const A1 = 1.340264,
  A2 = -0.081106,
  A3 = 0.000893,
  A4 = 0.003796;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mercY = lat => Math.log(Math.tan(Math.PI / 4 + (clamp(lat, -MAXLAT, MAXLAT) * RAD) / 2));
const invMerc = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * DEG;

function eeFwd(lon, lat) {
  const t = Math.asin(S3 * Math.sin(lat * RAD)),
    t2 = t * t,
    t6 = t2 * t2 * t2;
  return [
    (lon * RAD * Math.cos(t)) / (S3 * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))),
    t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)),
  ];
}
function eeInv(x, y) {
  let t = y;
  for (let i = 0; i < 8; i++) {
    const t2 = t * t,
      t6 = t2 * t2 * t2;
    t -= (t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)) - y) / (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2));
  }
  const s = Math.sin(t) / S3;
  if (Math.abs(s) > 1) return null;
  const t2 = t * t,
    t6 = t2 * t2 * t2,
    lon = ((S3 * x * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))) / Math.cos(t)) * DEG;
  return Math.abs(lon) > 180.01 ? null : [lon, Math.asin(s) * DEG];
}

export const view = {
  proj: 0,
  lon: 12,
  lat: 30,
  k: 250,
  w: 800,
  h: 600,
  dpr: 1,
  get pxPerDeg() {
    return this.k * RAD;
  },
  minK() {
    return this.proj === 0
      ? Math.max((this.w / (2 * Math.PI)) * 0.72, this.h / 6.2)
      : this.proj === 1
        ? Math.min(this.w / 5.6, this.h / 2.8)
        : Math.min(this.w, this.h) * 0.34;
  },
  maxK() {
    return 130000;
  },
  // screen px, y down. third value: 1 visible, 0 hidden behind the globe
  project(lon, lat) {
    const hx = this.w / 2,
      hy = this.h / 2;
    if (this.proj === 0) {
      let d = lon - this.lon;
      d -= Math.round(d / 360) * 360;
      return [hx + d * RAD * this.k, hy - (mercY(lat) - mercY(this.lat)) * this.k, 1];
    }
    if (this.proj === 1) {
      const c = eeFwd(this.lon, this.lat),
        p = eeFwd(lon, lat);
      return [hx + (p[0] - c[0]) * this.k, hy - (p[1] - c[1]) * this.k, 1];
    }
    const l = (lon - this.lon) * RAD,
      a = lat * RAD,
      b = this.lat * RAD,
      ca = Math.cos(a),
      sa = Math.sin(a),
      cb = Math.cos(b),
      sb = Math.sin(b),
      cl = Math.cos(l);
    return [
      hx + ca * Math.sin(l) * this.k,
      hy - (cb * sa - sb * ca * cl) * this.k,
      sb * sa + cb * ca * cl > 0.02 ? 1 : 0,
    ];
  },
  unproject(x, y) {
    const dx = (x - this.w / 2) / this.k,
      dy = (this.h / 2 - y) / this.k;
    if (this.proj === 0) {
      let l = this.lon + dx * DEG;
      l = ((((l + 180) % 360) + 360) % 360) - 180;
      return [l, invMerc(mercY(this.lat) + dy)];
    }
    if (this.proj === 1) {
      const c = eeFwd(this.lon, this.lat);
      return eeInv(c[0] + dx, c[1] + dy);
    }
    const r2 = dx * dx + dy * dy;
    if (r2 > 1) return null;
    const z = Math.sqrt(1 - r2),
      b = this.lat * RAD,
      cb = Math.cos(b),
      sb = Math.sin(b),
      lat = Math.asin(clamp(dy * cb + z * sb, -1, 1));
    let l = this.lon + Math.atan2(dx, z * cb - dy * sb) * DEG;
    l = ((((l + 180) % 360) + 360) % 360) - 180;
    return [l, lat * DEG];
  },
  // degrees of longitude, not wrapped, for strokes that cross the date line
  unprojectFlat(x, y) {
    const p = this.unproject(x, y);
    if (!p) return null;
    if (this.proj === 0) p[0] = this.lon + ((x - this.w / 2) / this.k) * DEG;
    return p;
  },
  clampView() {
    this.k = clamp(this.k, this.minK(), this.maxK());
    if (this.proj === 0) {
      this.lon = ((((this.lon + 180) % 360) + 360) % 360) - 180;
      const lim = Math.max(0, mercY(84) - this.h / 2 / this.k);
      this.lat = invMerc(clamp(mercY(this.lat), -Math.min(lim, mercY(84)), lim));
    } else if (this.proj === 1) {
      this.lon = clamp(this.lon, -180, 180);
      this.lat = clamp(this.lat, -88, 88);
    } else {
      this.lon = ((((this.lon + 180) % 360) + 360) % 360) - 180;
      this.lat = clamp(this.lat, -89, 89);
    }
  },
  panBy(dx, dy) {
    // css px
    if (this.proj === 0) {
      this.lon -= (dx / this.k) * DEG;
      this.lat = invMerc(mercY(this.lat) + dy / this.k);
    } else if (this.proj === 1) {
      const c = eeFwd(this.lon, this.lat),
        p = eeInv(c[0] - dx / this.k, clamp(c[1] + dy / this.k, -1.3, 1.3));
      if (p) {
        this.lon = p[0];
        this.lat = p[1];
      }
    } else {
      this.lat += (dy / this.k) * DEG;
      this.lon -= ((dx / this.k) * DEG) / Math.max(0.25, Math.cos(this.lat * RAD));
    }
    this.clampView();
  },
  zoomAt(f, x, y) {
    const k = clamp(this.k * f, this.minK(), this.maxK()),
      r = k / this.k;
    if (r === 1) return;
    if (this.proj === 2) {
      const a = this.unproject(x, y);
      this.k = k;
      if (a) {
        const b = this.unproject(x, y);
        if (b) {
          let d = a[0] - b[0];
          d -= Math.round(d / 360) * 360;
          this.lon += d;
          this.lat += a[1] - b[1];
        }
      }
      this.clampView();
      return;
    }
    const dx = x - this.w / 2,
      dy = y - this.h / 2;
    this.k = k;
    this.panBy(dx - dx * r, dy - dy * r);
  },
  fit(b, pad = 0.8) {
    // [lon0,lat0,lon1,lat1]
    this.lon = (b[0] + b[2]) / 2;
    const w = Math.max(0.4, b[2] - b[0]) * RAD,
      y0 = mercY(b[1]),
      y1 = mercY(b[3]),
      aw = this.w * pad,
      ah = this.h * pad;
    if (this.proj === 0) {
      this.lat = invMerc((y0 + y1) / 2);
      this.k = Math.min(aw / w, ah / Math.max(0.01, y1 - y0));
    } else {
      this.lat = (b[1] + b[3]) / 2;
      this.k = Math.min(aw / (w * Math.max(0.2, Math.cos(this.lat * RAD))), ah / Math.max(0.01, (b[3] - b[1]) * RAD));
    }
    this.clampView();
  },
  mercY,
  eeFwd,
};
