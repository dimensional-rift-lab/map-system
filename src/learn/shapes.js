import { cumulative, pointAt } from '../core/geo.js';

const BIN = 10; // metres per bin along the road

/**
 * Learns where a road really runs from where GPS points sit relative to the map's line.
 * Each road piece is cut into 10 m bins; once enough trips agree, the drawn and matched
 * shape bends toward the average.
 */
export class ShapeModel {
  constructor(opts = {}) {
    this.bins = new Map(); // edgeId -> { s: Float64Array-like [], n: [], trips: Set-size count, last }
    this.minTrips = opts.minTrips ?? 2;
    this.minPoints = opts.minPoints ?? 3;
    this.minShift = opts.minShift ?? 2.5; // metres: smaller averages are treated as GPS noise
  }

  ensure(edge) {
    let b = this.bins.get(edge.id);
    if (!b) {
      const bc = edge.baseCum || (edge.baseCum = cumulative(edge.basePts));
      const n = Math.max(1, Math.ceil(bc[bc.length - 1] / BIN));
      b = { s: new Array(n).fill(0), n: new Array(n).fill(0), trips: 0, last: null };
      this.bins.set(edge.id, b);
    }
    return b;
  }

  add(edge, along, off, tripId) {
    const b = this.ensure(edge);
    const i = Math.min(b.s.length - 1, Math.floor(along / BIN));
    b.s[i] += off; b.n[i] += 1;
    if (b.last !== tripId) { b.trips++; b.last = tripId; }
  }

  /** The learned offset per bin (0 where there is not enough data), smoothed. */
  offsetsFor(edgeId) {
    const b = this.bins.get(edgeId);
    if (!b || b.trips < this.minTrips) return null;
    const raw = b.s.map((s, i) => (b.n[i] >= this.minPoints ? s / b.n[i] : null));
    const sm = raw.map((_, i) => {
      let s = 0, w = 0;
      for (let j = i - 2; j <= i + 2; j++) if (raw[j] != null) { const k = 3 - Math.abs(j - i); s += raw[j] * k * b.n[j]; w += k * b.n[j]; }
      return w ? s / w : null;
    });
    if (!sm.some((v) => v != null && Math.abs(v) >= this.minShift)) return null;
    return sm;
  }

  /** Corrected geometry for an edge, or null if the map's line is already right. */
  geometry(edge) {
    const offs = this.offsetsFor(edge.id);
    if (!offs) return null;
    const bp = edge.basePts, bc = edge.baseCum || (edge.baseCum = cumulative(bp));
    const total = bc[bc.length - 1];
    const out = [[bp[0][0], bp[0][1]]];
    offs.forEach((o, i) => {
      const along = Math.min(total, (i + 0.5) * BIN);
      if (along < 4 || along > total - 4) return;
      const [x, y] = pointAt(bp, along, bc);
      const [x2, y2] = pointAt(bp, Math.min(total, along + 1), bc);
      const [x1, y1] = pointAt(bp, Math.max(0, along - 1), bc);
      const L = Math.hypot(x2 - x1, y2 - y1) || 1;
      const nx = -(y2 - y1) / L, ny = (x2 - x1) / L; // left normal
      // Taper towards the ends so intersections stay where they are.
      const taper = Math.min(1, along / 25, (total - along) / 25);
      const v = o == null ? 0 : o * taper;
      out.push([x + nx * v, y + ny * v]);
    });
    out.push([bp[bp.length - 1][0], bp[bp.length - 1][1]]);
    return out;
  }

  /** Re-apply learned shapes to the graph (all edges, or just the listed ones). */
  apply(graph, edgeIds = [...this.bins.keys()]) {
    const changed = [];
    for (const id of edgeIds) {
      const e = graph.edges.get(id);
      if (!e) continue;
      const geo = this.geometry(e);
      if (geo) { graph.setGeometry(id, geo); changed.push(id); }
    }
    return changed;
  }

  maxShift(edgeId) {
    const o = this.offsetsFor(edgeId);
    return o ? Math.max(...o.map((v) => Math.abs(v || 0))) : 0;
  }

  handleSplit({ oldId, parts, baseAt }) {
    const b = this.bins.get(oldId);
    if (!b) return;
    this.bins.delete(oldId);
    const k = Math.round(baseAt / BIN);
    this.bins.set(parts[0], { s: b.s.slice(0, k), n: b.n.slice(0, k), trips: b.trips, last: b.last });
    this.bins.set(parts[1], { s: b.s.slice(k), n: b.n.slice(k), trips: b.trips, last: b.last });
  }

  get size() { let n = 0; for (const id of this.bins.keys()) if (this.offsetsFor(id)) n++; return n; }

  toJSON() {
    const o = {};
    for (const [id, b] of this.bins) o[id] = { s: b.s.map((v) => Math.round(v * 10) / 10), n: b.n, trips: b.trips };
    return o;
  }
  load(o) { this.bins = new Map(Object.entries(o || {}).map(([k, v]) => [k, { ...v, last: null }])); }
}
