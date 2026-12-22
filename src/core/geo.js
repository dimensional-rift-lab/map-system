// Geometry helpers. Everything inside the app works in local metres (x east, y north)
// through a Projection; lat/lon only appears at the edges (import, export, display).

export const R_EARTH = 6371008.8;
const D2R = Math.PI / 180;

/** Local equirectangular projection around an origin. Accurate to well under a metre across a city. */
export class Projection {
  constructor(lat0, lon0) {
    this.lat0 = lat0;
    this.lon0 = lon0;
    this.kx = Math.cos(lat0 * D2R) * R_EARTH * D2R;
    this.ky = R_EARTH * D2R;
  }
  toXY(lat, lon) { return [(lon - this.lon0) * this.kx, (lat - this.lat0) * this.ky]; }
  toLatLon(x, y) { return [this.lat0 + y / this.ky, this.lon0 + x / this.kx]; }
  toJSON() { return { lat0: this.lat0, lon0: this.lon0 }; }
  static fromJSON(o) { return new Projection(o.lat0, o.lon0); }
}

export const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
/** Metres between two nearby {lat, lon} points. */
export const metresBetween = (a, b) => { const r = Math.PI / 180; return R_EARTH * Math.hypot((b.lat - a.lat) * r, (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r)); };

/** Closest point on segment a-b to p. Returns {x, y, t, d}. */
export function projectOnSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + t * dx, y = ay + t * dy;
  return { x, y, t, d: Math.hypot(px - x, py - y) };
}

/** Signed perpendicular offset of p from segment a-b (positive = left of travel direction a->b). */
export function signedOffset(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const L = Math.hypot(dx, dy) || 1;
  return ((px - ax) * dy * -1 + (py - ay) * dx) / L;
}

export function polylineLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
  return s;
}

/** Cumulative distances along a polyline. */
export function cumulative(pts) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
  return c;
}

/** Closest point on a polyline. Returns {x, y, d, along, seg}. */
export function projectOnPolyline(px, py, pts, cum = cumulative(pts)) {
  let best = null;
  for (let i = 1; i < pts.length; i++) {
    const p = projectOnSegment(px, py, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    if (!best || p.d < best.d) {
      best = { x: p.x, y: p.y, d: p.d, seg: i - 1, along: cum[i - 1] + p.t * (cum[i] - cum[i - 1]) };
    }
  }
  return best || { x: pts[0][0], y: pts[0][1], d: dist(px, py, pts[0][0], pts[0][1]), seg: 0, along: 0 };
}

/** Point at a distance along a polyline. */
export function pointAt(pts, along, cum = cumulative(pts)) {
  const total = cum[cum.length - 1];
  if (along <= 0) return [pts[0][0], pts[0][1]];
  if (along >= total) return [pts[pts.length - 1][0], pts[pts.length - 1][1]];
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= along) lo = m; else hi = m; }
  const seg = cum[hi] - cum[lo] || 1;
  const t = (along - cum[lo]) / seg;
  return [pts[lo][0] + t * (pts[hi][0] - pts[lo][0]), pts[lo][1] + t * (pts[hi][1] - pts[lo][1])];
}

/** Sub-polyline between two distances (a may be greater than b: the result is reversed). */
export function slice(pts, a, b, cum = cumulative(pts)) {
  if (a > b) return slice(pts, b, a, cum).reverse();
  const out = [pointAt(pts, a, cum)];
  for (let i = 0; i < pts.length; i++) if (cum[i] > a && cum[i] < b) out.push([pts[i][0], pts[i][1]]);
  out.push(pointAt(pts, b, cum));
  return out;
}

/** Evenly resample a polyline every `step` metres (keeps both ends). */
export function resample(pts, step) {
  const cum = cumulative(pts);
  const total = cum[cum.length - 1];
  const n = Math.max(1, Math.round(total / step));
  const out = [];
  for (let i = 0; i <= n; i++) out.push(pointAt(pts, (total * i) / n, cum));
  return out;
}

/** Douglas-Peucker simplification. */
export function simplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = projectOnSegment(pts[i][0], pts[i][1], pts[a][0], pts[a][1], pts[b][0], pts[b][1]).d;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Bearing in degrees, 0 = north, clockwise. */
export function bearing(ax, ay, bx, by) {
  const b = Math.atan2(bx - ax, by - ay) / D2R;
  return (b + 360) % 360;
}

/** Signed smallest difference b - a in degrees, in (-180, 180]. Positive = turn right. */
export function angleDiff(a, b) {
  let d = ((b - a) % 360 + 540) % 360 - 180;
  return d === -180 ? 180 : d;
}

/** Bearing of the first `len` metres of a polyline (or of the last `len` metres if fromEnd). */
export function endBearing(pts, len, fromEnd) {
  const p = fromEnd ? pts.slice().reverse() : pts;
  const cum = cumulative(p);
  const q = pointAt(p, Math.min(len, cum[cum.length - 1]), cum);
  return fromEnd ? bearing(q[0], q[1], p[0][0], p[0][1]) : bearing(p[0][0], p[0][1], q[0], q[1]);
}

/** Symmetric mean distance between two polylines (sampled), for comparing road shapes. */
export function meanDeviation(a, b, step = 5) {
  const ra = resample(a, step), rb = resample(b, step);
  const ca = cumulative(a), cb = cumulative(b);
  let s = 0;
  for (const p of ra) s += projectOnPolyline(p[0], p[1], b, cb).d;
  for (const p of rb) s += projectOnPolyline(p[0], p[1], a, ca).d;
  return s / (ra.length + rb.length);
}

/** Small deterministic random generator (mulberry32) for sample data and tests. */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.gauss = () => {
    let u = 0, v = 0;
    while (u === 0) u = next();
    while (v === 0) v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return next;
}
