// Fits any country colour into the range of a map style, so a map stays calm whatever colours people pick.
// Works in OKLCH, where equal steps look equal.
const toLin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
  toSrgb = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055),
  clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function toLch(hex) {
  const [r, g, b] = [1, 3, 5].map(i => toLin(parseInt(hex.slice(i, i + 2), 16) / 255)),
    l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b),
    A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), Math.atan2(B, A)];
}
export function fromLch(L, C, h) {
  const A = C * Math.cos(h),
    B = C * Math.sin(h),
    l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3,
    m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3,
    s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3,
    ch = v =>
      Math.round(255 * toSrgb(clamp(v, 0, 1)))
        .toString(16)
        .padStart(2, '0');
  return (
    '#' +
    ch(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) +
    ch(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) +
    ch(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  );
}

// tone: { l: [darkest, lightest], from: [the same for the picked colour], c: [strength, least, most], vary }
// warm: yellows lighter and blues darker; slate: [strength, hue] that greys take on
// vary: how far colours of one kind may drift apart in lightness, always the same way for the same colour
const kept = new Map();
export function toned(hex, tone) {
  if (!tone) return hex;
  let by = kept.get(tone);
  if (!by) kept.set(tone, (by = new Map()));
  let out = by.get(hex);
  if (!out) {
    if (by.size > 4000) by.clear();
    const [L, C, h] = toLch(hex),
      [a, b] = tone.l,
      [f0, f1] = tone.from,
      gray = C < 0.022,
      n = Math.imul(parseInt(hex.slice(1), 16) ^ 0x5bd1e995, 0x9e3779b1) >>> 24,
      warm = tone.warm ? tone.warm * Math.cos(h - 1.45) * Math.min(1, C / 0.06) : 0,
      l = clamp(a + ((L - f0) / (f1 - f0)) * (b - a) + warm + (n / 255 - 0.5) * (tone.vary || 0), a, b);
    out = gray
      ? fromLch(l, tone.slate ? tone.slate[0] : C * 0.6, tone.slate ? tone.slate[1] : h)
      : fromLch(l, clamp(C * tone.c[0], tone.c[1], tone.c[2]), h);
    by.set(hex, out);
  }
  return out;
}
